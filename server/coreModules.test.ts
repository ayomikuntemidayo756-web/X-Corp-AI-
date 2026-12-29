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
import {
  PREMIUM_ACCOUNT_NAME,
  PREMIUM_ACCOUNT_NUMBER,
  PREMIUM_BANK_NAME,
  PREMIUM_PRICE_NGN,
  applyRenewalReminderSent,
  buildPremiumStatusSnapshot,
  canUseAutoReply,
  createDefaultPremiumState,
  evaluatePremiumRenewalReminder,
  formatAdminPaymentAlertForWhatsApp,
  formatPremiumPaymentInfoForWhatsApp,
  formatUserPaymentStatusAlertForWhatsApp,
  grantPremiumDays,
  revokePremium,
  sanitizePremiumState,
  submitPremiumPaymentClaim,
  suppressRawToolConfirmation,
} from './premium.ts';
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
  AI_VOICE_OPTIONS,
  cleanTextForSpeech,
  computeWaveformFromPcm,
  formatVoiceChoicesForWhatsApp,
  parseTtsCommandInput,
  resolveAiVoice,
  splitSpeechChunks,
  synthesizeVoiceNote,
  toGeminiTtsLanguage,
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
import {
  buildBookingStatusCustomerMessage,
  buildBookingsCsv,
  buildBusinessSystemPrompt,
  buildHumanEmotionDirective,
  buildOrderStatusCustomerMessage,
  buildOrdersCsv,
  buildPaymentReceiptCustomerReply,
  buildPaymentReceiptOwnerAlert,
  calculateOrderTotals,
  createDefaultBusinessProfile,
  csvEscapeCell,
  evaluateReceiptAgainstOrder,
  findCatalogItem,
  findMatchingBusinessFaq,
  formatCatalogForWhatsApp,
  formatMoney,
  parsePaymentReceiptAnalysis,
  sanitizeBookingsArray,
  sanitizeBusinessProfile,
  sanitizeOrdersArray,
} from './business.ts';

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
  it('includes configured default admin email and WhatsApp numbers and enforces env overrides', () => {
    assert.deepEqual(DEFAULT_ADMIN_EMAILS, [
      'ayomikuntemidayo756@gmail.com',
      'ayomidetemidayo625@gmail.com',
    ]);
    assert.deepEqual(DEFAULT_ADMIN_PHONES, ['2348060007253', '2349037016012']);
    const defaultEmails = parseAdminEmails();
    assert.equal(isAdminEmail('ayomikuntemidayo756@gmail.com', true, defaultEmails), true);
    assert.equal(isAdminEmail('ayomidetemidayo625@gmail.com', true, defaultEmails), true);
    assert.equal(isAdminEmail('ayomikuntemidayo756@gmail.com', false, defaultEmails), true);
    assert.equal(isAdminEmail('ayomidetemidayo625@gmail.com', false, defaultEmails), true);
    const defaultPhones = parseAdminPhones();
    assert.equal(isAdminPhone('2348060007253@s.whatsapp.net', defaultPhones), true);
    assert.equal(isAdminPhone('2349037016012@s.whatsapp.net', defaultPhones), true);
    assert.equal(isAdminPhone('2348000000000@s.whatsapp.net', defaultPhones), false);

    const admins = parseAdminEmails('Owner@Example.com, second@example.com');
    assert.equal(isAdminEmail('owner@example.com', true, admins), true);
    assert.equal(isAdminEmail('OWNER@EXAMPLE.COM', false, admins), true);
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

    // Admin bypasses both text and media daily caps indefinitely
    const admin = {
      isAdminAccount: true,
      dailyAiUsage: { date: getUtcDateKey(day1), count: 500, mediaCount: 500 },
    };
    assert.equal(consumeDailyAiQuota(admin, 'text', limits, day1).allowed, true);
    assert.equal(consumeDailyAiQuota(admin, 'media', limits, day1).allowed, true);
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

    assert.deepEqual(parseTtsCommandInput('fr Bonjour le monde', 'en', 'Kore'), {
      lang: 'fr',
      voice: 'Kore',
      text: 'Bonjour le monde',
    });
    assert.deepEqual(parseTtsCommandInput('puck Hey everyone', 'en', 'Kore'), {
      lang: 'en',
      voice: 'Puck',
      text: 'Hey everyone',
    });
    assert.deepEqual(parseTtsCommandInput('zephyr fr Bonjour', 'en', 'Kore'), {
      lang: 'fr',
      voice: 'Zephyr',
      text: 'Bonjour',
    });
    assert.deepEqual(parseTtsCommandInput('hello everyone', 'en', 'Charon'), {
      lang: 'en',
      voice: 'Charon',
      text: 'hello everyone',
    });
    assert.deepEqual(parseTtsCommandInput('do not skip me', 'es', 'natural'), {
      lang: 'es',
      voice: 'natural',
      text: 'do not skip me',
    });
  });

  it('resolves AI voice choices and formats WhatsApp voice menu cleanly', () => {
    assert.ok(AI_VOICE_OPTIONS.length >= 6);
    assert.equal(resolveAiVoice('kore').id, 'Kore');
    assert.equal(resolveAiVoice('PUCK').id, 'Puck');
    assert.equal(resolveAiVoice('standard').id, 'natural');
    assert.equal(resolveAiVoice('unknown_voice').id, 'Kore');
    assert.equal(toGeminiTtsLanguage('fr'), 'fr-FR');
    assert.equal(toGeminiTtsLanguage('en-ng'), 'en-NG');
    const menu = formatVoiceChoicesForWhatsApp('Zephyr');
    assert.match(menu, /Kore/);
    assert.match(menu, /Zephyr.*✓/);
    assert.match(menu, /Standard/);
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
    const vn = await synthesizeVoiceNote('Hello there, your voice note is working now!', 'en', {
      voice: 'natural',
    });
    assert.equal(vn.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(vn.ptt, true);
    assert.equal(vn.voiceUsed, 'natural');
    assert.equal(vn.engineUsed, 'classic');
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

describe('server/business', () => {
  it('sanitizes profiles, clamps invalid prices/tax, and filters blank entries', () => {
    const profile = sanitizeBusinessProfile({
      enabled: true,
      businessName: '  Glow Studio  ',
      currency: 'usd',
      deliveryFee: -50,
      taxPercent: 95,
      catalog: [
        { name: 'Haircut', category: 'service', price: 25, durationMin: 45, inStock: true },
        { name: '   ', category: 'product', price: 10 },
        { name: 'Shampoo', category: 'product', price: -5, inStock: false },
      ],
      faqs: [
        { question: 'Parking?', keywords: ['park', '  CAR '], answer: 'Free lot behind the building.' },
        { question: '', answer: 'Missing question' },
      ],
    });

    assert.equal(profile.enabled, true);
    assert.equal(profile.businessName, 'Glow Studio');
    assert.equal(profile.currency, 'USD');
    assert.equal(profile.deliveryFee, 0);
    assert.equal(profile.taxPercent, 50);
    assert.equal(profile.catalog.length, 2);
    assert.equal(profile.catalog[0].durationMin, 45);
    assert.equal(profile.catalog[1].price, 0);
    assert.equal(profile.catalog[1].inStock, false);
    assert.equal(profile.faqs.length, 1);
    assert.deepEqual(profile.faqs[0].keywords, ['park', 'car']);
  });

  it('formats money cleanly across currencies', () => {
    assert.equal(formatMoney(15000, 'NGN'), '₦15,000');
    assert.equal(formatMoney(45.5, 'USD'), '$45.50');
    assert.equal(formatMoney(99, 'GBP'), '£99');
  });

  it('calculates order totals accurately and rejects invalid quantities', () => {
    const result = calculateOrderTotals(
      [
        { catalogId: 'i1', name: 'Serum', unitPrice: 10000, quantity: 2 },
        { catalogId: 'i2', name: 'Bad Qty', unitPrice: 5000, quantity: 0 },
        { catalogId: 'i3', name: 'Negative', unitPrice: 5000, quantity: -1 },
      ],
      1500,
      7.5
    );
    assert.equal(result.items.length, 1);
    assert.equal(result.subtotal, 20000);
    assert.equal(result.deliveryFee, 1500);
    assert.equal(result.taxAmount, 1500);
    assert.equal(result.total, 23000);

    const empty = calculateOrderTotals([{ name: 'Zero', unitPrice: 500, quantity: 0 }], 1500, 7.5);
    assert.equal(empty.items.length, 0);
    assert.equal(empty.deliveryFee, 0);
    assert.equal(empty.total, 0);
  });

  it('finds catalog items and matches business FAQs only when enabled', () => {
    const profile = sanitizeBusinessProfile({
      enabled: true,
      businessName: 'Nova Nails',
      catalog: [
        { name: 'Gel Manicure', category: 'service', price: 12000, inStock: true },
        { name: 'Cuticle Oil', category: 'product', price: 4500, inStock: true },
      ],
      faqs: [
        {
          id: 'f1',
          question: 'Do you accept bank transfers?',
          keywords: ['transfer', 'bank'],
          answer: 'Yes, we accept instant bank transfers and cards.',
        },
      ],
    });

    assert.equal(findCatalogItem(profile, 'gel manicure')?.price, 12000);
    assert.equal(findCatalogItem(profile, 'cuticle')?.name, 'Cuticle Oil');
    assert.equal(findCatalogItem(profile, 'nonexistent'), null);

    assert.equal(findMatchingBusinessFaq('Can I pay by bank transfer?', profile)?.id, 'f1');
    assert.equal(findMatchingBusinessFaq('What is the weather?', profile), null);

    const disabled = { ...profile, enabled: false };
    assert.equal(findMatchingBusinessFaq('bank transfer', disabled), null);
  });

  it('builds human emotion cues and complete grounded business prompts', () => {
    const emotion = buildHumanEmotionDirective();
    assert.match(emotion, /warm|empathetic|emotionally aware/i);
    assert.match(emotion, /prices|accurate/i);

    assert.equal(buildBusinessSystemPrompt(createDefaultBusinessProfile()), '');

    const active = sanitizeBusinessProfile({
      enabled: true,
      businessName: 'Kora Bakery',
      operatingHours: 'Daily 8 AM - 8 PM',
      location: '12 Palm Ave, Ikeja',
      contactPhone: '+15551234567',
      paymentInstructions: 'Bank: Demo Bank, Acct: 0123456789',
      currency: 'NGN',
      catalog: [{ name: 'Red Velvet Cake', category: 'product', price: 18000, inStock: true }],
      faqs: [{ question: 'Same day delivery?', keywords: ['same day'], answer: 'Order before 2 PM.' }],
    });

    const prompt = buildBusinessSystemPrompt(active);
    assert.match(prompt, /Kora Bakery/);
    assert.match(prompt, /Daily 8 AM - 8 PM/);
    assert.match(prompt, /12 Palm Ave, Ikeja/);
    assert.match(prompt, /₦18,000/);
    assert.match(prompt, /Demo Bank/);
    assert.match(prompt, /create_booking/);
    assert.match(prompt, /create_order/);
    assert.match(prompt, /Order before 2 PM/);

    const waCatalog = formatCatalogForWhatsApp(active);
    assert.match(waCatalog, /Red Velvet Cake/);
    assert.match(waCatalog, /₦18,000/);
  });

  it('parses payment receipts, flags mismatches, and builds warm alerts without auto-paying', () => {
    const order = {
      id: 'ORD-101',
      threadKey: '15550001111@s.whatsapp.net',
      customerName: 'Ada Obi',
      customerPhone: '15550001111',
      items: [{ name: 'Red Velvet Cake', unitPrice: 18000, quantity: 1, lineTotal: 18000 }],
      subtotal: 18000,
      deliveryFee: 2000,
      taxAmount: 0,
      total: 20000,
      currency: 'NGN',
      deliveryAddress: '10 Oak St',
      notes: '',
      status: 'awaiting_payment' as const,
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    };

    const matched = parsePaymentReceiptAnalysis(
      '```json\n{"isPaymentReceipt":true,"amount":"₦20,000","currency":"ngn","reference":"TX-99","senderName":"Ada Obi","confidence":"high"}\n```'
    );
    assert.equal(matched.isPaymentReceipt, true);
    assert.equal(matched.amount, 20000);
    assert.equal(matched.currency, 'NGN');

    const okVerdict = evaluateReceiptAgainstOrder(matched, order);
    assert.equal(okVerdict.matchesAmount, true);
    assert.match(okVerdict.proofNote, /TX-99/);
    assert.match(buildPaymentReceiptOwnerAlert(order, matched, okVerdict), /mark Paid/i);
    assert.match(buildPaymentReceiptCustomerReply(order, matched, okVerdict), /Got your payment receipt, Ada/i);

    const shortPaid = parsePaymentReceiptAnalysis(
      JSON.stringify({ isPaymentReceipt: true, amount: 15000, currency: 'NGN', confidence: 'medium' })
    );
    const mismatch = evaluateReceiptAgainstOrder(shortPaid, order);
    assert.equal(mismatch.matchesAmount, false);
    assert.match(mismatch.statusLabel, /mismatch/i);
  });

  it('builds warm customer status update messages and safe formula-neutralized CSV exports', () => {
    const profile = sanitizeBusinessProfile({
      enabled: true,
      businessName: 'Kora Bakery',
      location: '12 Palm Ave',
      notifyCustomersOnStatusChange: true,
    });
    assert.equal(profile.notifyCustomersOnStatusChange, true);

    const confirmed = buildBookingStatusCustomerMessage(
      {
        id: 'BK-55',
        threadKey: '15550001111@s.whatsapp.net',
        customerName: 'Tunde Bello',
        customerPhone: '15550001111',
        serviceName: 'Cake Tasting',
        servicePrice: 5000,
        date: '2026-12-30',
        time: '2:00 PM',
        notes: '',
        status: 'confirmed',
        createdAt: '2026-12-28T10:00:00.000Z',
        updatedAt: '2026-12-28T10:00:00.000Z',
      },
      profile
    );
    assert.match(confirmed ?? '', /Tunde/);
    assert.match(confirmed ?? '', /confirmed/i);
    assert.match(confirmed ?? '', /12 Palm Ave/);

    const paidMsg = buildOrderStatusCustomerMessage(
      {
        id: 'ORD-55',
        threadKey: '15550001111@s.whatsapp.net',
        customerName: 'Tunde Bello',
        customerPhone: '15550001111',
        items: [{ name: 'Cake', unitPrice: 15000, quantity: 1, lineTotal: 15000 }],
        subtotal: 15000,
        deliveryFee: 0,
        taxAmount: 0,
        total: 15000,
        currency: 'NGN',
        deliveryAddress: 'Pickup',
        notes: '',
        status: 'paid',
        createdAt: '2026-12-28T10:00:00.000Z',
        updatedAt: '2026-12-28T10:00:00.000Z',
      },
      profile
    );
    assert.match(paidMsg ?? '', /Payment confirmed, Tunde/i);

    assert.equal(csvEscapeCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(csvEscapeCell('Hello, "World"'), '"Hello, ""World"""');

    const orders = sanitizeOrdersArray([
      {
        id: 'ORD-55',
        customerName: '=EVIL()',
        items: [{ name: 'Cake', unitPrice: 15000, quantity: 1, lineTotal: 15000 }],
        total: 15000,
        status: 'paid',
      },
      { id: 'BAD' },
    ]);
    assert.equal(orders.length, 1);
    const csv = buildOrdersCsv(orders);
    assert.match(csv, /'=EVIL\(\)/);

    const bookings = sanitizeBookingsArray([
      { id: 'BK-1', customerName: 'Ada', serviceName: 'Trim', status: 'confirmed' },
      { id: '', customerName: 'NoId', serviceName: 'Trim' },
    ]);
    assert.equal(bookings.length, 1);
    assert.match(buildBookingsCsv(bookings), /BK-1/);
  });
});

describe('server/premium', () => {
  it('suppresses raw system confirmations after tool execution while preserving conversational replies', () => {
    assert.equal(suppressRawToolConfirmation('Completed.', true), '');
    assert.equal(suppressRawToolConfirmation('Done!', true), '');
    assert.equal(suppressRawToolConfirmation('Done! (sent_message) [gemini-3.5-flash-lite]', true), '');
    assert.equal(suppressRawToolConfirmation('sent_message, visual_card', true), '');
    assert.equal(suppressRawToolConfirmation('Completed.', false), '');
    assert.equal(
      suppressRawToolConfirmation('Sent the reminder to John for 6 PM.', true),
      'Sent the reminder to John for 6 PM.'
    );
    assert.equal(suppressRawToolConfirmation('Okay, got it!', false), 'Okay, got it!');
  });

  it('enforces NGN 1,600/month premium gating, exempts admins, and never auto-activates on claim', () => {
    const now = new Date('2026-12-28T12:00:00.000Z');
    const base = createDefaultPremiumState();

    // Unpaid standard user blocked
    const denied = canUseAutoReply(base, false, now);
    assert.equal(denied.allowed, false);
    assert.match(denied.reason ?? '', /1,600/);

    // Admin exempt always allowed
    assert.equal(canUseAutoReply(base, true, now).allowed, true);
    assert.equal(buildPremiumStatusSnapshot(base, true, now).status, 'admin');

    // Submitting payment claim validates and keeps access disabled until admin confirms
    const badClaim = submitPremiumPaymentClaim(base, { senderName: 'A', reference: '12' }, now);
    assert.equal(badClaim.ok, false);

    const claim = submitPremiumPaymentClaim(
      base,
      { senderName: 'Adeola Ojo', reference: 'NIP-20261228-9911', amountNgn: 1600 },
      now
    );
    assert.equal(claim.ok, true);
    assert.equal(claim.state.active, false);
    assert.equal(buildPremiumStatusSnapshot(claim.state, false, now).status, 'pending_review');
    assert.equal(canUseAutoReply(claim.state, false, now).allowed, false);

    // Admin grants 30 days -> unlocks access and clears pending claim
    const granted = grantPremiumDays(claim.state, 30, 'admin:test', now);
    assert.equal(granted.active, true);
    assert.equal(granted.lastPaymentRequest, null);
    assert.equal(canUseAutoReply(granted, false, now).allowed, true);
    assert.equal(buildPremiumStatusSnapshot(granted, false, now).daysRemaining, 30);

    // Granting again stacks onto existing expiry
    const extended = grantPremiumDays(granted, 30, 'admin:test', now);
    assert.equal(buildPremiumStatusSnapshot(extended, false, now).daysRemaining, 60);

    // Expiry blocks access cleanly
    const afterExpiry = new Date(Date.parse(extended.expiresAt!) + 60_000);
    assert.equal(buildPremiumStatusSnapshot(extended, false, afterExpiry).status, 'expired');
    assert.equal(canUseAutoReply(extended, false, afterExpiry).allowed, false);

    // Revoke immediately removes access
    const revoked = revokePremium(extended);
    assert.equal(canUseAutoReply(revoked, false, now).allowed, false);

    // Sanitizer handles malformed cache input safely
    const sanitized = sanitizePremiumState({ active: 'yes', expiresAt: 'not-a-date' });
    assert.equal(sanitized.active, false);
    assert.equal(sanitized.expiresAt, null);

    // WhatsApp billing info carries exact user-provided details
    const waText = formatPremiumPaymentInfoForWhatsApp(buildPremiumStatusSnapshot(base, false, now));
    assert.match(waText, new RegExp(String(PREMIUM_PRICE_NGN).replace('1600', '1,600')));
    assert.match(waText, new RegExp(PREMIUM_BANK_NAME));
    assert.match(waText, new RegExp(PREMIUM_ACCOUNT_NUMBER));
    assert.match(waText, new RegExp(PREMIUM_ACCOUNT_NAME));
  });

  it('triggers 3-day expiry warning, daily renewal countdowns, deduplicates per threshold, and resets on renewal', () => {
    const start = new Date('2026-12-01T12:00:00.000Z');
    let state = grantPremiumDays(createDefaultPremiumState(), 30, 'admin:test', start);
    const expMs = Date.parse(state.expiresAt!);

    // Admins never get renewal countdown alerts
    const at3Days = new Date(expMs - 2.5 * 86400000); // ceil = 3 days left
    assert.equal(evaluatePremiumRenewalReminder(state, true, at3Days), null);

    // Silent when > 3 days remaining
    const at5Days = new Date(expMs - 4.2 * 86400000);
    assert.equal(evaluatePremiumRenewalReminder(state, false, at5Days), null);

    // 3-day warning fires once
    const warn3 = evaluatePremiumRenewalReminder(state, false, at3Days);
    assert.ok(warn3);
    assert.equal(warn3.kind, 'countdown');
    assert.equal(warn3.daysRemaining, 3);
    assert.match(warn3.message, /3 Days Left/);
    assert.match(warn3.message, new RegExp(PREMIUM_ACCOUNT_NUMBER));
    state = applyRenewalReminderSent(state, warn3);

    // Same 3-day window deduplicates cleanly
    assert.equal(evaluatePremiumRenewalReminder(state, false, new Date(expMs - 2.2 * 86400000)), null);

    // 2-day countdown fires once
    const at2Days = new Date(expMs - 1.5 * 86400000);
    const warn2 = evaluatePremiumRenewalReminder(state, false, at2Days);
    assert.ok(warn2);
    assert.equal(warn2.kind, 'countdown');
    assert.equal(warn2.daysRemaining, 2);
    assert.match(warn2.message, /2 Days Left/);
    state = applyRenewalReminderSent(state, warn2);
    assert.equal(evaluatePremiumRenewalReminder(state, false, at2Days), null);

    // 1-day final reminder fires once
    const at1Day = new Date(expMs - 0.5 * 86400000);
    const warn1 = evaluatePremiumRenewalReminder(state, false, at1Day);
    assert.ok(warn1);
    assert.equal(warn1.kind, 'countdown');
    assert.equal(warn1.daysRemaining, 1);
    assert.match(warn1.message, /Expires Tomorrow/);
    state = applyRenewalReminderSent(state, warn1);
    assert.equal(evaluatePremiumRenewalReminder(state, false, at1Day), null);

    // Expired reminder fires once and disables active flag
    const afterExp = new Date(expMs + 60_000);
    const expiredNotice = evaluatePremiumRenewalReminder(state, false, afterExp);
    assert.ok(expiredNotice);
    assert.equal(expiredNotice.kind, 'expired');
    assert.equal(expiredNotice.daysRemaining, 0);
    assert.match(expiredNotice.message, /Premium Plan Expired/);
    state = applyRenewalReminderSent(state, expiredNotice);
    assert.equal(state.active, false);
    assert.equal(evaluatePremiumRenewalReminder(state, false, afterExp), null);

    // Renewing resets warning state for the new cycle
    const renewed = grantPremiumDays(state, 30, 'admin:test', afterExp);
    assert.equal(renewed.active, true);
    assert.equal(renewed.lastExpiryWarningDay, null);
    assert.equal(renewed.lastExpiryWarningCycle, null);
  });

  it('formats WhatsApp admin payment alerts and user payment status alerts cleanly', () => {
    const adminMsg = formatAdminPaymentAlertForWhatsApp({
      senderName: 'Adeola Ojo',
      reference: 'NIP-884210',
      amountNgn: 1600,
      userEmail: 'user@example.com',
      userPhone: '2348012345678',
      note: 'Paid via OPay',
      submittedAt: '2026-12-28T12:00:00.000Z',
    });
    assert.match(adminMsg, /New X-Corp AI Payment Proof Alert/);
    assert.match(adminMsg, /Adeola Ojo/);
    assert.match(adminMsg, /NIP-884210/);
    assert.match(adminMsg, /1,600/);
    assert.match(adminMsg, /user@example\.com/);
    assert.match(adminMsg, /\+2348012345678/);

    const submittedMsg = formatUserPaymentStatusAlertForWhatsApp({
      event: 'submitted',
      senderName: 'Adeola Ojo',
      reference: 'NIP-884210',
      amountNgn: 1600,
    });
    assert.match(submittedMsg, /Payment Proof Received/);
    assert.match(submittedMsg, /NIP-884210/);

    const approvedMsg = formatUserPaymentStatusAlertForWhatsApp({
      event: 'approved',
      reference: 'NIP-884210',
      days: 30,
      expiresAt: '2027-01-27T12:00:00.000Z',
    });
    assert.match(approvedMsg, /Premium Activated/);
    assert.match(approvedMsg, /!premium/);

    const rejectedMsg = formatUserPaymentStatusAlertForWhatsApp({
      event: 'rejected',
      reference: 'NIP-884210',
    });
    assert.match(rejectedMsg, /Not Approved/);
    assert.match(rejectedMsg, new RegExp(PREMIUM_ACCOUNT_NUMBER));

    const revokedMsg = formatUserPaymentStatusAlertForWhatsApp({ event: 'revoked' });
    assert.match(revokedMsg, /Premium Paused/);
  });
});
