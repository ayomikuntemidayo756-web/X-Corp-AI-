import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ThinkingLevel } from '@google/genai';
import {
  AiHealthTracker,
  PRIMARY_GEMINI_MODEL,
  SECONDARY_GEMINI_MODEL,
  TERTIARY_GEMINI_MODEL,
  formatReadableAiError,
  isTransientGeminiError,
  resolveModelThinkingLevel,
} from './aiHealth.ts';
import {
  DEFAULT_ADMIN_EMAILS,
  DEFAULT_ADMIN_PHONES,
  buildQuotaSnapshot,
  clampDailyLimit,
  consumeDailyAiQuota,
  ensureDailyAiUsageCurrent,
  getNextUtcMidnightIso,
  getUtcDateKey,
  isAdminEmail,
  isAdminPhone,
  parseAdminEmails,
  parseAdminPhones,
} from './quota.ts';
import { buildConversationContextBlock, filterCleanMemoryTurns } from './memory.ts';
import {
  DEFAULT_UNANSWERED_REPLY_DELAY_MIN,
  MAX_PENDING_REPLY_STALE_MS,
  ReplyDelayScheduler,
  clampUnansweredReplyDelayMin,
  hasOwnerRepliedSince,
  planResumedPendingReplies,
  shouldDelayDirectMessage,
  type PersistedPendingReply,
} from './replyDelay.ts';
import { formatTextForWhatsApp } from './whatsappFormat.ts';
import { renderAnswerCardPng } from './visualCard.ts';
import {
  cleanTextForSpeech,
  computeWaveformFromPcm,
  parseTtsCommandInput,
  splitSpeechChunks,
  synthesizeVoiceNote,
} from './voiceNote.ts';
import { computeAccountKey, isValidAccountKey } from './adminRoutes.ts';
import {
  DEFAULT_MAX_CONCURRENT_SESSIONS,
  canStartNewSession,
  clampMaxSessions,
  countActiveSessions,
} from './sessionCap.ts';
import {
  BOT_CONFIG_INT_RULES,
  isPlainObject,
  isValidInt,
  isValidNumber,
  isValidString,
  validateIntRules,
} from './validators.ts';

describe('server/aiHealth', () => {
  it('detects transient errors accurately and formats readable messages', () => {
    assert.equal(isTransientGeminiError(new Error('HTTP 503 UNAVAILABLE')), true);
    assert.equal(isTransientGeminiError(new Error('429 RESOURCE_EXHAUSTED')), true);
    assert.equal(isTransientGeminiError(new Error('ETIMEDOUT')), true);
    assert.equal(isTransientGeminiError(new Error('INVALID_ARGUMENT')), false);

    assert.match(formatReadableAiError('503 UNAVAILABLE'), /high traffic/i);
    assert.match(formatReadableAiError('429 RESOURCE_EXHAUSTED'), /rate limit/i);
    assert.match(formatReadableAiError('fetch failed'), /timeout/i);
  });

  it('trips circuit breaker immediately on 429 and routes healthy models first', () => {
    const tracker = new AiHealthTracker();
    const t0 = 1_700_000_000_000;

    tracker.recordOutcome(PRIMARY_GEMINI_MODEL, false, '429 RESOURCE_EXHAUSTED', t0);
    assert.equal(tracker.isQuotaPressureActive(t0 + 1_000), true);

    const ordered = tracker.orderModelsByHealth(
      [PRIMARY_GEMINI_MODEL, SECONDARY_GEMINI_MODEL, TERTIARY_GEMINI_MODEL],
      t0 + 1_000
    );
    assert.equal(ordered[0], SECONDARY_GEMINI_MODEL);
    assert.equal(ordered[1], TERTIARY_GEMINI_MODEL);
    assert.equal(ordered[2], PRIMARY_GEMINI_MODEL);

    const snap = tracker.getSnapshot(t0 + 1_000);
    assert.equal(snap.quotaPressureActive, true);
    assert.equal(snap.models[0].status, 'cooldown');
    assert.ok(snap.models[0].cooldownSecondsRemaining >= 58);

    // Recovers cleanly once a call succeeds
    tracker.recordOutcome(PRIMARY_GEMINI_MODEL, true, undefined, t0 + 5_000);
    assert.equal(tracker.isQuotaPressureActive(t0 + 5_000), false);
    assert.equal(tracker.getSnapshot(t0 + 5_000).models[0].status, 'healthy');
  });

  it('requires two consecutive 503 failures before cooling down and respects recovery expiry', () => {
    const tracker = new AiHealthTracker();
    const t0 = 1_700_000_000_000;

    tracker.recordOutcome(SECONDARY_GEMINI_MODEL, false, '503 UNAVAILABLE', t0);
    assert.equal(tracker.getSnapshot(t0).models[1].status, 'healthy');

    tracker.recordOutcome(SECONDARY_GEMINI_MODEL, false, '503 UNAVAILABLE', t0 + 500);
    assert.equal(tracker.getSnapshot(t0 + 500).models[1].status, 'cooldown');

    // After cooldown expires, model is healthy again
    assert.equal(tracker.getSnapshot(t0 + 30_000).models[1].status, 'healthy');
  });

  it('lowers thinking level under fallback or quota pressure', () => {
    assert.equal(
      resolveModelThinkingLevel(SECONDARY_GEMINI_MODEL, ThinkingLevel.HIGH, true, false),
      ThinkingLevel.LOW
    );
    assert.equal(
      resolveModelThinkingLevel(PRIMARY_GEMINI_MODEL, ThinkingLevel.MEDIUM, false, true),
      ThinkingLevel.LOW
    );
    assert.equal(
      resolveModelThinkingLevel(PRIMARY_GEMINI_MODEL, ThinkingLevel.MINIMAL, true, true),
      ThinkingLevel.MINIMAL
    );
    assert.equal(
      resolveModelThinkingLevel(SECONDARY_GEMINI_MODEL, ThinkingLevel.MINIMAL, false, false),
      ThinkingLevel.MEDIUM
    );
  });
});

describe('server/quota', () => {
  it('defaults admin emails and phone numbers to empty and enforces env-configured values', () => {
    assert.deepEqual(DEFAULT_ADMIN_EMAILS, []);
    assert.deepEqual(DEFAULT_ADMIN_PHONES, []);
    assert.equal(parseAdminEmails().size, 0);
    assert.equal(parseAdminPhones().size, 0);

    const admins = parseAdminEmails('Owner@Example.com, second@example.com');
    assert.equal(isAdminEmail('owner@example.com', true, admins), true);
    assert.equal(isAdminEmail('OWNER@EXAMPLE.COM', false, admins), false);
    assert.equal(isAdminEmail('stranger@example.com', true, admins), false);
    assert.equal(isAdminEmail(null, true, admins), false);

    const phones = parseAdminPhones('+1 555 123 4567, 447700900123');
    assert.equal(isAdminPhone('15551234567', phones), true);
    assert.equal(isAdminPhone('+1 555 123 4567', phones), true);
    assert.equal(isAdminPhone('15551234567@s.whatsapp.net', phones), true);
    assert.equal(isAdminPhone('447700900123:2@s.whatsapp.net', phones), true);
    assert.equal(isAdminPhone('15550000000@s.whatsapp.net', phones), false);
  });

  it('clamps configured limits safely', () => {
    assert.equal(clampDailyLimit('250', 150, 10, 10000), 250);
    assert.equal(clampDailyLimit('1', 150, 10, 10000), 10);
    assert.equal(clampDailyLimit('invalid', 150, 10, 10000), 150);
  });

  it('tracks text and media quotas, exempts admins, and resets on UTC date rollover', () => {
    const day1 = new Date('2026-12-26T12:00:00.000Z');
    const day2 = new Date('2026-12-27T00:05:00.000Z');
    const limits = { text: 2, media: 1 };

    const user = {
      isAdminAccount: false,
      dailyAiUsage: { date: getUtcDateKey(day1), count: 0, mediaCount: 0 },
    };

    assert.equal(consumeDailyAiQuota(user, 'text', limits, day1).allowed, true);
    assert.equal(consumeDailyAiQuota(user, 'text', limits, day1).allowed, true);
    const blocked = consumeDailyAiQuota(user, 'text', limits, day1);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.resetsAtUtc, getNextUtcMidnightIso(day1));
    assert.equal(buildQuotaSnapshot(user, limits, day1).quotaExhausted, true);

    assert.equal(consumeDailyAiQuota(user, 'media', limits, day1).allowed, true);
    assert.equal(consumeDailyAiQuota(user, 'media', limits, day1).allowed, false);

    // UTC rollover clears counters cleanly
    ensureDailyAiUsageCurrent(user, day2);
    assert.equal(user.dailyAiUsage.count, 0);
    assert.equal(user.dailyAiUsage.mediaCount, 0);
    assert.equal(consumeDailyAiQuota(user, 'text', limits, day2).allowed, true);

    // Verified admin bypasses caps
    const admin = {
      isAdminAccount: true,
      dailyAiUsage: { date: getUtcDateKey(day1), count: 99, mediaCount: 99 },
    };
    assert.equal(consumeDailyAiQuota(admin, 'text', limits, day1).allowed, true);
    assert.equal(buildQuotaSnapshot(admin, limits, day1).quotaExhausted, false);
  });
});

describe('server/memory', () => {
  it('filters noise and deduplicates consecutive identical messages', () => {
    const cleaned = filterCleanMemoryTurns([
      { role: 'contact', text: '   ' },
      { role: 'bot', text: '⚠️ temporary error' },
      { role: 'bot', text: 'Hello! I am currently away from my phone.' },
      { role: 'contact', text: 'Hello there' },
      { role: 'contact', text: 'hello there' },
      { role: 'bot', text: 'Hi! How can I help?' },
      { role: 'bot', text: 'Daily AI limit reached (150/150).' },
    ]);
    assert.equal(cleaned.length, 2);
    assert.equal(cleaned[0].text, 'Hello there');
    assert.equal(cleaned[1].text, 'Hi! How can I help?');
  });

  it('builds an earlier-context anchor for long threads and shrinks under quota pressure', () => {
    const turns = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? ('contact' as const) : ('bot' as const),
      text: `Message number ${i + 1}`,
    }));

    const normal = buildConversationContextBlock(turns, 'Ada', false);
    assert.equal(normal.recentLines.length, 14);
    assert.match(normal.earlierAnchor, /Message number 1/);
    assert.match(normal.recentLines[normal.recentLines.length - 1], /Message number 20/);

    const pressured = buildConversationContextBlock(turns, 'Ada', true);
    assert.equal(pressured.recentLines.length, 8);
    assert.equal(pressured.earlierAnchor, '');
  });
});

describe('server/replyDelay', () => {
  it('clamps delay minutes safely with a 5-minute default', () => {
    assert.equal(DEFAULT_UNANSWERED_REPLY_DELAY_MIN, 5);
    assert.equal(clampUnansweredReplyDelayMin(undefined), 5);
    assert.equal(clampUnansweredReplyDelayMin('invalid'), 5);
    assert.equal(clampUnansweredReplyDelayMin(-4), 0);
    assert.equal(clampUnansweredReplyDelayMin(0), 0);
    assert.equal(clampUnansweredReplyDelayMin(999), 60);
    assert.equal(clampUnansweredReplyDelayMin(4.6), 5);
  });

  it('applies unanswered delay only to non-owner, non-command direct messages', () => {
    assert.equal(
      shouldDelayDirectMessage({
        isGroup: false,
        isOwnerSender: false,
        isSelfChat: false,
        fromMe: false,
        shouldRunCommandImmediately: false,
        delayMinutes: 5,
      }),
      true
    );
    // Groups never delay
    assert.equal(
      shouldDelayDirectMessage({
        isGroup: true,
        isOwnerSender: false,
        isSelfChat: false,
        fromMe: false,
        shouldRunCommandImmediately: false,
        delayMinutes: 5,
      }),
      false
    );
    // Instant (0m) never delays
    assert.equal(
      shouldDelayDirectMessage({
        isGroup: false,
        isOwnerSender: false,
        isSelfChat: false,
        fromMe: false,
        shouldRunCommandImmediately: false,
        delayMinutes: 0,
      }),
      false
    );
    // Commands, self-chat, owner, and fromMe never delay
    assert.equal(
      shouldDelayDirectMessage({
        isGroup: false,
        isOwnerSender: false,
        isSelfChat: false,
        fromMe: false,
        shouldRunCommandImmediately: true,
        delayMinutes: 5,
      }),
      false
    );
    assert.equal(
      shouldDelayDirectMessage({
        isGroup: false,
        isOwnerSender: true,
        isSelfChat: false,
        fromMe: false,
        shouldRunCommandImmediately: false,
        delayMinutes: 5,
      }),
      false
    );
    assert.equal(
      shouldDelayDirectMessage({
        isGroup: false,
        isOwnerSender: false,
        isSelfChat: true,
        fromMe: false,
        shouldRunCommandImmediately: false,
        delayMinutes: 5,
      }),
      false
    );
    assert.equal(
      shouldDelayDirectMessage({
        isGroup: false,
        isOwnerSender: false,
        isSelfChat: false,
        fromMe: true,
        shouldRunCommandImmediately: false,
        delayMinutes: 5,
      }),
      false
    );
  });

  it('resets burst timers, cancels via alias keys, and clears all pending timers', async () => {
    const scheduler = new ReplyDelayScheduler((k) => k.trim().toLowerCase());
    let fired = 0;

    scheduler.schedule('15551234567@lid', 40, ['15551234567@s.whatsapp.net'], () => {
      fired += 1;
    }, 1000);
    assert.equal(scheduler.size, 1);
    assert.equal(scheduler.hasPending('15551234567@S.WHATSAPP.NET'), true);

    // Burst reset cancels the earlier schedule so it only fires once
    scheduler.schedule('15551234567@lid', 30, ['15551234567@s.whatsapp.net'], () => {
      fired += 10;
    }, 1005);

    await new Promise((resolve) => setTimeout(resolve, 65));
    assert.equal(fired, 10);
    assert.equal(scheduler.size, 0);

    // Cancelling via alias stops delivery
    let cancelledFired = false;
    scheduler.schedule('chat-lid', 30, ['15559998888@s.whatsapp.net'], () => {
      cancelledFired = true;
    }, 2000);
    assert.equal(scheduler.cancel('15559998888@s.whatsapp.net'), true);
    assert.equal(scheduler.size, 0);

    // clearAll cancels every pending entry
    scheduler.schedule('a', 30, [], () => {
      cancelledFired = true;
    }, 3000);
    scheduler.schedule('b', 30, [], () => {
      cancelledFired = true;
    }, 3001);
    assert.equal(scheduler.size, 2);
    scheduler.clearAll();
    assert.equal(scheduler.size, 0);

    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(cancelledFired, false);
  });

  it('exports metadata with onChange callbacks and plans restart recovery safely', async () => {
    let changes = 0;
    const scheduler = new ReplyDelayScheduler<PersistedPendingReply>(
      (k) => k.trim().toLowerCase(),
      () => {
        changes += 1;
      }
    );

    const now = 1_700_000_000_000;
    const meta: PersistedPendingReply = {
      threadKey: '15551112222@s.whatsapp.net',
      remoteJid: '15551112222@s.whatsapp.net',
      contactName: 'Ada',
      phone: '15551112222',
      text: 'Are you available?',
      delayMin: 5,
      fireAtMs: now + 60_000,
      aliases: ['15551112222@s.whatsapp.net'],
    };

    scheduler.schedule(meta.threadKey, 60_000, [], () => {}, now, meta);
    assert.equal(changes, 1);
    const exported = scheduler.exportPending();
    assert.equal(exported.length, 1);
    assert.equal(exported[0].meta?.text, 'Are you available?');
    assert.equal(exported[0].fireAtMs, now + 60_000);

    scheduler.clearAll();
    assert.equal(changes, 2);
    assert.equal(scheduler.exportPending().length, 0);

    const plan = planResumedPendingReplies(
      [
        { ...meta, threadKey: 'future', fireAtMs: now + 120_000 },
        { ...meta, threadKey: 'overdue-1', fireAtMs: now - 30_000 },
        { ...meta, threadKey: 'overdue-2', fireAtMs: now - 60_000 },
        { ...meta, threadKey: 'too-stale', fireAtMs: now - MAX_PENDING_REPLY_STALE_MS - 1_000 },
        { invalid: true },
      ],
      now
    );

    assert.equal(plan.discardedCount, 2);
    assert.equal(plan.toSchedule.length, 3);
    assert.equal(plan.toSchedule[0].entry.threadKey, 'future');
    assert.equal(plan.toSchedule[0].delayMs, 120_000);
    assert.equal(plan.toSchedule[1].entry.threadKey, 'overdue-1');
    assert.equal(plan.toSchedule[1].delayMs, 3_000);
    assert.equal(plan.toSchedule[2].entry.threadKey, 'overdue-2');
    assert.equal(plan.toSchedule[2].delayMs, 4_500);
  });

  it('detects owner replies across alias keys and preserves receivedAtMs on resume', () => {
    const map = new Map<string, number>();
    const receivedAtMs = 1_700_000_010_000;
    map.set('15557654321@s.whatsapp.net', receivedAtMs - 1_000);
    assert.equal(
      hasOwnerRepliedSince(map, receivedAtMs, ['999@lid', '15557654321@s.whatsapp.net']),
      false
    );

    map.set('15557654321@s.whatsapp.net', receivedAtMs + 5_000);
    assert.equal(
      hasOwnerRepliedSince(map, receivedAtMs, ['999@lid', '15557654321@S.WHATSAPP.NET']),
      true
    );
    assert.equal(hasOwnerRepliedSince(map, receivedAtMs, ['unknown@lid']), false);
    assert.equal(hasOwnerRepliedSince(map, 0, ['15557654321@s.whatsapp.net']), false);

    const plan = planResumedPendingReplies(
      [
        {
          threadKey: '15551112222@s.whatsapp.net',
          remoteJid: '15551112222@s.whatsapp.net',
          contactName: 'Ada',
          text: 'Hello',
          delayMin: 5,
          fireAtMs: receivedAtMs + 300_000,
          receivedAtMs,
          aliases: ['15551112222@s.whatsapp.net'],
        },
      ],
      receivedAtMs + 10_000
    );
    assert.equal(plan.toSchedule.length, 1);
    assert.equal(plan.toSchedule[0].entry.receivedAtMs, receivedAtMs);
  });
});

describe('server/whatsappFormat', () => {
  it('turns raw Markdown and LaTeX math walls into clean WhatsApp replies', () => {
    const raw = [
      "I've reviewed the image you sent! Here is the step-by-step solution:",
      '',
      '### *Question:*',
      'In a basket of fruits, there are 6 grapes, 11 bananas, and 13 oranges.',
      '',
      '---',
      '',
      '### *Step-by-Step Solution:*',
      '1. *Find total:*',
      '$$\\text{Total fruits} = 6 + 11 + 13 = 30$$',
      '2. *Calculate probability:*',
      '$$\\text{Probability} = \\frac{\\text{Favorable outcomes}}{\\text{Total outcomes}} = \\frac{17}{30}$$',
      '',
      '---',
      '',
      '### *Answer:*',
      'The probability is **$\\frac{17}{30}$** (Option A).',
    ].join('\n');

    const cleaned = formatTextForWhatsApp(raw);
    assert.doesNotMatch(cleaned, /###/);
    assert.doesNotMatch(cleaned, /\$\$/);
    assert.doesNotMatch(cleaned, /\\text/);
    assert.doesNotMatch(cleaned, /\\frac/);
    assert.doesNotMatch(cleaned, /^---$/m);
    assert.doesNotMatch(cleaned, /\*\*/);
    assert.match(cleaned, /\*Question:\*/);
    assert.match(cleaned, /Total fruits = 6 \+ 11 \+ 13 = 30/);
    assert.match(cleaned, /Probability = \(Favorable outcomes\) \/ \(Total outcomes\) = 17\/30/);
    assert.match(cleaned, /The probability is \*17\/30\* \(Option A\)\./);
  });

  it('preserves currency amounts while converting Unicode math symbols', () => {
    const text = 'It costs $50 and $10 off. Formula: $x^2 + \\sqrt{9} \\times 2 \\leq \\frac{1}{2}$';
    const cleaned = formatTextForWhatsApp(text);
    assert.match(cleaned, /\$50 and \$10 off/);
    assert.match(cleaned, /x² \+ √9 × 2 ≤ ½/);
  });
});

describe('server/visualCard', () => {
  it('renders a valid PNG card buffer locally without shell interpolation', async () => {
    const png = await renderAnswerCardPng({
      title: 'Question 21 • 100% Check',
      answer: 'Option A: $\\frac{17}{30}$',
      steps: ['Total fruits = 6 + 11 + 13 = 30', 'Grape or banana = 6 + 11 = 17'],
      tip: 'Either... or means add probabilities. @note',
    });
    assert.ok(png !== null, 'Expected ImageMagick convert to return a PNG buffer');
    assert.ok(png.length > 1_000, 'Expected non-trivial PNG size');
    assert.deepEqual(
      Array.from(png.subarray(0, 8)),
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    );
  });
});

describe('server/voiceNote', () => {
  it('cleans markdown/math/URLs/emojis for natural speech and parses [lang] prefixes', () => {
    const speech = cleanTextForSpeech('### *Answer:* $\\frac{17}{30}$ ✅ https://example.com 6 × 2 = 12');
    assert.doesNotMatch(speech, /https?:\/\//);
    assert.doesNotMatch(speech, /[#*\\✅]/);
    assert.match(speech, /17 over 30/);
    assert.match(speech, /6 times 2 = 12/);

    const chunks = splitSpeechChunks('First sentence is here. Second sentence follows cleanly. Third one finishes it.', 45);
    assert.ok(chunks.length >= 2);
    assert.ok(chunks.every((c) => c.length <= 45));

    assert.deepEqual(parseTtsCommandInput('fr Bonjour le monde', 'en'), {
      lang: 'fr',
      text: 'Bonjour le monde',
    });
    assert.deepEqual(parseTtsCommandInput('hello everyone', 'en'), {
      lang: 'en',
      text: 'hello everyone',
    });
    assert.deepEqual(parseTtsCommandInput('do not skip me', 'es'), {
      lang: 'es',
      text: 'do not skip me',
    });
  });

  it('computes a 64-bar WhatsApp waveform from signed 16-bit PCM', () => {
    const samples = 6400;
    const pcm = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i += 1) {
      const amp = i < samples / 2 ? 2000 : 20000;
      const val = Math.round(Math.sin(i / 8) * amp);
      pcm.writeInt16LE(val, i * 2);
    }
    const wf = computeWaveformFromPcm(pcm, 64);
    assert.equal(wf.length, 64);
    assert.ok(wf[50] > wf[10], 'Expected louder second half to produce taller bars');
    assert.ok(Array.from(wf).every((v) => v >= 0 && v <= 100));
  });

  it('synthesizes a valid native WhatsApp OGG/Opus PTT voice note with duration and waveform', async () => {
    const vn = await synthesizeVoiceNote('Hello there, your voice note is working now!', 'en');
    assert.equal(vn.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(vn.ptt, true);
    assert.ok(vn.seconds >= 1, `Expected duration >= 1s, got ${vn.seconds}`);
    assert.equal(vn.buffer.subarray(0, 4).toString('ascii'), 'OggS');
    assert.ok(vn.waveform && vn.waveform.length === 64, 'Expected 64-byte waveform');
    assert.ok(Math.max(...Array.from(vn.waveform)) >= 50, 'Expected non-flat waveform');
  });
});

describe('server/adminRoutes', () => {
  it('generates deterministic opaque account keys and validates format strictly', () => {
    const key1 = computeAccountKey('firebase-uid-alpha');
    const key2 = computeAccountKey('firebase-uid-alpha');
    const key3 = computeAccountKey('firebase-uid-beta');

    assert.equal(key1, key2);
    assert.notEqual(key1, key3);
    assert.equal(isValidAccountKey(key1), true);
    assert.equal(isValidAccountKey('firebase-uid-alpha'), false);
    assert.equal(isValidAccountKey('../etc/passwd'), false);
    assert.equal(isValidAccountKey('ZZZZZZZZZZZZZZZZ'), false);
    assert.equal(isValidAccountKey(''), false);
  });
});

describe('server/sessionCap', () => {
  it('clamps max concurrent sessions safely', () => {
    assert.equal(DEFAULT_MAX_CONCURRENT_SESSIONS, 10);
    assert.equal(clampMaxSessions(undefined), 10);
    assert.equal(clampMaxSessions('0'), 10);
    assert.equal(clampMaxSessions('-5'), 10);
    assert.equal(clampMaxSessions('25'), 25);
    assert.equal(clampMaxSessions('999'), 500);
  });

  it('enforces cap for new users while allowing active reconnects and verified admins', () => {
    const sessions = [
      { uid: 'u1', status: 'connected' as const, hasSocket: true },
      { uid: 'u2', status: 'connecting' as const, hasSocket: false },
      { uid: 'u3', status: 'disconnected' as const, hasSocket: false },
    ];
    assert.equal(countActiveSessions(sessions), 2);

    const blocked = canStartNewSession({
      uid: 'u4',
      isAdmin: false,
      maxSessions: 2,
      sessions,
    });
    assert.equal(blocked.allowed, false);
    assert.match(blocked.reason ?? '', /2\/2/);

    // Existing active UID can reconnect even at capacity
    const reconnect = canStartNewSession({
      uid: 'u1',
      isAdmin: false,
      maxSessions: 2,
      sessions,
    });
    assert.equal(reconnect.allowed, true);

    // Verified admin bypasses capacity
    const admin = canStartNewSession({
      uid: 'admin-1',
      isAdmin: true,
      maxSessions: 2,
      sessions,
    });
    assert.equal(admin.allowed, true);
  });
});

describe('server/validators', () => {
  it('validates plain objects, strings, ints, and numbers strictly', () => {
    assert.equal(isPlainObject({ a: 1 }), true);
    assert.equal(isPlainObject(Object.create(null)), true);
    assert.equal(isPlainObject([]), false);
    assert.equal(isPlainObject(null), false);
    assert.equal(isPlainObject(new Date()), false);

    assert.equal(isValidString('ok', 1, 10), true);
    assert.equal(isValidString('', 1, 10), false);
    assert.equal(isValidInt(5, 0, 60), true);
    assert.equal(isValidInt(5.5, 0, 60), false);
    assert.equal(isValidInt(-1, 0, 60), false);
    assert.equal(isValidNumber(0.5, 0, 1), true);
    assert.equal(isValidNumber(Number.NaN, 0, 1), false);
  });

  it('validates unansweredReplyDelayMin (0-60) and rejects invalid config patches', () => {
    const valid = validateIntRules(
      { unansweredReplyDelayMin: 5, maxWords: 45, duplicateWindowSec: 20 },
      BOT_CONFIG_INT_RULES
    );
    assert.deepEqual(valid, {
      ok: true,
      value: { unansweredReplyDelayMin: 5, maxWords: 45, duplicateWindowSec: 20 },
    });

    assert.equal(
      validateIntRules({ unansweredReplyDelayMin: 0 }, BOT_CONFIG_INT_RULES).ok,
      true
    );
    assert.equal(
      validateIntRules({ unansweredReplyDelayMin: 60 }, BOT_CONFIG_INT_RULES).ok,
      true
    );

    const tooHigh = validateIntRules({ unansweredReplyDelayMin: 61 }, BOT_CONFIG_INT_RULES);
    assert.equal(tooHigh.ok, false);

    const negative = validateIntRules({ unansweredReplyDelayMin: -1 }, BOT_CONFIG_INT_RULES);
    assert.equal(negative.ok, false);

    const fractional = validateIntRules({ unansweredReplyDelayMin: 2.5 }, BOT_CONFIG_INT_RULES);
    assert.equal(fractional.ok, false);

    const wrongType = validateIntRules({ unansweredReplyDelayMin: '5' }, BOT_CONFIG_INT_RULES);
    assert.equal(wrongType.ok, false);
  });
});
