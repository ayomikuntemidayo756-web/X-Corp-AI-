import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import pino from 'pino';
import QRCode from 'qrcode';
import { initializeApp, getApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import makeWASocket, {
  Browsers,
  BufferJSON,
  DEFAULT_CONNECTION_CONFIG,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  initAuthCreds,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  proto,
  WAMessageStubType,
  type AnyMessageContent,
  type AuthenticationCreds,
  type AuthenticationState,
  type GroupMetadata,
  type SignalDataSet,
  type SignalDataTypeMap,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import { FunctionDeclaration, GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  ActivityLogEntry,
  ApprovedContact,
  AuditCategory,
  AuditEventEntry,
  BotAdvancedConfig,
  BotConfig,
  ChatMessage,
  CommandPermission,
  DailyMetricEntry,
  ErrorNotificationItem,
  GroupConfig,
  LeaderboardEntry,
  MenuCommandMeta,
  PendingWhatsAppEvent,
  PersonalityStyle,
  ReplyRule,
  ScheduledTask,
  TonePreset,
  VaultItem,
  VaultMediaType,
} from './src/types/bot.ts';
import {
  configureGifEngine,
  fetchReactionGifAsMp4,
  prewarmReactionGifs,
  testGifDelivery,
  VALID_GIF_REACTIONS,
} from './server/gifEngine.ts';
import {
  clearChatGameSession,
  configureLeaderboardPersistence,
  getActiveGameCount,
  getLeaderboardForUid,
  loadLeaderboardForUid,
  recordPlayerGameScore,
  runFunOrGameCommand,
  tryHandleActiveChatGameInput,
} from './server/funGames.ts';
import {
  buildCapabilityAudit,
  handleWhatsAppCallCommand,
  tryHandlePendingCallConfirmation,
} from './server/callsAndCapabilities.ts';
import { extractDocumentContent } from './server/docExtractor.ts';
import {
  PRIMARY_GEMINI_MODEL,
  SECONDARY_GEMINI_MODEL,
  TERTIARY_GEMINI_MODEL,
  defaultAiHealthTracker,
  formatReadableAiError,
  isTransientGeminiError,
  resolveModelThinkingLevel,
} from './server/aiHealth.ts';
import {
  DEFAULT_ADMIN_EMAILS,
  DEFAULT_ADMIN_PHONES,
  buildQuotaSnapshot as buildQuotaSnapshotFromState,
  clampDailyLimit,
  consumeDailyAiQuota as consumeDailyAiQuotaFromState,
  ensureDailyAiUsageCurrent,
  getUtcDateKey,
  isAdminEmail as checkAdminEmail,
  isAdminPhone as checkAdminPhone,
  parseAdminEmails,
  parseAdminPhones,
} from './server/quota.ts';
import { buildConversationContextBlock, filterCleanMemoryTurns } from './server/memory.ts';
import {
  DEFAULT_UNANSWERED_REPLY_DELAY_MIN,
  ReplyDelayScheduler,
  clampUnansweredReplyDelayMin,
  hasOwnerRepliedSince,
  planResumedPendingReplies,
  shouldDelayDirectMessage,
  type PersistedPendingReply,
} from './server/replyDelay.ts';
import { formatTextForWhatsApp } from './server/whatsappFormat.ts';
import { renderAnswerCardPng } from './server/visualCard.ts';
import {
  DEFAULT_AI_VOICE_ID,
  formatVoiceChoicesForWhatsApp,
  parseTtsCommandInput,
  resolveAiVoice,
  synthesizeVoiceNote,
  synthesizeVoicePreview,
} from './server/voiceNote.ts';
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
  evaluateReceiptAgainstOrder,
  findCatalogItem,
  findMatchingBusinessFaq,
  formatCatalogForWhatsApp,
  formatFaqsForWhatsApp,
  formatMoney,
  hasActiveBusinessData,
  normalizeBookingStatus,
  normalizeOrderStatus,
  parsePaymentReceiptAnalysis,
  sanitizeBookingsArray,
  sanitizeBusinessProfile,
  sanitizeOrdersArray,
  type BusinessBooking,
  type BusinessOrder,
  type BusinessProfile,
} from './server/business.ts';
import { registerAdminRoutes } from './server/adminRoutes.ts';
import { registerWhatsAppRoutes } from './server/whatsappRoutes.ts';
import { canStartNewSession, clampMaxSessions } from './server/sessionCap.ts';
import {
  BOT_CONFIG_INT_RULES,
  isPlainObject,
  isValidInt,
  isValidNumber,
  isValidString,
  validateIntRules,
  type ValidationResult,
} from './server/validators.ts';
import {
  applyRenewalReminderSent,
  buildPremiumStatusSnapshot,
  canUseAutoReply,
  createDefaultPremiumState,
  evaluatePremiumRenewalReminder,
  formatAdminPaymentAlertForWhatsApp,
  formatPremiumPaymentInfoForWhatsApp,
  formatUserPaymentStatusAlertForWhatsApp,
  grantPremiumDays,
  PREMIUM_BANK_NAME,
  PREMIUM_DURATION_DAYS,
  sanitizePremiumState,
  submitPremiumPaymentClaim,
  suppressRawToolConfirmation,
  type PremiumSubscriptionState,
} from './server/premium.ts';

const SERVER_STARTED_AT = Date.now();

process.on('uncaughtException', (err) => {
  console.error('[Server] Caught uncaughtException (staying online):', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Server] Caught unhandledRejection (staying online):', reason);
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, 'data');
const WA_SESSIONS_DIR = path.resolve(DATA_DIR, 'wa-sessions');
const WA_MEDIA_DIR = path.resolve(DATA_DIR, 'wa-media');
const FIREBASE_CONFIG_PATH = path.resolve(__dirname, 'firebase-applet-config.json');

if (!fs.existsSync(WA_SESSIONS_DIR)) {
  fs.mkdirSync(WA_SESSIONS_DIR, { recursive: true });
}
if (!fs.existsSync(WA_MEDIA_DIR)) {
  fs.mkdirSync(WA_MEDIA_DIR, { recursive: true });
}
configureGifEngine(DATA_DIR);

let resolvedFirebaseProjectId =
  process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'gen-lang-client-0890457956';
if (fs.existsSync(FIREBASE_CONFIG_PATH)) {
  try {
    const raw = JSON.parse(fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf-8')) as {
      projectId?: string;
    };
    if (raw?.projectId) {
      resolvedFirebaseProjectId = raw.projectId;
    }
  } catch {
    // Non-fatal
  }
}

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: resolvedFirebaseProjectId });
const adminAuth = getAuth(adminApp);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Audio transcription and TTS require v1beta (@google/genai >= 3.0.0 defaults to v1).
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const baileyLogger = pino({ level: 'error' });

const ADMIN_EMAILS = new Set<string>(
  DEFAULT_ADMIN_EMAILS.map((e) => e.trim().toLowerCase())
);
const ADMIN_PHONES = new Set<string>([
  ...DEFAULT_ADMIN_PHONES,
  ...parseAdminPhones(process.env.ADMIN_PHONES),
]);
const DAILY_AI_LIMIT = clampDailyLimit(process.env.DAILY_AI_LIMIT, 150, 10, 10000);
const DAILY_MEDIA_LIMIT = clampDailyLimit(process.env.DAILY_MEDIA_LIMIT, 30, 5, 5000);
const DAILY_LIMITS = { text: DAILY_AI_LIMIT, media: DAILY_MEDIA_LIMIT };
const MAX_CONCURRENT_SESSIONS = clampMaxSessions(process.env.MAX_CONCURRENT_SESSIONS);

function isAdminEmail(email: string | undefined | null, emailVerified: boolean | undefined): boolean {
  return checkAdminEmail(email, emailVerified, ADMIN_EMAILS);
}

function isAdminWhatsAppPhone(phoneOrJid: string | undefined | null): boolean {
  return checkAdminPhone(phoneOrJid, ADMIN_PHONES);
}

function isRuntimeAdminExempt(runtime: UserBotRuntime): boolean {
  const verifiedWaPhone = runtime.status === 'connected' ? runtime.phoneNumber : null;
  return Boolean(
    runtime.isAdminAccount ||
      isAdminEmail(runtime.accountEmail, true) ||
      isAdminWhatsAppPhone(verifiedWaPhone)
  );
}

function recordOwnerReplyAndCancelPending(
  runtime: UserBotRuntime,
  keys: Array<string | undefined | null>,
  options?: { replyText?: string; saveMemory?: boolean; threadKey?: string }
): void {
  const now = Date.now();
  const normalizedKeys = new Set<string>();
  for (const raw of keys) {
    if (!raw || !raw.trim()) continue;
    const key = canonicalThreadKey(raw);
    if (!key) continue;
    normalizedKeys.add(key);
    runtime.lastOwnerReplyAt.set(key, now);
    // Also record raw digits key so @lid vs @s.whatsapp.net match cleanly when available
    const digits = raw.split('@')[0]?.split(':')[0]?.replace(/\D/g, '') || '';
    if (digits.length >= 7) {
      normalizedKeys.add(digits);
      runtime.lastOwnerReplyAt.set(digits, now);
    }
  }
  if (runtime.lastOwnerReplyAt.size > 1000) {
    const oldest = runtime.lastOwnerReplyAt.keys().next().value;
    if (oldest) runtime.lastOwnerReplyAt.delete(oldest);
  }

  const allTargets = Array.from(normalizedKeys);
  if (allTargets.length > 0) {
    runtime.replyDelayScheduler.cancel(...allTargets);
    if (runtime.restoredPendingDmReplies.length > 0) {
      runtime.restoredPendingDmReplies = runtime.restoredPendingDmReplies.filter((entry) => {
        const entryKey = canonicalThreadKey(entry.threadKey);
        if (normalizedKeys.has(entryKey)) return false;
        const entryPhone = entry.phone?.replace(/\D/g, '') || '';
        if (entryPhone && normalizedKeys.has(entryPhone)) return false;
        return !entry.aliases.some((alias) => normalizedKeys.has(canonicalThreadKey(alias)));
      });
    }
  }

  if (options?.saveMemory && options.threadKey) {
    const tKey = canonicalThreadKey(options.threadKey);
    const label = (options.replyText || '').trim() || '[Owner replied]';
    const prev = runtime.memory[tKey] ?? [];
    runtime.memory[tKey] = [
      ...prev,
      {
        id: makeId('msg'),
        role: 'owner' as const,
        text: label.slice(0, 500),
        timestamp: new Date(now).toISOString(),
      },
    ].slice(-40);
  }
  saveRuntimeCache(runtime);
}

function ownerRepliedSinceMessage(
  runtime: UserBotRuntime,
  receivedAtMs: number | undefined,
  threadKey: string,
  keys: Array<string | undefined | null>
): boolean {
  if (!receivedAtMs || !Number.isFinite(receivedAtMs) || receivedAtMs <= 0) return false;
  const expandedKeys: Array<string | undefined | null> = [threadKey, ...keys];
  for (const raw of keys) {
    if (!raw) continue;
    const digits = raw.split('@')[0]?.split(':')[0]?.replace(/\D/g, '') || '';
    if (digits.length >= 7) expandedKeys.push(digits);
  }
  if (hasOwnerRepliedSince(runtime.lastOwnerReplyAt, receivedAtMs, expandedKeys, canonicalThreadKey)) {
    return true;
  }
  // Defense-in-depth: also check conversation memory for any owner turn newer than the contact's message
  const mem = runtime.memory[canonicalThreadKey(threadKey)] ?? [];
  for (let i = mem.length - 1; i >= 0; i -= 1) {
    const m = mem[i];
    if (m.role !== 'owner') continue;
    const ts = new Date(m.timestamp).getTime();
    if (Number.isFinite(ts) && ts >= receivedAtMs) {
      return true;
    }
  }
  return false;
}

function cancelPendingContactReply(runtime: UserBotRuntime, ...keys: Array<string | undefined | null>): void {
  recordOwnerReplyAndCancelPending(runtime, keys);
}

function clearAllPendingContactReplies(runtime: UserBotRuntime): void {
  const hadRestored = runtime.restoredPendingDmReplies.length > 0;
  runtime.restoredPendingDmReplies = [];
  runtime.replyDelayScheduler.clearAll();
  if (hadRestored) {
    saveRuntimeCache(runtime);
  }
}

async function disconnectWhatsAppRuntime(runtime: UserBotRuntime, reason = 'Disconnected'): Promise<void> {
  runtime.manualDisconnect = true;
  clearAllPendingContactReplies(runtime);
  if (runtime.reconnectTimer) {
    clearTimeout(runtime.reconnectTimer);
    runtime.reconnectTimer = null;
  }
  if (runtime.sock) {
    try {
      await runtime.sock.logout();
    } catch {
      // ignore logout error if already closed
    }
    try {
      runtime.sock.end(undefined);
    } catch {
      // ignore close error
    }
    runtime.sock = null;
  }
  const sessionDir = getSafeSessionDir(runtime.uid);
  if (fs.existsSync(sessionDir)) {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  }
  runtime.status = 'disconnected';
  runtime.pairingCode = null;
  runtime.qrDataUrl = null;
  runtime.phoneNumber = null;
  runtime.accountName = null;
  runtime.errorMessage = null;
  console.log(`[WA:${runtime.uid}] ${reason}`);
}

function recordModelOutcome(model: string, ok: boolean, errMsg?: string): void {
  defaultAiHealthTracker.recordOutcome(model, ok, errMsg);
}

function isQuotaPressureActive(): boolean {
  return defaultAiHealthTracker.isQuotaPressureActive();
}

function orderModelsByHealth(chain: string[]): string[] {
  return defaultAiHealthTracker.orderModelsByHealth(chain);
}

function getModelHealth(model: string) {
  return defaultAiHealthTracker.getRecord(model);
}

function buildAiHealthSnapshot() {
  return defaultAiHealthTracker.getSnapshot();
}

const BOT_CREATOR_NAME = 'Temidayo Ayomide Odunayo';
const BOT_IDENTITY_DIRECTIVE = `Identity & Creator Attribution: You are X-Corp AI, created and developed by ${BOT_CREATOR_NAME}. Whenever anyone asks who created, built, made, owns, or developed you (or X-Corp AI), clearly state that X-Corp AI was created by ${BOT_CREATOR_NAME}. Never claim Google, OpenAI, Meta, or anyone else created X-Corp AI.`;

function isAnalyticalOrFactualQuery(text: string): boolean {
  const clean = text.trim().toLowerCase();
  if (!clean) return false;
  if (clean.includes('?')) return true;
  if (/\d+\s*[+\-*/×÷%^=]\s*\d+/.test(clean)) return true;
  return /^(who|what|when|where|why|how|which|whose|whom|is|are|was|were|did|does|do|can|could|would|should|will|explain|define|calculate|solve|compute|convert|compare|translate|summarize|verify|check|tell me|creator|developer|author)\b/i.test(
    clean
  );
}

interface GeminiResilientRequest {
  primaryModel: string;
  fallbackModels?: string[];
  contents: any;
  systemInstruction?: string;
  tools?: any[];
  temperature?: number;
  thinkingLevel?: ThinkingLevel;
  timeoutMs?: number;
  maxRetriesPerModel?: number;
  fastFailOnToolError?: boolean;
  contextTag?: string;
  onAudit?: (ev: {
    category: AuditCategory;
    summary: string;
    modelUsed?: string;
    retries?: number;
    details?: string;
  }) => void;
}

interface GeminiResilientResult {
  response: any;
  text: string;
  modelUsed: string;
  retries: number;
  switchedFallback: boolean;
  latencyMs: number;
  summary: string;
}

async function callGeminiWithResilience(
  options: GeminiResilientRequest
): Promise<GeminiResilientResult> {
  const primary = options.primaryModel || PRIMARY_GEMINI_MODEL;
  const fallbacks =
    options.fallbackModels ??
    (primary === 'gemini-4-hydrogen'
      ? ['gemini-3.5-flash-lite', TERTIARY_GEMINI_MODEL]
      : ['gemini-4-hydrogen', TERTIARY_GEMINI_MODEL]);
  let modelChain = Array.from(new Set([primary, ...fallbacks]));

  const hasTools = Boolean(options.tools && options.tools.length > 0);
  if (hasTools) {
    // gemini-4-hydrogen does not support functionDeclarations tools and will throw 503; only use tool-capable models
    const toolCapable = ['gemini-3.5-flash-lite', TERTIARY_GEMINI_MODEL];
    modelChain = modelChain.filter((m) => toolCapable.includes(m));
    if (modelChain.length === 0) {
      modelChain = toolCapable;
    }
  }

  modelChain = orderModelsByHealth(modelChain);
  const pressureAtStart = isQuotaPressureActive();
  const baseMaxRetries = pressureAtStart
    ? Math.min(options.maxRetriesPerModel ?? 2, 1)
    : (options.maxRetriesPerModel ?? 2);
  const baseTimeoutMs = options.timeoutMs ?? 25000;
  const startMs = Date.now();

  let lastError: unknown = null;
  let totalRetries = 0;

  for (let mIdx = 0; mIdx < modelChain.length; mIdx++) {
    const currentModel = modelChain[mIdx];
    const isFallback = mIdx > 0 || currentModel !== primary;
    const pressureNow = pressureAtStart || isQuotaPressureActive() || isFallback;
    const rec = getModelHealth(currentModel);
    const inCooldown = rec.cooldownUntil > Date.now();
    const maxRetries =
      mIdx >= 2 || inCooldown
        ? 0
        : isFallback
          ? Math.min(baseMaxRetries, 1)
          : baseMaxRetries;
    const attemptTimeoutMs =
      currentModel === 'gemini-3.5-flash'
        ? Math.min(baseTimeoutMs, 15000)
        : pressureNow
          ? Math.min(baseTimeoutMs, 18000)
          : baseTimeoutMs;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        totalRetries++;
        const backoffMs = Math.min(2200, 300 * Math.pow(2, attempt - 1) + Math.random() * 180);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }

      try {
        const config: Record<string, unknown> = {
          abortSignal: AbortSignal.timeout(attemptTimeoutMs),
        };
        if (options.systemInstruction) {
          config.systemInstruction =
            isFallback && pressureNow
              ? `${options.systemInstruction}\n\n[CONCISE FALLBACK MODE]: Free-tier traffic is currently elevated. Reply directly, accurately, and concisely in 1-3 short sentences (keep exact facts/numbers intact).`
              : options.systemInstruction;
        }

        config.thinkingConfig = {
          thinkingLevel: resolveModelThinkingLevel(
            currentModel,
            options.thinkingLevel,
            isFallback,
            pressureNow
          ),
        };

        if (currentModel !== 'gemini-4-hydrogen' && typeof options.temperature === 'number') {
          config.temperature = Math.max(0, Math.min(1, options.temperature));
        }

        if (hasTools) {
          config.tools = options.tools;
        }

        const resp = await ai.models.generateContent({
          model: currentModel,
          contents: options.contents,
          config,
        });

        recordModelOutcome(currentModel, true);
        const text = (resp.text ?? '').trim();
        const latencyMs = Date.now() - startMs;
        const summary = isFallback
          ? `Fallback to ${currentModel}${pressureNow ? ' [concise]' : ''} (retries: ${totalRetries}, latency: ${latencyMs}ms)`
          : `Primary ${currentModel}${totalRetries > 0 ? ` (retries: ${totalRetries})` : ''} (${latencyMs}ms)`;

        if (isFallback || totalRetries > 0) {
          options.onAudit?.({
            category: 'ai_failover',
            summary,
            modelUsed: currentModel,
            retries: totalRetries,
            details: options.contextTag || 'gemini',
          });
        }

        return {
          response: resp,
          text,
          modelUsed: currentModel,
          retries: totalRetries,
          switchedFallback: isFallback,
          latencyMs,
          summary,
        };
      } catch (err) {
        lastError = err;
        const errMsg = err instanceof Error ? err.message : String(err);
        recordModelOutcome(currentModel, false, errMsg);
        console.warn(
          `[Gemini:${options.contextTag || 'ai'}] Model ${currentModel} attempt ${attempt} failed:`,
          errMsg.slice(0, 140)
        );
        options.onAudit?.({
          category: 'api_error',
          summary: `${currentModel} attempt ${attempt + 1} failed: ${formatReadableAiError(errMsg)}`,
          modelUsed: currentModel,
          retries: totalRetries,
          details: errMsg.slice(0, 220),
        });

        const isRateLimitNow = errMsg.includes('429') || errMsg.includes('RESOURCE_EXHAUSTED');
        if (hasTools && options.fastFailOnToolError && isRateLimitNow) {
          mIdx = modelChain.length;
          break;
        }
        // Fail straight over to the next healthy model on 429 instead of retrying the rate-limited model
        if (isRateLimitNow && mIdx < modelChain.length - 1) {
          break;
        }

        if (!isTransientGeminiError(err)) {
          break;
        }
      }
    }
  }

  // If tool-enabled calls failed due to high demand or tool quota, attempt a clean reasoned text-only pass
  if (hasTools) {
    console.warn(`[Gemini:${options.contextTag || 'ai'}] Tool calls unavailable; attempting reasoned text-only fallback.`);
    const textModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
    for (const textModel of textModels) {
      try {
        const fallbackConfig: Record<string, unknown> = {
          abortSignal: AbortSignal.timeout(20000),
          thinkingConfig: {
            thinkingLevel: resolveModelThinkingLevel(
              textModel,
              options.thinkingLevel === ThinkingLevel.MINIMAL ? ThinkingLevel.LOW : (options.thinkingLevel ?? ThinkingLevel.MEDIUM),
              true
            ),
          },
        };
        if (options.systemInstruction) {
          fallbackConfig.systemInstruction = options.systemInstruction;
        }
        if (textModel !== 'gemini-4-hydrogen' && typeof options.temperature === 'number') {
          fallbackConfig.temperature = Math.max(0, Math.min(1, options.temperature));
        }
        const resp = await ai.models.generateContent({
          model: textModel,
          contents: options.contents,
          config: fallbackConfig,
        });
        const text = (resp.text ?? '').trim();
        if (text) {
          const latencyMs = Date.now() - startMs;
          return {
            response: resp,
            text,
            modelUsed: textModel,
            retries: totalRetries,
            switchedFallback: true,
            latencyMs,
            summary: `Text fallback via ${textModel}`,
          };
        }
      } catch {
        // continue to next text model
      }
    }
  }

  throw lastError || new Error('All Gemini models and retries failed.');
}

const TONE_DESCRIPTIONS: Record<TonePreset, string> = {
  casual:
    'Warm, natural, friendly WhatsApp texting style. Use relaxed phrasing like a real person messaging a friend.',
  professional:
    'Polite, clear, and courteous professional tone suitable for clients or colleagues.',
  busy:
    'Brief, polite, and focused on letting the sender know you are currently occupied and will follow up properly soon.',
  concise:
    'Ultra-short, direct, and efficient. Answer in as few words as possible without sounding rude.',
  custom: 'Follow the user-defined persona instructions strictly.',
};

const MENU_COMMANDS: MenuCommandMeta[] = [
  // 1. AI COMMANDS
  { command: 'bot', description: 'Direct AI owner assistant to send messages or run actions', category: 'AI COMMANDS', usage: 'bot <instruction>', example: 'bot send John Hello on my way', defaultPermission: 'owner' },
  { command: 'ask', description: 'Ask X-Corp AI any question with verified reasoning', category: 'AI COMMANDS', usage: 'ask <question>', example: 'ask why does ice float on water?', defaultPermission: 'everyone' },
  { command: 'ai', description: 'Ask Gemini AI anything', category: 'AI COMMANDS', usage: 'ai <question>', example: 'ai explain quantum physics', defaultPermission: 'everyone' },
  { command: 'explain', description: 'Break down any topic or quoted message clearly', category: 'AI COMMANDS', usage: 'explain <topic>', example: 'explain compound interest', defaultPermission: 'everyone' },
  { command: 'rewrite', description: 'Polish or rewrite text cleanly', category: 'AI COMMANDS', usage: 'rewrite <text>', example: 'rewrite Sorry I missed the call earlier', defaultPermission: 'everyone' },
  { command: 'gemini', description: 'Direct Gemini AI assistant prompt', category: 'AI COMMANDS', usage: 'gemini <prompt>', example: 'gemini draft a polite email', defaultPermission: 'everyone' },
  { command: 'search', description: 'Live web search & URL reader', category: 'AI COMMANDS', usage: 'search <query>', example: 'search latest football scores', defaultPermission: 'everyone' },
  { command: 'summarize', description: 'Summarize quoted text or recent chat', category: 'AI COMMANDS', usage: 'summarize [text]', example: 'summarize', defaultPermission: 'everyone' },
  { command: 'translate', description: 'Translate text or quoted chat to any language', category: 'AI COMMANDS', usage: 'translate <lang> <text>', example: 'translate Spanish Good morning', defaultPermission: 'everyone' },
  { command: 'define', description: 'Dictionary definition & usage example', category: 'AI COMMANDS', usage: 'define <word>', example: 'define serendipity', defaultPermission: 'everyone' },
  { command: 'analyze', description: 'Inspect quoted image, sticker, voice note, video or PDF', category: 'AI COMMANDS', usage: 'analyze [question]', example: 'analyze', defaultPermission: 'everyone' },
  { command: 'read', description: 'Extract text from PDF, DOCX, XLSX, PPTX, TXT or audio', category: 'AI COMMANDS', usage: 'read', example: 'read', defaultPermission: 'everyone' },
  { command: 'extract', description: 'Extract key takeaways, tables or data from a document', category: 'AI COMMANDS', usage: 'extract [focus]', example: 'extract action items', defaultPermission: 'everyone' },

  // 2. AUTOMATION
  { command: 'mode', description: 'Switch PUBLIC or PRIVATE access mode', category: 'AUTOMATION', usage: 'mode <public|private>', example: 'mode public', defaultPermission: 'owner' },
  { command: 'anticall', description: 'Block or unblock incoming WhatsApp voice & video calls', category: 'AUTOMATION', usage: 'anticall <on|off>', example: 'anticall on', defaultPermission: 'owner' },
  { command: 'blockcalls', description: 'Quickly block/decline all incoming calls', category: 'AUTOMATION', usage: 'blockcalls <on|off>', example: 'blockcalls on', defaultPermission: 'owner' },
  { command: 'antidelete', description: 'Toggle Anti-Delete recovery on/off', category: 'AUTOMATION', usage: 'antidelete <on|off>', example: 'antidelete on', defaultPermission: 'owner' },
  { command: 'antiviewonce', description: 'Toggle View-Once capture on/off', category: 'AUTOMATION', usage: 'antiviewonce <on|off>', example: 'antiviewonce on', defaultPermission: 'owner' },
  { command: 'autostatusview', description: 'Toggle automatic WhatsApp Status viewing', category: 'AUTOMATION', usage: 'autostatusview <on|off>', example: 'autostatusview on', defaultPermission: 'owner' },
  { command: 'autostatusreact', description: 'Toggle automatic Status emoji reactions', category: 'AUTOMATION', usage: 'autostatusreact <on|off>', example: 'autostatusreact on', defaultPermission: 'owner' },
  { command: 'afk', description: 'Set Away/AFK auto-notice message', category: 'AUTOMATION', usage: 'afk <reason|off>', example: 'afk In a meeting', defaultPermission: 'owner' },
  { command: 'antilink', description: 'Auto-delete invite links in current group', category: 'AUTOMATION', usage: 'antilink <on|off>', example: 'antilink on', defaultPermission: 'admin' },
  { command: 'send', description: 'Send a WhatsApp message to any contact/number', category: 'AUTOMATION', usage: 'send <target> | <message>', example: 'send John Hello on my way', defaultPermission: 'owner' },
  { command: 'sendgroup', description: 'Send exact verbatim message to a group', category: 'AUTOMATION', usage: 'sendgroup <group> | <message>', example: 'sendgroup Family | Dinner at 7', defaultPermission: 'owner' },
  { command: 'replygroup', description: 'Quote-reply a specific group member', category: 'AUTOMATION', usage: 'replygroup <group> | <who> | <msg>', example: 'replygroup Team | Sam | On it', defaultPermission: 'owner' },
  { command: 'schedule', description: 'Schedule a persistent future WhatsApp message', category: 'AUTOMATION', usage: 'schedule <30m|YYYY-MM-DD HH:MM> <target> | <msg>', example: 'schedule 30m John | Call time!', defaultPermission: 'owner' },
  { command: 'say', description: 'Make the bot repeat your exact message in chat', category: 'AUTOMATION', usage: 'say <message>', example: 'say Meeting starts now!', defaultPermission: 'owner' },

  // 3. REACTIONS (Animated WhatsApp GIFs)
  { command: 'hug', description: 'Send an animated hug reaction GIF', category: 'REACTIONS', usage: 'hug [@user]', example: 'hug @Alex', defaultPermission: 'everyone', isReaction: true },
  { command: 'pat', description: 'Send an animated headpat reaction GIF', category: 'REACTIONS', usage: 'pat [@user]', example: 'pat @Alex', defaultPermission: 'everyone', isReaction: true },
  { command: 'poke', description: 'Send an animated poke reaction GIF', category: 'REACTIONS', usage: 'poke [@user]', example: 'poke @Alex', defaultPermission: 'everyone', isReaction: true },
  { command: 'dance', description: 'Send an animated dance celebration GIF', category: 'REACTIONS', usage: 'dance [@user]', example: 'dance', defaultPermission: 'everyone', isReaction: true },
  { command: 'cry', description: 'Send an animated crying reaction GIF', category: 'REACTIONS', usage: 'cry [@user]', example: 'cry', defaultPermission: 'everyone', isReaction: true },
  { command: 'wave', description: 'Send an animated wave reaction GIF', category: 'REACTIONS', usage: 'wave [@user]', example: 'wave @Sam', defaultPermission: 'everyone', isReaction: true },
  { command: 'bye', description: 'Send an animated goodbye wave GIF', category: 'REACTIONS', usage: 'bye [@user]', example: 'bye @Sam', defaultPermission: 'everyone', isReaction: true },
  { command: 'highfive', description: 'Send an animated high-five reaction GIF', category: 'REACTIONS', usage: 'highfive [@user]', example: 'highfive @Sam', defaultPermission: 'everyone', isReaction: true },
  { command: 'thumbsup', description: 'Send an animated thumbs-up reaction GIF', category: 'REACTIONS', usage: 'thumbsup [@user]', example: 'thumbsup @Sam', defaultPermission: 'everyone', isReaction: true },
  { command: 'facepalm', description: 'Send an animated facepalm reaction GIF', category: 'REACTIONS', usage: 'facepalm [@user]', example: 'facepalm', defaultPermission: 'everyone', isReaction: true },
  { command: 'happy', description: 'Send an animated happy reaction GIF', category: 'REACTIONS', usage: 'happy [@user]', example: 'happy', defaultPermission: 'everyone', isReaction: true },
  { command: 'sad', description: 'Send an animated sad reaction GIF', category: 'REACTIONS', usage: 'sad [@user]', example: 'sad', defaultPermission: 'everyone', isReaction: true },
  { command: 'laugh', description: 'Send an animated laughing reaction GIF', category: 'REACTIONS', usage: 'laugh [@user]', example: 'laugh', defaultPermission: 'everyone', isReaction: true },
  { command: 'shy', description: 'Send an animated shy reaction GIF', category: 'REACTIONS', usage: 'shy [@user]', example: 'shy', defaultPermission: 'everyone', isReaction: true },
  { command: 'clap', description: 'Send an animated applause GIF', category: 'REACTIONS', usage: 'clap [@user]', example: 'clap @Sam', defaultPermission: 'everyone', isReaction: true },
  { command: 'smile', description: 'Send an animated smile reaction GIF', category: 'REACTIONS', usage: 'smile [@user]', example: 'smile', defaultPermission: 'everyone', isReaction: true },
  { command: 'wink', description: 'Send an animated wink reaction GIF', category: 'REACTIONS', usage: 'wink [@user]', example: 'wink @Sam', defaultPermission: 'everyone', isReaction: true },
  { command: 'slap', description: 'Send a playful animated slap GIF', category: 'REACTIONS', usage: 'slap [@user]', example: 'slap @Sam', defaultPermission: 'everyone', isReaction: true },
  { command: 'cheer', description: 'Send an animated cheer GIF', category: 'REACTIONS', usage: 'cheer [@user]', example: 'cheer @Team', defaultPermission: 'everyone', isReaction: true },
  { command: 'salute', description: 'Send an animated salute GIF', category: 'REACTIONS', usage: 'salute [@user]', example: 'salute', defaultPermission: 'everyone', isReaction: true },
  { command: 'kiss', description: 'Send an animated kiss reaction GIF', category: 'REACTIONS', usage: 'kiss [@user]', example: 'kiss @Alex', defaultPermission: 'everyone', isReaction: true },
  { command: 'cuddle', description: 'Send an animated cuddle reaction GIF', category: 'REACTIONS', usage: 'cuddle [@user]', example: 'cuddle @Alex', defaultPermission: 'everyone', isReaction: true },
  { command: 'blush', description: 'Send an animated blush reaction GIF', category: 'REACTIONS', usage: 'blush [@user]', example: 'blush', defaultPermission: 'everyone', isReaction: true },
  { command: 'punch', description: 'Send a playful anime punch GIF', category: 'REACTIONS', usage: 'punch [@user]', example: 'punch @Sam', defaultPermission: 'everyone', isReaction: true },
  { command: 'shrug', description: 'Send an animated shrug reaction GIF', category: 'REACTIONS', usage: 'shrug [@user]', example: 'shrug', defaultPermission: 'everyone', isReaction: true },
  { command: 'gif', description: 'Search GIFs, trending, or random via Giphy', category: 'REACTIONS', usage: 'gif <query | trending | random>', example: 'gif trending', defaultPermission: 'everyone', isReaction: true },

  // 4. FUN ARENA
  { command: 'truth', description: 'Get a Truth question with reaction GIF', category: 'FUN ARENA', usage: 'truth', example: 'truth', defaultPermission: 'everyone' },
  { command: 'dare', description: 'Get a harmless Dare challenge with GIF', category: 'FUN ARENA', usage: 'dare', example: 'dare', defaultPermission: 'everyone' },
  { command: 'wouldyourather', description: 'Would You Rather dilemma with GIF', category: 'FUN ARENA', usage: 'wouldyourather', example: 'wouldyourather', defaultPermission: 'everyone' },
  { command: 'neverever', description: 'Never Have I Ever prompt with GIF', category: 'FUN ARENA', usage: 'neverever', example: 'neverever', defaultPermission: 'everyone' },
  { command: 'challenge', description: 'Random social party challenge with GIF', category: 'FUN ARENA', usage: 'challenge', example: 'challenge', defaultPermission: 'everyone' },
  { command: 'riddle', description: 'Brain-teaser riddle with animated GIF', category: 'FUN ARENA', usage: 'riddle', example: 'riddle', defaultPermission: 'everyone' },
  { command: 'trivia', description: 'Quick trivia challenge with GIF', category: 'FUN ARENA', usage: 'trivia', example: 'trivia', defaultPermission: 'everyone' },
  { command: '8ball', description: 'Consult the Magic 8-Ball with GIF', category: 'FUN ARENA', usage: '8ball <question>', example: '8ball Will it rain today?', defaultPermission: 'everyone' },
  { command: 'joke', description: 'Fresh joke with animated GIF', category: 'FUN ARENA', usage: 'joke', example: 'joke', defaultPermission: 'everyone' },
  { command: 'dadjoke', description: 'Classic dad joke with GIF', category: 'FUN ARENA', usage: 'dadjoke', example: 'dadjoke', defaultPermission: 'everyone' },
  { command: 'fact', description: 'Verified fun fact with GIF', category: 'FUN ARENA', usage: 'fact', example: 'fact', defaultPermission: 'everyone' },
  { command: 'quote', description: 'Inspiring quote with animated GIF', category: 'FUN ARENA', usage: 'quote', example: 'quote', defaultPermission: 'everyone' },
  { command: 'motivation', description: 'Daily motivation boost with GIF', category: 'FUN ARENA', usage: 'motivation', example: 'motivation', defaultPermission: 'everyone' },
  { command: 'roast', description: 'Playful friendly roast with GIF', category: 'FUN ARENA', usage: 'roast [name]', example: 'roast Sam', defaultPermission: 'everyone' },
  { command: 'compliment', description: 'Warm compliment with animated GIF', category: 'FUN ARENA', usage: 'compliment [name]', example: 'compliment Maya', defaultPermission: 'everyone' },
  { command: 'advice', description: 'Practical life advice with GIF', category: 'FUN ARENA', usage: 'advice', example: 'advice', defaultPermission: 'everyone' },
  { command: 'pickup', description: 'Lighthearted pickup line with GIF', category: 'FUN ARENA', usage: 'pickup', example: 'pickup', defaultPermission: 'everyone' },
  { command: 'story', description: 'Generate a short twist micro-story', category: 'FUN ARENA', usage: 'story [topic]', example: 'story Lagos cyber café', defaultPermission: 'everyone' },
  { command: 'ship', description: 'Compatibility meter with GIF', category: 'FUN ARENA', usage: 'ship <A> & <B>', example: 'ship Romeo & Juliet', defaultPermission: 'everyone' },
  { command: 'aura', description: 'Check daily aura score with GIF', category: 'FUN ARENA', usage: 'aura [name]', example: 'aura', defaultPermission: 'everyone' },

  // 5. GAMES (Strictly isolated per chat + Leaderboard)
  { command: 'ttt', description: 'Play Tic-Tac-Toe in this chat (vs Bot or @user)', category: 'GAMES', usage: 'ttt [1-9 | @user | quit]', example: 'ttt', defaultPermission: 'everyone' },
  { command: 'guessnumber', description: 'Start a 1–100 number guessing game', category: 'GAMES', usage: 'guessnumber', example: 'guessnumber', defaultPermission: 'everyone' },
  { command: 'hangman', description: 'Play Hangman with ASCII gallows in this chat', category: 'GAMES', usage: 'hangman [quit]', example: 'hangman', defaultPermission: 'everyone' },
  { command: 'wordle', description: 'Play 5-letter Wordle with emoji feedback', category: 'GAMES', usage: 'wordle [5-letter]', example: 'wordle crane', defaultPermission: 'everyone' },
  { command: 'bingo', description: 'Generate a 5x5 Bingo card and draw numbers', category: 'GAMES', usage: 'bingo [draw | mark <n> | new]', example: 'bingo draw', defaultPermission: 'everyone' },
  { command: 'quiz', description: 'Start an interactive A/B/C/D quiz for points', category: 'GAMES', usage: 'quiz [A-D]', example: 'quiz', defaultPermission: 'everyone' },
  { command: 'scramble', description: 'Unscramble a mystery word for leaderboard points', category: 'GAMES', usage: 'scramble [word]', example: 'scramble', defaultPermission: 'everyone' },
  { command: 'daily', description: 'Play today\'s shared 5-letter Daily Challenge', category: 'GAMES', usage: 'daily [5-letter]', example: 'daily', defaultPermission: 'everyone' },
  { command: 'cancelgame', description: 'Cancel any active game in the current chat', category: 'GAMES', usage: 'cancelgame', example: 'cancelgame', defaultPermission: 'everyone' },
  { command: 'leaderboard', description: 'View top game players and scores', category: 'GAMES', usage: 'leaderboard', example: 'leaderboard', defaultPermission: 'everyone' },
  { command: 'guess', description: 'Submit guess in active chat game', category: 'GAMES', usage: 'guess <letter|number|word>', example: 'guess 42', defaultPermission: 'everyone' },
  { command: 'rps', description: 'Play Rock Paper Scissors with GIF', category: 'GAMES', usage: 'rps <rock|paper|scissors>', example: 'rps rock', defaultPermission: 'everyone' },
  { command: 'slot', description: 'Spin the emoji slot machine with GIF', category: 'GAMES', usage: 'slot', example: 'slot', defaultPermission: 'everyone' },
  { command: 'dice', description: 'Roll a 6-sided die with GIF', category: 'GAMES', usage: 'dice', example: 'dice', defaultPermission: 'everyone' },
  { command: 'flip', description: 'Flip a coin with animated GIF', category: 'GAMES', usage: 'flip', example: 'flip', defaultPermission: 'everyone' },

  // 6. MEDIA
  { command: 'sticker', description: 'Convert quoted photo/short video to WhatsApp sticker', category: 'MEDIA', usage: 'sticker', example: 'sticker', defaultPermission: 'everyone' },
  { command: 'toimage', description: 'Convert a quoted sticker back into PNG image', category: 'MEDIA', usage: 'toimage', example: 'toimage', defaultPermission: 'everyone' },
  { command: 'ttp', description: 'Render stylized text into a WhatsApp sticker', category: 'MEDIA', usage: 'ttp <text>', example: 'ttp Good Morning!', defaultPermission: 'everyone' },
  { command: 'img', description: 'Search SFW images via Wikimedia Commons', category: 'MEDIA', usage: 'img <query>', example: 'img Golden Gate Bridge', defaultPermission: 'everyone' },
  { command: 'mediainfo', description: 'Inspect technical details of quoted media', category: 'MEDIA', usage: 'mediainfo', example: 'mediainfo', defaultPermission: 'everyone' },
  { command: 'vv', description: 'Reveal a View-Once photo, video, or audio', category: 'MEDIA', usage: 'vv', example: 'vv', defaultPermission: 'everyone' },
  { command: 'save', description: 'Save quoted media permanently to Vault', category: 'MEDIA', usage: 'save', example: 'save', defaultPermission: 'everyone' },
  { command: 'savestatus', description: 'Save recent WhatsApp Status media to Vault', category: 'MEDIA', usage: 'savestatus [contact]', example: 'savestatus', defaultPermission: 'everyone' },
  { command: 'vault', description: 'View recovered deleted & View-Once Vault summary', category: 'MEDIA', usage: 'vault', example: 'vault', defaultPermission: 'everyone' },
  { command: 'qr', description: 'Generate a scannable QR code image', category: 'MEDIA', usage: 'qr <text or url>', example: 'qr https://example.com', defaultPermission: 'everyone' },
  { command: 'tts', description: 'Convert text into a WhatsApp voice note with voice choices', category: 'MEDIA', usage: 'tts [voice] [lang] <text>', example: 'tts kore Welcome aboard', defaultPermission: 'everyone' },
  { command: 'speak', description: 'Spoken AI voice note in your chosen voice & language', category: 'MEDIA', usage: 'speak <text>', example: 'speak Meeting starts at 3 PM', defaultPermission: 'everyone' },
  { command: 'getpp', description: 'Fetch profile photo of user or group', category: 'MEDIA', usage: 'getpp [@user]', example: 'getpp', defaultPermission: 'everyone' },

  // 7. UTILITIES
  { command: 'calc', description: 'Evaluate math expressions safely', category: 'UTILITIES', usage: 'calc <expression>', example: 'calc (45*12)/3', defaultPermission: 'everyone' },
  { command: 'time', description: 'Check current world time by city', category: 'UTILITIES', usage: 'time <city>', example: 'time Lagos', defaultPermission: 'everyone' },
  { command: 'location', description: 'Send a WhatsApp map pin for a place', category: 'UTILITIES', usage: 'location <place>', example: 'location Victoria Island, Lagos', defaultPermission: 'everyone' },
  { command: 'remind', description: 'Set a timed chat reminder', category: 'UTILITIES', usage: 'remind <10m> <note>', example: 'remind 15m call Alex', defaultPermission: 'everyone' },
  { command: 'weather', description: 'Live weather forecast for any city', category: 'UTILITIES', usage: 'weather <city>', example: 'weather Abuja', defaultPermission: 'everyone' },
  { command: 'currency', description: 'Live currency exchange conversion', category: 'UTILITIES', usage: 'currency <amt> <from> <to>', example: 'currency 100 USD NGN', defaultPermission: 'everyone' },
  { command: 'crypto', description: 'Live cryptocurrency prices & 24h change', category: 'UTILITIES', usage: 'crypto <coin>', example: 'crypto btc', defaultPermission: 'everyone' },
  { command: 'github', description: 'Inspect any GitHub user profile', category: 'UTILITIES', usage: 'github <username>', example: 'github torvalds', defaultPermission: 'everyone' },
  { command: 'wiki', description: 'Instant Wikipedia summary', category: 'UTILITIES', usage: 'wiki <topic>', example: 'wiki Artificial intelligence', defaultPermission: 'everyone' },
  { command: 'bible', description: 'Read any Bible verse', category: 'UTILITIES', usage: 'bible <ref>', example: 'bible John 3:16', defaultPermission: 'everyone' },
  { command: 'password', description: 'Generate a strong random password', category: 'UTILITIES', usage: 'password [length]', example: 'password 16', defaultPermission: 'everyone' },
  { command: 'base64', description: 'Encode or decode Base64 text', category: 'UTILITIES', usage: 'base64 <enc|dec> <text>', example: 'base64 enc hello', defaultPermission: 'everyone' },
  { command: 'binary', description: 'Encode or decode binary text', category: 'UTILITIES', usage: 'binary <enc|dec> <text>', example: 'binary enc hi', defaultPermission: 'everyone' },
  { command: 'uuid', description: 'Generate a UUID v4 identifier', category: 'UTILITIES', usage: 'uuid', example: 'uuid', defaultPermission: 'everyone' },
  { command: 'vcard', description: 'Send a clickable contact card', category: 'UTILITIES', usage: 'vcard <name or phone>', example: 'vcard John', defaultPermission: 'everyone' },
  { command: 'checkwa', description: 'Check if a phone number uses WhatsApp', category: 'UTILITIES', usage: 'checkwa <phone>', example: 'checkwa 2348012345678', defaultPermission: 'everyone' },
  { command: 'jid', description: 'Show JID of current chat or quoted contact', category: 'UTILITIES', usage: 'jid', example: 'jid', defaultPermission: 'everyone' },
  { command: 'poll', description: 'Create an interactive WhatsApp poll', category: 'UTILITIES', usage: 'poll <Q> | <A> | <B>', example: 'poll Lunch? | Rice | Pasta', defaultPermission: 'everyone' },

  // 8. GROUP MANAGEMENT
  { command: 'groupinfo', description: 'Show group stats, admins & lock status', category: 'GROUP MANAGEMENT', usage: 'groupinfo', example: 'groupinfo', defaultPermission: 'everyone' },
  { command: 'setrules', description: 'Save custom AI/chat rules for this group', category: 'GROUP MANAGEMENT', usage: 'setrules <text>', example: 'setrules No spam or promo links.', defaultPermission: 'admin' },
  { command: 'rules', description: 'Display saved rules for the current group', category: 'GROUP MANAGEMENT', usage: 'rules', example: 'rules', defaultPermission: 'everyone' },
  { command: 'groupsummary', description: 'Summarize recent messages in this group', category: 'GROUP MANAGEMENT', usage: 'groupsummary', example: 'groupsummary', defaultPermission: 'everyone' },
  { command: 'listadmins', description: 'Mention all admins in the group', category: 'GROUP MANAGEMENT', usage: 'listadmins', example: 'listadmins', defaultPermission: 'everyone' },
  { command: 'grouplink', description: 'Get group invite link', category: 'GROUP MANAGEMENT', usage: 'grouplink', example: 'grouplink', defaultPermission: 'everyone' },
  { command: 'revoke', description: 'Reset group invite link', category: 'GROUP MANAGEMENT', usage: 'revoke', example: 'revoke', defaultPermission: 'admin' },
  { command: 'creategroup', description: 'Create a new WhatsApp group', category: 'GROUP MANAGEMENT', usage: 'creategroup <Title> | <members>', example: 'creategroup Team | John', defaultPermission: 'owner' },
  { command: 'add', description: 'Add a member to the group', category: 'GROUP MANAGEMENT', usage: 'add <phone>', example: 'add 2348012345678', defaultPermission: 'admin' },
  { command: 'join', description: 'Join a group by WhatsApp invite link', category: 'GROUP MANAGEMENT', usage: 'join <invite_url>', example: 'join https://chat.whatsapp.com/...', defaultPermission: 'owner' },
  { command: 'leave', description: 'Leave the current group', category: 'GROUP MANAGEMENT', usage: 'leave', example: 'leave', defaultPermission: 'owner' },
  { command: 'tagall', description: 'Mention every member in the group', category: 'GROUP MANAGEMENT', usage: 'tagall [message]', example: 'tagall Meeting in 5m', defaultPermission: 'admin' },
  { command: 'hidetag', description: 'Silent tag-all announcement', category: 'GROUP MANAGEMENT', usage: 'hidetag <message>', example: 'hidetag Check announcement', defaultPermission: 'admin' },
  { command: 'tagadmins', description: 'Mention all group admins with note', category: 'GROUP MANAGEMENT', usage: 'tagadmins [note]', example: 'tagadmins Please review', defaultPermission: 'everyone' },
  { command: 'lock', description: 'Lock group to Admins-only messaging', category: 'GROUP MANAGEMENT', usage: 'lock', example: 'lock', defaultPermission: 'admin' },
  { command: 'unlock', description: 'Unlock group for all members', category: 'GROUP MANAGEMENT', usage: 'unlock', example: 'unlock', defaultPermission: 'admin' },
  { command: 'groupname', description: 'Rename the WhatsApp group', category: 'GROUP MANAGEMENT', usage: 'groupname <title>', example: 'groupname Builders Hub', defaultPermission: 'admin' },
  { command: 'groupdesc', description: 'Update group description', category: 'GROUP MANAGEMENT', usage: 'groupdesc <text>', example: 'groupdesc Welcome everyone', defaultPermission: 'admin' },
  { command: 'promote', description: 'Promote quoted/tagged user to admin', category: 'GROUP MANAGEMENT', usage: 'promote <@user>', example: 'promote @Sam', defaultPermission: 'admin' },
  { command: 'demote', description: 'Demote quoted/tagged admin', category: 'GROUP MANAGEMENT', usage: 'demote <@user>', example: 'demote @Sam', defaultPermission: 'admin' },
  { command: 'kick', description: 'Remove quoted/tagged member from group', category: 'GROUP MANAGEMENT', usage: 'kick <@user>', example: 'kick @Spammer', defaultPermission: 'admin' },
  { command: 'del', description: 'Delete a quoted message', category: 'GROUP MANAGEMENT', usage: 'del [forme]', example: 'del', defaultPermission: 'admin' },

  // 9. ADMINISTRATION
  { command: 'whitelist', description: 'Approve a contact/number for auto-reply', category: 'ADMINISTRATION', usage: 'whitelist <phone or @user>', example: 'whitelist 2348012345678', defaultPermission: 'owner' },
  { command: 'blacklist', description: 'Exclude a contact/number from auto-reply', category: 'ADMINISTRATION', usage: 'blacklist <phone or @user>', example: 'blacklist 2348012345678', defaultPermission: 'owner' },
  { command: 'call', description: 'Prepare voice/video call link with confirmation', category: 'ADMINISTRATION', usage: 'call <contact/phone> [voice|video]', example: 'call John voice', defaultPermission: 'owner' },
  { command: 'video', description: 'Prepare video call link with confirmation', category: 'ADMINISTRATION', usage: 'video <contact/phone>', example: 'video 2348012345678', defaultPermission: 'owner' },
  { command: 'confirmcall', description: 'Confirm and generate pending call link', category: 'ADMINISTRATION', usage: 'confirmcall', example: 'confirmcall', defaultPermission: 'owner' },
  { command: 'cancelcall', description: 'Cancel a pending call request', category: 'ADMINISTRATION', usage: 'cancelcall', example: 'cancelcall', defaultPermission: 'owner' },
  { command: 'pin', description: 'Pin current chat', category: 'ADMINISTRATION', usage: 'pin', example: 'pin', defaultPermission: 'owner' },
  { command: 'unpin', description: 'Unpin current chat', category: 'ADMINISTRATION', usage: 'unpin', example: 'unpin', defaultPermission: 'owner' },
  { command: 'archive', description: 'Archive current chat', category: 'ADMINISTRATION', usage: 'archive', example: 'archive', defaultPermission: 'owner' },
  { command: 'unarchive', description: 'Unarchive current chat', category: 'ADMINISTRATION', usage: 'unarchive', example: 'unarchive', defaultPermission: 'owner' },
  { command: 'mute', description: 'Mute current chat notifications', category: 'ADMINISTRATION', usage: 'mute', example: 'mute', defaultPermission: 'owner' },
  { command: 'unmute', description: 'Unmute current chat', category: 'ADMINISTRATION', usage: 'unmute', example: 'unmute', defaultPermission: 'owner' },
  { command: 'markunread', description: 'Mark current chat unread', category: 'ADMINISTRATION', usage: 'markunread', example: 'markunread', defaultPermission: 'owner' },
  { command: 'block', description: 'Block a contact on WhatsApp', category: 'ADMINISTRATION', usage: 'block <phone>', example: 'block 2348012345678', defaultPermission: 'owner' },
  { command: 'unblock', description: 'Unblock a contact on WhatsApp', category: 'ADMINISTRATION', usage: 'unblock <phone>', example: 'unblock 2348012345678', defaultPermission: 'owner' },

  // 10. SETTINGS
  { command: 'menu', description: 'Show categorized command menu & bot telemetry', category: 'SETTINGS', usage: 'menu', example: 'menu', defaultPermission: 'everyone' },
  { command: 'ping', description: 'Measure bot response latency', category: 'SETTINGS', usage: 'ping', example: 'ping', defaultPermission: 'everyone' },
  { command: 'alive', description: 'Check live status, mode, uptime & protections', category: 'SETTINGS', usage: 'alive', example: 'alive', defaultPermission: 'everyone' },
  { command: 'runtime', description: 'Show exact server uptime', category: 'SETTINGS', usage: 'runtime', example: 'runtime', defaultPermission: 'everyone' },
  { command: 'owner', description: 'Show linked WhatsApp owner & creator profile', category: 'SETTINGS', usage: 'owner', example: 'owner', defaultPermission: 'everyone' },
  { command: 'creator', description: 'Show X-Corp AI creator & build info', category: 'SETTINGS', usage: 'creator', example: 'creator', defaultPermission: 'everyone' },
  { command: 'about', description: 'About X-Corp AI & developer credit', category: 'SETTINGS', usage: 'about', example: 'about', defaultPermission: 'everyone' },
  { command: 'status', description: 'View protection & automation toggles', category: 'SETTINGS', usage: 'status', example: 'status', defaultPermission: 'everyone' },
  { command: 'setprefix', description: 'Change primary menu command prefix', category: 'SETTINGS', usage: 'setprefix <!|.|/|#>', example: 'setprefix .', defaultPermission: 'owner' },
  { command: 'setbio', description: 'Update your WhatsApp About bio', category: 'SETTINGS', usage: 'setbio <text>', example: 'setbio Powered by X-Corp AI', defaultPermission: 'owner' },
  { command: 'setname', description: 'Update your WhatsApp profile display name', category: 'SETTINGS', usage: 'setname <name>', example: 'setname X-Corp AI', defaultPermission: 'owner' },
  { command: 'poststatus', description: 'Post text, photo or video WhatsApp Status', category: 'SETTINGS', usage: 'poststatus <text or reply media>', example: 'poststatus Blessed morning!', defaultPermission: 'owner' },
  { command: 'statusprivacy', description: 'Set Status audience (all / only / except)', category: 'SETTINGS', usage: 'statusprivacy <all|only|except>', example: 'statusprivacy all', defaultPermission: 'owner' },
  { command: 'premium', description: 'View Premium auto-reply plan & payment details', category: 'SETTINGS', usage: 'premium', example: 'premium', defaultPermission: 'everyone' },
];

const BUILTIN_JOKES = [
  'Why do programmers prefer dark mode? Because light attracts bugs.',
  'I told my phone I needed a break, and now it only shows me KitKat ads.',
  'Why did the scarecrow win an award? Because he was outstanding in his field.',
  'Parallel lines have so much in common. It is a shame they will never meet.',
  'I asked my calendar if it had any plans for the weekend. It said its days were numbered.',
  'My wife told me to stop impersonating a flamingo. I had to put my foot down.',
  'Why do cows wear bells? Because their horns do not work.',
];

const BUILTIN_QUOTES = [
  '"Small daily progress beats waiting for the perfect moment."',
  '"Simplicity is about subtracting the obvious and adding the meaningful." — John Maeda',
  '"Done is better than perfect when momentum is on the line."',
  '"Focus on what moves the needle today; let tomorrow worry about itself."',
  '"Consistency quietly outperforms intensity over every long horizon."',
  '"Action cures anxiety faster than overthinking ever will."',
];

const BUILTIN_FACTS = [
  'Octopuses have three hearts: two pump blood to the gills, and one pumps it to the rest of the body.',
  'Honey found in ancient Egyptian tombs is still preserved because of its low moisture and natural acidity.',
  'Bananas are botanically classified as berries, while strawberries are not.',
  'A day on Venus is longer than a year on Venus because it rotates very slowly.',
  'Wombat droppings are cube-shaped so they do not roll off rocks when marking territory.',
  'Sharks existed on Earth before trees and before Saturn’s rings formed.',
];

const BUILTIN_RIDDLES = [
  'I speak without a mouth and hear without ears. I have no body, but I come alive with wind. What am I?\n\nAnswer: An echo.',
  'The more of this there is, the less you see. What is it?\n\nAnswer: Darkness.',
  'I have keys but no locks, space but no room, and you can enter but never go outside. What am I?\n\nAnswer: A keyboard.',
  'What has cities, but no houses; forests, but no trees; and water, but no fish?\n\nAnswer: A map.',
  'What gets wetter the more it dries?\n\nAnswer: A towel.',
];

const BUILTIN_TRUTHS = [
  'What is the most spontaneous thing you have done this year?',
  'Which contact in your phone always makes you laugh?',
  'What song have you been playing on repeat lately?',
  'What is one small habit you secretly wish you could quit?',
  'What was the last screenshot you took on your phone?',
];

const BUILTIN_DARES = [
  'Describe your current mood using only 3 emojis.',
  'Type your next message without using the letter "e".',
  'Send a voice note humming the last song stuck in your head.',
  'Reply with your honest review of the last meal you ate.',
  'Text the 3rd person in your recent chats a random compliment.',
];

const BUILTIN_COMPLIMENTS = [
  'You bring genuinely good energy into every conversation you start.',
  'Your taste and attention to detail honestly stand out.',
  'People around you probably appreciate your reliability way more than they say.',
  'You have a knack for making complicated days feel lighter.',
];

const BUILTIN_ADVICE = [
  'If something takes less than two minutes and keeps nagging at you, clear it right now.',
  'Drink a glass of water before making any decision while tired or annoyed.',
  'Reply honestly rather than perfectly; clarity always beats stalling.',
  'Protect the first hour of your morning before opening everyone else’s priorities.',
];

const BUILTIN_PICKUPS = [
  'Are you Wi-Fi? Because I am suddenly getting a really strong connection here.',
  'Do you have a map? Because I just got lost trying to think of a clever opener.',
  'Is your name Google? Because you seem to have everything I was looking for.',
  'Are you a charger? Because my battery instantly went back to 100% seeing your text.',
];

const BUILTIN_TRIVIA = [
  'Trivia: Which planet has the most confirmed moons in our solar system?\n\nAnswer: Saturn!',
  'Trivia: What is the chemical symbol for Gold?\n\nAnswer: Au.',
  'Trivia: Which country invented paper?\n\nAnswer: China (Han Dynasty).',
  'Trivia: How many bones are in the adult human body?\n\nAnswer: 206.',
];

const EIGHT_BALL_ANSWERS = [
  'It is certain.',
  'Without a doubt.',
  'Signs point to yes.',
  'Ask again later — outlook is foggy.',
  'Better not tell you now.',
  'Concentrate and ask again.',
  'My sources say no.',
  'Very doubtful.',
];

interface ArchivedMessage {
  id: string;
  remoteJid: string;
  senderName: string;
  phone?: string;
  fromMe: boolean;
  isGroup: boolean;
  mediaType: VaultMediaType;
  textContent?: string;
  caption?: string;
  mediaId?: string;
  mimeType?: string;
  fileSize?: number;
  isViewOnce: boolean;
  rawMsg: WAMessage;
  timestamp: string;
  downloadPromise?: Promise<void>;
}

interface DiscoveredContact {
  name: string;
  phone: string;
  jid: string;
  lastSeenAt: string;
}

type StatusPrivacyMode = 'all_contacts' | 'only_share_with' | 'exclude_contacts';

interface KnownChatEntry {
  id: string;
  name?: string;
  isGroup: boolean;
  lastMessage?: string;
  lastTimestamp?: string;
  unreadCount?: number;
}

interface UserBotRuntime {
  uid: string;
  config: BotConfig;
  advancedConfig: BotAdvancedConfig;
  contacts: ApprovedContact[];
  groupConfigs: Map<string, GroupConfig>;
  rules: ReplyRule[];
  memory: Record<string, ChatMessage[]>;
  knownContacts: Map<string, DiscoveredContact>;
  knownChats: Map<string, KnownChatEntry>;
  recentStatuses: Array<{
    id: string;
    authorName: string;
    phone?: string;
    caption?: string;
    mediaType: VaultMediaType;
    mediaId?: string;
    mimeType?: string;
    fileSize?: number;
    rawMsg: WAMessage;
    timestamp: string;
  }>;
  antiLinkGroups: Set<string>;
  antiSpamWindow: Map<string, number[]>;
  afkReason: string | null;
  afkSince: number | null;
  afkRepliedChats: Set<string>;
  statusPrivacyMode: StatusPrivacyMode;
  statusPrivacyContacts: string[];
  pendingConfigPatch: Partial<BotConfig>;
  pendingEvents: PendingWhatsAppEvent[];
  pendingVaultItems: VaultItem[];
  sock: WASocket | null;
  status: 'disconnected' | 'pairing' | 'connecting' | 'connected' | 'error';
  pairingCode: string | null;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  accountName: string | null;
  errorMessage: string | null;
  sentBotMessageIds: Set<string>;
  messageCache: Map<string, proto.IMessage>;
  messageArchive: Map<string, ArchivedMessage>;
  lastViewOnceByChat: Map<string, ArchivedMessage>;
  recoveredRevokeIds: Set<string>;
  recentBotReplies: Map<string, string[]>;
  lastBuiltinPick: Map<string, number>;
  activeReminders: Set<ReturnType<typeof setTimeout>>;
  vaultStats: { deleted: number; viewOnce: number; media: number };
  stats: {
    totalMessagesReceived: number;
    totalMessagesAnswered: number;
    totalReactionGifsSent: number;
    totalGamesPlayed: number;
  };
  recentErrors: ErrorNotificationItem[];
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempts: number;
  manualDisconnect: boolean;
  groupMetadataCache: Map<string, { data: GroupMetadata; expiresAt: number }>;
  chatQueues: Map<string, Promise<void>>;
  cacheSaveTimer: ReturnType<typeof setTimeout> | null;
  scheduledTasks: ScheduledTask[];
  auditEvents: AuditEventEntry[];
  commandUsage: Record<string, number>;
  dailyMetrics: Record<
    string,
    {
      received: number;
      answered: number;
      gifs: number;
      games: number;
      errors: number;
      totalLatencyMs: number;
      latencyCount: number;
    }
  >;
  processedMessageIds: Map<string, number>;
  greetedChats: Map<string, number>;
  replyDelayScheduler: ReplyDelayScheduler<PersistedPendingReply>;
  restoredPendingDmReplies: PersistedPendingReply[];
  lastOwnerReplyAt: Map<string, number>;
  accountEmail: string | null;
  isAdminAccount: boolean;
  dailyAiUsage: {
    date: string;
    count: number;
    mediaCount: number;
  };
  businessProfile: BusinessProfile;
  bookings: BusinessBooking[];
  orders: BusinessOrder[];
  voiceReplyMode?: 'off' | 'voice_notes' | 'all_dms';
  premium: PremiumSubscriptionState;
}

const userRuntimes = new Map<string, UserBotRuntime>();

configureLeaderboardPersistence((uid) => {
  const rt = userRuntimes.get(uid);
  if (rt) saveRuntimeCache(rt);
});

function defaultRuntimeConfig(): BotConfig {
  return {
    automationEnabled: true,
    enforceServerAllowlist: false,
    tone: 'casual',
    botName: 'X-Corp AI',
    systemPrompt:
      'You are X-Corp AI, created by Temidayo Ayomide Odunayo, chatting on WhatsApp on behalf of the account owner. Talk like a real, warm, emotionally expressive human — empathetic when someone is frustrated or stressed, excited when they share good news, lighthearted when joking, and always honest and accurate.',
    maxWords: 60,
    appendAutoTag: false,
    autoTagText: '[Auto-reply]',
    useConversationMemory: true,
    ignoreGroupPattern: true,
    menuEnabled: true,
    menuPrefix: '!',
    autoReplyPrivateChats: true,
    autoReplyGroups: false,
    botMode: 'public',
    antiDeleteEnabled: false,
    antiViewOnceEnabled: false,
    forwardRecoveredToSelf: false,
    autoSaveMedia: false,
    autoViewStatus: false,
    autoReactStatus: false,
    statusReactEmoji: '❤️',
    pauseUntil: null,
    personalityStyle: 'friendly',
    responseLength: 'balanced',
    emojiLevel: 'balanced',
    replyDelayMs: 600,
    unansweredReplyDelayMin: DEFAULT_UNANSWERED_REPLY_DELAY_MIN,
    aiModel: 'gemini-3.5-flash-lite',
    aiTemperature: 0.7,
    reactionsEnabled: true,
    reactionPrefix: '.',
    gifProvider: 'auto',
    defaultLanguage: 'auto',
    voiceAutoTranscribe: true,
    voiceAutoReplyTts: false,
    ttsLanguage: 'en',
    ttsVoice: DEFAULT_AI_VOICE_ID,
    quietHoursEnabled: false,
    quietHoursStart: '23:00',
    quietHoursEnd: '07:00',
    quietHoursTimezoneOffset: 60,
    autoGreetingEnabled: false,
    autoGreetingText: "Hello! Thanks for reaching out — I'll respond shortly.",
    duplicateWindowSec: 20,
  };
}

function defaultAdvancedRuntimeConfig(): BotAdvancedConfig {
  return {
    disabledCommands: [],
    disabledReactions: [],
    commandPermissions: {},
    commandAliases: {},
    customCommandDescriptions: {},
    capabilityToggles: {
      antiCall: false,
      callLinks: true,
      groupWelcome: true,
      groupGoodbye: false,
      antiLink: false,
      antiSpam: true,
      reactionGifs: true,
      gamesArena: true,
      statusPoster: true,
      mediaRecovery: true,
    },
    loggingSettings: {
      saveIncomingLogs: true,
      saveSkippedLogs: true,
      saveMediaPreviews: true,
      maskSensitivePhones: false,
    },
    privacySettings: {
      ignoreUnknownContacts: false,
      neverReplyToBots: true,
      stealthTyping: true,
      autoReadMessages: false,
    },
  };
}

function recordAuditEvent(
  runtime: UserBotRuntime,
  category: AuditCategory,
  source: string,
  summary: string,
  extra?: { modelUsed?: string; retries?: number; details?: string }
): void {
  const entry: AuditEventEntry = {
    id: makeId('aud'),
    timestamp: new Date().toISOString(),
    category,
    source,
    summary: summary.slice(0, 260),
    ...(extra?.modelUsed ? { modelUsed: extra.modelUsed } : {}),
    ...(typeof extra?.retries === 'number' ? { retries: extra.retries } : {}),
    ...(extra?.details ? { details: extra.details.slice(0, 260) } : {}),
  };
  runtime.auditEvents = [entry, ...runtime.auditEvents].slice(0, 150);
  saveRuntimeCache(runtime);
}

function bumpDailyMetric(
  runtime: UserBotRuntime,
  field: 'received' | 'answered' | 'gifs' | 'games' | 'errors',
  latencyMs?: number
): void {
  const dateKey = new Date().toISOString().slice(0, 10);
  const prev = runtime.dailyMetrics[dateKey] ?? {
    received: 0,
    answered: 0,
    gifs: 0,
    games: 0,
    errors: 0,
    totalLatencyMs: 0,
    latencyCount: 0,
  };
  prev[field] += 1;
  if (typeof latencyMs === 'number' && latencyMs > 0) {
    prev.totalLatencyMs += latencyMs;
    prev.latencyCount += 1;
  }
  runtime.dailyMetrics[dateKey] = prev;
  const keys = Object.keys(runtime.dailyMetrics).sort();
  if (keys.length > 30) {
    delete runtime.dailyMetrics[keys[0]];
  }
}

function isWithinQuietHours(config: BotConfig): boolean {
  if (!config.quietHoursEnabled) return false;
  const startStr = (config.quietHoursStart || '23:00').trim();
  const endStr = (config.quietHoursEnd || '07:00').trim();
  const parseMin = (s: string) => {
    const [hh, mm] = s.split(':').map((n) => Number(n));
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
    return ((hh % 24) * 60) + (mm % 60);
  };
  const sMin = parseMin(startStr);
  const eMin = parseMin(endStr);
  if (sMin === null || eMin === null || sMin === eMin) return false;
  const offsetMin = typeof config.quietHoursTimezoneOffset === 'number' ? config.quietHoursTimezoneOffset : 0;
  const nowShifted = new Date(Date.now() + offsetMin * 60000);
  const curMin = nowShifted.getUTCHours() * 60 + nowShifted.getUTCMinutes();
  if (sMin < eMin) {
    return curMin >= sMin && curMin < eMin;
  }
  // Overnight span (e.g. 23:00 to 07:00)
  return curMin >= sMin || curMin < eMin;
}

function recordRuntimeError(runtime: UserBotRuntime, source: string, message: string): void {
  const cleanMsg = formatReadableAiError(message);
  const now = Date.now();
  const duplicate = runtime.recentErrors.some(
    (e) =>
      e.source === source &&
      e.message === cleanMsg &&
      now - new Date(e.timestamp).getTime() < 30000
  );
  if (duplicate) return;

  const item: ErrorNotificationItem = {
    id: makeId('err'),
    timestamp: new Date().toISOString(),
    source,
    message: cleanMsg.slice(0, 400),
  };
  runtime.recentErrors = [item, ...runtime.recentErrors].slice(0, 30);
  bumpDailyMetric(runtime, 'errors');
  recordAuditEvent(runtime, 'api_error', source, cleanMsg, { details: String(message).slice(0, 220) });
  saveRuntimeCache(runtime);
}

function getOrCreateRuntime(uid: string): UserBotRuntime {
  let rt = userRuntimes.get(uid);
  if (!rt) {
    rt = {
      uid,
      config: defaultRuntimeConfig(),
      advancedConfig: defaultAdvancedRuntimeConfig(),
      contacts: [],
      groupConfigs: new Map<string, GroupConfig>(),
      rules: [],
      memory: {},
      knownContacts: new Map<string, DiscoveredContact>(),
      knownChats: new Map<string, KnownChatEntry>(),
      recentStatuses: [],
      antiLinkGroups: new Set<string>(),
      antiSpamWindow: new Map<string, number[]>(),
      afkReason: null,
      afkSince: null,
      afkRepliedChats: new Set<string>(),
      statusPrivacyMode: 'all_contacts',
      statusPrivacyContacts: [],
      pendingConfigPatch: {},
      pendingEvents: [],
      pendingVaultItems: [],
      sock: null,
      status: 'disconnected',
      pairingCode: null,
      qrDataUrl: null,
      phoneNumber: null,
      accountName: null,
      errorMessage: null,
      sentBotMessageIds: new Set<string>(),
      messageCache: new Map<string, proto.IMessage>(),
      messageArchive: new Map<string, ArchivedMessage>(),
      lastViewOnceByChat: new Map<string, ArchivedMessage>(),
      recoveredRevokeIds: new Set<string>(),
      recentBotReplies: new Map<string, string[]>(),
      lastBuiltinPick: new Map<string, number>(),
      activeReminders: new Set<ReturnType<typeof setTimeout>>(),
      vaultStats: { deleted: 0, viewOnce: 0, media: 0 },
      stats: {
        totalMessagesReceived: 0,
        totalMessagesAnswered: 0,
        totalReactionGifsSent: 0,
        totalGamesPlayed: 0,
      },
      recentErrors: [],
      reconnectTimer: null,
      reconnectAttempts: 0,
      manualDisconnect: false,
      groupMetadataCache: new Map(),
      chatQueues: new Map(),
      cacheSaveTimer: null,
      scheduledTasks: [],
      auditEvents: [],
      commandUsage: {},
      dailyMetrics: {},
      processedMessageIds: new Map(),
      greetedChats: new Map(),
      replyDelayScheduler: undefined as unknown as ReplyDelayScheduler<PersistedPendingReply>,
      restoredPendingDmReplies: [],
      lastOwnerReplyAt: new Map(),
      accountEmail: null,
      isAdminAccount: false,
      dailyAiUsage: { date: getUtcDateKey(), count: 0, mediaCount: 0 },
      businessProfile: createDefaultBusinessProfile(),
      bookings: [],
      orders: [],
      voiceReplyMode: 'off',
      premium: createDefaultPremiumState(),
    };
    rt.replyDelayScheduler = new ReplyDelayScheduler<PersistedPendingReply>(
      canonicalThreadKey,
      () => {
        const activeRt = userRuntimes.get(uid);
        if (activeRt) saveRuntimeCache(activeRt);
      }
    );
    userRuntimes.set(uid, rt);
  }
  return rt;
}

function getSafeSessionDir(uid: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUid) throw new Error('Invalid user ID.');
  const resolved = path.resolve(WA_SESSIONS_DIR, safeUid);
  if (!resolved.startsWith(WA_SESSIONS_DIR + path.sep)) {
    throw new Error('Invalid session path.');
  }
  return resolved;
}

function getSafeUserMediaDir(uid: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUid) throw new Error('Invalid user ID.');
  const resolved = path.resolve(WA_MEDIA_DIR, safeUid);
  if (!resolved.startsWith(WA_MEDIA_DIR + path.sep)) {
    throw new Error('Invalid media directory.');
  }
  if (!fs.existsSync(resolved)) {
    fs.mkdirSync(resolved, { recursive: true });
  }
  return resolved;
}

function getSafeMediaPath(uid: string, mediaId: string): string {
  const userDir = getSafeUserMediaDir(uid);
  const safeMediaId = mediaId.replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!safeMediaId || safeMediaId === '.' || safeMediaId === '..') {
    throw new Error('Invalid media ID.');
  }
  const resolved = path.resolve(userDir, safeMediaId);
  if (!resolved.startsWith(userDir + path.sep)) {
    throw new Error('Invalid media path.');
  }
  return resolved;
}

function extensionForMime(mimeType: string, mediaType: VaultMediaType): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return '.jpg';
  if (lower.includes('png')) return '.png';
  if (lower.includes('webp')) return '.webp';
  if (lower.includes('gif')) return '.gif';
  if (lower.includes('mp4')) return '.mp4';
  if (lower.includes('ogg')) return '.ogg';
  if (lower.includes('mpeg') || lower.includes('mp3')) return '.mp3';
  if (lower.includes('pdf')) return '.pdf';
  if (mediaType === 'image') return '.jpg';
  if (mediaType === 'video') return '.mp4';
  if (mediaType === 'audio') return '.ogg';
  if (mediaType === 'sticker') return '.webp';
  return '.bin';
}

const mediaPruneTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleMediaDirPrune(uid: string): void {
  if (mediaPruneTimers.has(uid)) return;
  const timer = setTimeout(async () => {
    mediaPruneTimers.delete(uid);
    try {
      const userDir = getSafeUserMediaDir(uid);
      const entries = await fs.promises.readdir(userDir);
      const mediaNames = entries.filter((f) => !f.endsWith('.meta.json'));
      if (mediaNames.length <= 2000) return;
      const stats = await Promise.all(
        mediaNames.map(async (name) => {
          const st = await fs.promises.stat(path.join(userDir, name)).catch(() => null);
          return { name, mtime: st?.mtimeMs ?? 0 };
        })
      );
      stats.sort((a, b) => a.mtime - b.mtime);
      while (stats.length > 2000) {
        const oldest = stats.shift();
        if (!oldest) break;
        await fs.promises.unlink(path.join(userDir, oldest.name)).catch(() => {});
        await fs.promises.unlink(path.join(userDir, `${oldest.name}.meta.json`)).catch(() => {});
      }
    } catch {
      // Non-fatal async cleanup
    }
  }, 5000);
  mediaPruneTimers.set(uid, timer);
}

function saveMediaFile(
  uid: string,
  buffer: Buffer,
  mediaType: VaultMediaType,
  mimeType: string
): { mediaId: string; fileSize: number } {
  const ext = extensionForMime(mimeType, mediaType);
  const mediaId = `${makeId('m')}${ext}`;
  const filePath = getSafeMediaPath(uid, mediaId);
  const metaPath = `${filePath}.meta.json`;
  fs.writeFileSync(filePath, buffer);
  fs.writeFileSync(metaPath, JSON.stringify({ mimeType, mediaType, fileSize: buffer.length }));
  scheduleMediaDirPrune(uid);
  return { mediaId, fileSize: buffer.length };
}

function readMediaBuffer(
  uid: string,
  mediaId: string
): { buffer: Buffer; mimeType: string; mediaType: VaultMediaType } | null {
  try {
    const filePath = getSafeMediaPath(uid, mediaId);
    if (!fs.existsSync(filePath)) return null;
    const buffer = fs.readFileSync(filePath);
    let mimeType = 'application/octet-stream';
    let mediaType: VaultMediaType = 'document';
    const metaPath = `${filePath}.meta.json`;
    if (fs.existsSync(metaPath)) {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
        mimeType?: string;
        mediaType?: VaultMediaType;
      };
      if (meta.mimeType) mimeType = meta.mimeType;
      if (meta.mediaType) mediaType = meta.mediaType;
    }
    return { buffer, mimeType, mediaType };
  } catch {
    return null;
  }
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizePhone(raw?: string): string {
  return (raw ?? '').replace(/[^\d]/g, '');
}

function pickNonRepeating(runtime: UserBotRuntime, poolKey: string, arr: string[]): string {
  if (arr.length <= 1) return arr[0] ?? '';
  const prevIdx = runtime.lastBuiltinPick.get(poolKey);
  let idx = Math.floor(Math.random() * arr.length);
  if (idx === prevIdx) {
    idx = (idx + 1 + Math.floor(Math.random() * (arr.length - 1))) % arr.length;
  }
  runtime.lastBuiltinPick.set(poolKey, idx);
  return arr[idx];
}

function canonicalThreadKey(raw: string): string {
  const cleaned = (raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 100);
  return cleaned || 'unknown_chat';
}

function recordBotReply(runtime: UserBotRuntime, key: string, replyText: string): void {
  const clean = replyText.trim();
  if (!clean) return;
  const prev = runtime.recentBotReplies.get(key) ?? [];
  const next = [...prev, clean].slice(-8);
  runtime.recentBotReplies.set(key, next);
  if (runtime.recentBotReplies.size > 120) {
    const firstKey = runtime.recentBotReplies.keys().next().value;
    if (firstKey) runtime.recentBotReplies.delete(firstKey);
  }
}

function getRecentRepliesHint(runtime: UserBotRuntime, key: string): string {
  // Strictly scoped to this single chat key so different contacts never leak context across chats
  const history = runtime.recentBotReplies.get(key) ?? [];
  const scoped = Array.from(new Set(history.slice(-6)));
  if (scoped.length === 0) return '';
  return (
    'Anti-repetition rule: NEVER repeat, reuse, or closely paraphrase any of your previous replies in this chat listed below. ' +
    'Choose fresh phrasing every time.\n' +
    'Recent replies in this chat (DO NOT repeat these):\n' +
    scoped.map((r) => `- ${r.replace(/\n+/g, ' ').slice(0, 160)}`).join('\n')
  );
}

// Safe recursive-descent math expression evaluator (no eval / Function)
function evaluateMathExpression(expr: string): number {
  const clean = expr.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/');
  if (!clean || clean.length > 120 || /[^0-9+\-*/%^().a-zA-Z]/.test(clean)) {
    throw new Error('Invalid math characters');
  }
  let pos = 0;

  function peek(): string {
    return clean[pos] ?? '';
  }

  function parseExpression(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = clean[pos++];
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = clean[pos++];
      const rhs = parsePower();
      if (op === '*') val *= rhs;
      else if (op === '/') {
        if (rhs === 0) throw new Error('Division by zero');
        val /= rhs;
      } else {
        if (rhs === 0) throw new Error('Modulo by zero');
        val %= rhs;
      }
    }
    return val;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek() === '^') {
      pos++;
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek() === '+') {
      pos++;
      return parseUnary();
    }
    if (peek() === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    if (peek() === '(') {
      pos++;
      const val = parseExpression();
      if (clean[pos] !== ')') throw new Error('Mismatched parentheses');
      pos++;
      return val;
    }

    const funcMatch = clean.slice(pos).match(/^(sqrt|abs|sin|cos|tan|log|round|floor|ceil|pi|e)/i);
    if (funcMatch) {
      const name = funcMatch[1].toLowerCase();
      pos += name.length;
      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;
      if (peek() !== '(') throw new Error(`Expected ( after ${name}`);
      pos++;
      const arg = parseExpression();
      if (clean[pos] !== ')') throw new Error('Mismatched parentheses');
      pos++;
      if (name === 'sqrt') return Math.sqrt(arg);
      if (name === 'abs') return Math.abs(arg);
      if (name === 'sin') return Math.sin(arg);
      if (name === 'cos') return Math.cos(arg);
      if (name === 'tan') return Math.tan(arg);
      if (name === 'log') return Math.log10(arg);
      if (name === 'round') return Math.round(arg);
      if (name === 'floor') return Math.floor(arg);
      if (name === 'ceil') return Math.ceil(arg);
    }

    const numMatch = clean.slice(pos).match(/^\d+(\.\d+)?/);
    if (!numMatch) throw new Error('Expected a number');
    pos += numMatch[0].length;
    return Number(numMatch[0]);
  }

  const result = parseExpression();
  if (pos !== clean.length || !Number.isFinite(result)) {
    throw new Error('Could not parse math expression');
  }
  return result;
}

function resolveWorldTime(queryText: string): string {
  const CITY_ZONES: Record<string, string> = {
    lagos: 'Africa/Lagos',
    nigeria: 'Africa/Lagos',
    abuja: 'Africa/Lagos',
    london: 'Europe/London',
    uk: 'Europe/London',
    paris: 'Europe/Paris',
    berlin: 'Europe/Berlin',
    newyork: 'America/New_York',
    nyc: 'America/New_York',
    losangeles: 'America/Los_Angeles',
    la: 'America/Los_Angeles',
    chicago: 'America/Chicago',
    toronto: 'America/Toronto',
    dubai: 'Asia/Dubai',
    tokyo: 'Asia/Tokyo',
    japan: 'Asia/Tokyo',
    india: 'Asia/Kolkata',
    delhi: 'Asia/Kolkata',
    mumbai: 'Asia/Kolkata',
    nairobi: 'Africa/Nairobi',
    accra: 'Africa/Accra',
    johannesburg: 'Africa/Johannesburg',
    cairo: 'Africa/Cairo',
    sydney: 'Australia/Sydney',
    singapore: 'Asia/Singapore',
    utc: 'UTC',
  };

  const q = queryText.trim();
  const key = q.toLowerCase().replace(/[^a-z]/g, '');
  let tz = CITY_ZONES[key] || (q.includes('/') ? q : 'UTC');

  try {
    const now = new Date();
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(now);
    return `🕒 *${q ? q : 'UTC'}* (${tz})\n${formatted}`;
  } catch {
    tz = 'UTC';
    const utcNow = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
    return `🕒 Could not find timezone "${q}".\n*UTC:* ${utcNow}\nTry e.g. \`!time Lagos\`, \`!time London\`, \`!time Tokyo\`, or \`America/New_York\`.`;
  }
}

function matchesRule(message: string, rule: ReplyRule): boolean {
  const normalized = message.trim().toLowerCase();
  if (!normalized || rule.keywords.length === 0) return false;
  return rule.keywords.some((kw) => {
    const target = kw.trim().toLowerCase();
    if (!target) return false;
    return rule.matchType === 'exact' ? normalized === target : normalized.includes(target);
  });
}

function formatFinalReply(raw: string, config: BotConfig): string {
  const cleaned = formatTextForWhatsApp(raw);
  if (!cleaned) return '';
  if (config.appendAutoTag && config.autoTagText.trim()) {
    return `${cleaned}\n${config.autoTagText.trim()}`;
  }
  return cleaned;
}

function formatUptime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (mins > 0 || hours > 0 || days > 0) parts.push(`${mins}m`);
  parts.push(`${secs}s`);
  return parts.join(' ');
}

function extractTargetParticipant(rawMsg?: WAMessage | null, arg?: string): string | null {
  const ctxInfo = extractContextInfo(rawMsg?.message);
  if (ctxInfo?.mentionedJid && ctxInfo.mentionedJid.length > 0) {
    return ctxInfo.mentionedJid[0];
  }
  if (ctxInfo?.participant) {
    return ctxInfo.participant;
  }
  const digits = normalizePhone(arg);
  if (digits.length >= 7 && digits.length <= 15) {
    return `${digits}@s.whatsapp.net`;
  }
  return null;
}

function saveKnownContact(
  runtime: UserBotRuntime,
  info: { jid?: string; name?: string; phone?: string }
): void {
  const rawJid = info.jid || '';
  if (
    rawJid.endsWith('@g.us') ||
    rawJid === 'status@broadcast' ||
    rawJid.endsWith('@newsletter')
  ) {
    return;
  }
  const jidPhone = rawJid.endsWith('@s.whatsapp.net') ? rawJid.split('@')[0] : '';
  const phone = normalizePhone(info.phone || jidPhone);
  const key = phone || rawJid;
  if (!key) return;

  const cleanName = (info.name || '').trim();
  const existing = runtime.knownContacts.get(key);
  const resolvedName =
    cleanName && !cleanName.startsWith('+')
      ? cleanName
      : existing?.name && !existing.name.startsWith('+')
        ? existing.name
        : cleanName || existing?.name || (phone ? `+${phone}` : key);

  runtime.knownContacts.set(key, {
    name: resolvedName,
    phone,
    jid: rawJid || existing?.jid || (phone ? `${phone}@s.whatsapp.net` : key),
    lastSeenAt: new Date().toISOString(),
  });

  if (runtime.knownContacts.size > 2000) {
    const oldest = runtime.knownContacts.keys().next().value;
    if (oldest) runtime.knownContacts.delete(oldest);
  }
}

let cachedBaileysVersion: { version: [number, number, number]; fetchedAt: number } | null = null;
const BUNDLED_BAILEYS_VERSION: [number, number, number] =
  Array.isArray(DEFAULT_CONNECTION_CONFIG.version) && DEFAULT_CONNECTION_CONFIG.version.length === 3
    ? (DEFAULT_CONNECTION_CONFIG.version as [number, number, number])
    : [2, 3000, 1057620564];

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs)
    ),
  ]);
}

async function getBaileysVersionSafe(): Promise<[number, number, number]> {
  if (cachedBaileysVersion && Date.now() - cachedBaileysVersion.fetchedAt < 6 * 3600 * 1000) {
    return cachedBaileysVersion.version;
  }
  try {
    const waWeb = await withTimeout(fetchLatestWaWebVersion({}), 6000, 'WA Web version');
    if (Array.isArray(waWeb?.version) && waWeb.version.length === 3) {
      cachedBaileysVersion = { version: waWeb.version as [number, number, number], fetchedAt: Date.now() };
      return cachedBaileysVersion.version;
    }
  } catch {
    // Fall through to fetchLatestBaileysVersion
  }
  try {
    const res = await withTimeout(fetchLatestBaileysVersion(), 6000, 'Baileys version');
    if (Array.isArray(res?.version) && res.version.length === 3) {
      cachedBaileysVersion = { version: res.version as [number, number, number], fetchedAt: Date.now() };
      return cachedBaileysVersion.version;
    }
  } catch {
    // Fall through to cached or bundled Baileys version
  }
  return cachedBaileysVersion?.version ?? BUNDLED_BAILEYS_VERSION;
}

function clearAuthStateFiles(sessionDir: string): void {
  if (!fs.existsSync(sessionDir)) return;
  try {
    const entries = fs.readdirSync(sessionDir);
    for (const file of entries) {
      if (file === 'bot-cache.json') continue;
      if (
        file === 'auth-state.json' ||
        file === 'auth-state.json.bak' ||
        file === 'auth-state.json.tmp' ||
        file === 'creds.json' ||
        file.endsWith('.json')
      ) {
        try {
          fs.unlinkSync(path.join(sessionDir, file));
        } catch {
          // ignore individual unlink error
        }
      }
    }
  } catch {
    // ignore readdir failure
  }
}

function formatPairingErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown pairing error');
  const statusCode = (err as { output?: { statusCode?: number } })?.output?.statusCode;
  const lower = raw.toLowerCase();

  if (lower.includes('rate-overlimit') || lower.includes('too many') || statusCode === 429) {
    return 'WhatsApp temporarily rate-limited pairing codes for this number. Wait a few minutes or scan the QR code below instead.';
  }
  if (lower.includes('bad-request') || lower.includes('invalid') || statusCode === 400) {
    return 'WhatsApp rejected the phone number. Enter the full number with country code (digits only, no leading 0 or +).';
  }
  if (statusCode === 405 || lower.includes('connection closed') || lower.includes('connection terminated')) {
    return 'WhatsApp closed the handshake before returning a code. Tap Generate Pairing Code again or scan the QR code below.';
  }
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return 'WhatsApp took too long to respond with a pairing code. Please try again or scan the QR code below.';
  }
  return raw;
}

function buildMenuText(runtime: UserBotRuntime): string {
  const config = runtime.config;
  const adv = runtime.advancedConfig;
  const p = config.menuPrefix || '!';
  const rp = config.reactionPrefix || '.';
  const botTitle = (config.botName || 'X-Corp AI').trim();
  const modeLabel = (config.botMode || 'public').toUpperCase();
  const botNumber = runtime.phoneNumber ? `+${runtime.phoneNumber.replace(/^\+/, '')}` : 'Linking';
  const uptime = formatUptime(Date.now() - SERVER_STARTED_AT);

  const disabledCmds = new Set(adv.disabledCommands ?? []);
  const disabledReacts = new Set(adv.disabledReactions ?? []);

  const aliasesByTarget = new Map<string, string[]>();
  for (const [aliasName, targetCmd] of Object.entries(adv.commandAliases ?? {})) {
    const t = targetCmd.toLowerCase();
    const list = aliasesByTarget.get(t) ?? [];
    list.push(aliasName);
    aliasesByTarget.set(t, list);
  }

  const grouped = new Map<string, string[]>();
  let activeCount = 0;
  for (const item of MENU_COMMANDS) {
    if (disabledCmds.has(item.command)) continue;
    if (item.isReaction && (config.reactionsEnabled === false || disabledReacts.has(item.command))) continue;
    const list = grouped.get(item.category) ?? [];
    const cmdPrefix = item.isReaction ? rp : p;
    const aliases = aliasesByTarget.get(item.command.toLowerCase());
    list.push(
      aliases && aliases.length > 0
        ? `${cmdPrefix}${item.command} (${aliases.map((a) => `${cmdPrefix}${a}`).join('/')})`
        : `${cmdPrefix}${item.command}`
    );
    grouped.set(item.category, list);
    activeCount += 1;
  }

  const lines: string[] = [
    `*⚡ ${botTitle} — Command Menu*`,
    `🤖 *Bot:* ${botNumber}`,
    `🧭 *Mode:* ${modeLabel} | ⏱️ *Uptime:* ${uptime}`,
    `⌨️ *Menu Prefix:* ${p} | 🎞️ *Reaction Prefix:* ${rp}`,
    `📦 *Active Commands:* ${activeCount}`,
    '',
  ];

  for (const [category, cmds] of grouped.entries()) {
    lines.push(`*${category} (${cmds.length})*`);
    lines.push(cmds.join(' · '));
    lines.push('');
  }

  lines.push(`Tip: Use *${p}mode public|private* or control everything live in the web dashboard.`);
  lines.push(`⚡ *${botTitle}* · Created by *${BOT_CREATOR_NAME}*`);
  return lines.join('\n').trim();
}

function extractContextInfo(msg?: proto.IMessage | null): proto.IContextInfo | undefined {
  const m = unwrapMessageContent(msg);
  if (!m) return undefined;
  return (
    m.extendedTextMessage?.contextInfo ??
    m.imageMessage?.contextInfo ??
    m.videoMessage?.contextInfo ??
    m.audioMessage?.contextInfo ??
    m.documentMessage?.contextInfo ??
    m.stickerMessage?.contextInfo ??
    undefined
  );
}

function unwrapMessageContent(raw?: proto.IMessage | null): proto.IMessage | null | undefined {
  let current = raw;
  for (let i = 0; i < 6 && current; i++) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
    } else if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
    } else if (current.viewOnceMessage) {
      const vo = current.viewOnceMessage as any;
      current = vo.message || vo;
    } else if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
    } else if (current.viewOnceMessageV2) {
      const vo2 = current.viewOnceMessageV2 as any;
      current = vo2.message || vo2;
    } else if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
    } else if (current.viewOnceMessageV2Extension) {
      const vox = current.viewOnceMessageV2Extension as any;
      current = vox.message || vox;
    } else if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
    } else if (current.editedMessage?.message) {
      current = current.editedMessage.message;
    } else if (current.deviceSentMessage?.message) {
      current = current.deviceSentMessage.message;
    } else {
      break;
    }
  }
  return current;
}

function isMessageViewOnce(raw?: proto.IMessage | null): boolean {
  if (!raw) return false;
  if (
    raw.viewOnceMessage ||
    raw.viewOnceMessageV2 ||
    raw.viewOnceMessageV2Extension ||
    raw.ephemeralMessage?.message?.viewOnceMessage ||
    raw.ephemeralMessage?.message?.viewOnceMessageV2 ||
    raw.ephemeralMessage?.message?.viewOnceMessageV2Extension ||
    raw.documentWithCaptionMessage?.message?.viewOnceMessage ||
    raw.documentWithCaptionMessage?.message?.viewOnceMessageV2
  ) {
    return true;
  }
  const inner = unwrapMessageContent(raw);
  return Boolean(
    inner?.imageMessage?.viewOnce ||
      inner?.videoMessage?.viewOnce ||
      inner?.audioMessage?.viewOnce ||
      inner?.viewOnceMessage ||
      inner?.viewOnceMessageV2 ||
      inner?.viewOnceMessageV2Extension
  );
}

function detectMediaDescriptor(raw?: proto.IMessage | null): {
  mediaType: VaultMediaType;
  mimeType: string;
  caption?: string;
  fileLength?: number;
} {
  const m = unwrapMessageContent(raw);
  if (!m) return { mediaType: 'text', mimeType: 'text/plain' };
  if (m.imageMessage) {
    return {
      mediaType: 'image',
      mimeType: m.imageMessage.mimetype || 'image/jpeg',
      caption: m.imageMessage.caption || undefined,
      fileLength: Number(m.imageMessage.fileLength || 0) || undefined,
    };
  }
  if (m.videoMessage) {
    return {
      mediaType: 'video',
      mimeType: m.videoMessage.mimetype || 'video/mp4',
      caption: m.videoMessage.caption || undefined,
      fileLength: Number(m.videoMessage.fileLength || 0) || undefined,
    };
  }
  if (m.audioMessage) {
    return {
      mediaType: 'audio',
      mimeType: m.audioMessage.mimetype || 'audio/ogg; codecs=opus',
      fileLength: Number(m.audioMessage.fileLength || 0) || undefined,
    };
  }
  if (m.stickerMessage) {
    return {
      mediaType: 'sticker',
      mimeType: m.stickerMessage.mimetype || 'image/webp',
      fileLength: Number(m.stickerMessage.fileLength || 0) || undefined,
    };
  }
  if (m.documentMessage) {
    return {
      mediaType: 'document',
      mimeType: m.documentMessage.mimetype || 'application/octet-stream',
      caption: m.documentMessage.caption || m.documentMessage.fileName || undefined,
      fileLength: Number(m.documentMessage.fileLength || 0) || undefined,
    };
  }
  return { mediaType: 'text', mimeType: 'text/plain' };
}

function extractWhatsAppText(msg: { message?: proto.IMessage | null }): string {
  const m = unwrapMessageContent(msg.message);
  if (!m) return '';
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.documentMessage?.caption) return m.documentMessage.caption;
  if (m.buttonsResponseMessage?.selectedDisplayText) {
    return m.buttonsResponseMessage.selectedDisplayText;
  }
  if (m.listResponseMessage?.title) return m.listResponseMessage.title;
  return '';
}

async function downloadBaileysBuffer(sock: WASocket, msg: WAMessage): Promise<Buffer | null> {
  try {
    return await downloadMediaMessage(
      msg,
      'buffer',
      {},
      { logger: baileyLogger, reuploadRequest: sock.updateMediaMessage }
    );
  } catch {
    const inner = unwrapMessageContent(msg.message);
    if (!inner || inner === msg.message) return null;
    try {
      return await downloadMediaMessage(
        { ...msg, message: inner },
        'buffer',
        {},
        { logger: baileyLogger, reuploadRequest: sock.updateMediaMessage }
      );
    } catch {
      return null;
    }
  }
}

function buildMediaPayload(
  buffer: Buffer,
  mediaType: VaultMediaType,
  mimeType: string,
  caption?: string
): AnyMessageContent {
  if (mediaType === 'image' || mediaType === 'sticker') {
    return { image: buffer, caption };
  }
  if (mediaType === 'video') {
    return { video: buffer, caption };
  }
  if (mediaType === 'audio') {
    return { audio: buffer, mimetype: mimeType || 'audio/ogg; codecs=opus', ptt: false };
  }
  return {
    document: buffer,
    mimetype: mimeType || 'application/octet-stream',
    fileName: `recovered${extensionForMime(mimeType, mediaType)}`,
    caption,
  };
}

function getOwnWhatsAppJid(sock: WASocket | null): string {
  if (!sock?.user?.id) return '';
  return jidNormalizedUser(sock.user.id);
}

async function getCachedGroupMetadata(
  runtime: UserBotRuntime,
  sock: WASocket,
  groupJid: string
): Promise<GroupMetadata | undefined> {
  const now = Date.now();
  const cached = runtime.groupMetadataCache.get(groupJid);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }
  try {
    const meta = await sock.groupMetadata(groupJid);
    runtime.groupMetadataCache.set(groupJid, { data: meta, expiresAt: now + 3 * 60 * 1000 });
    if (runtime.groupMetadataCache.size > 200) {
      const oldest = runtime.groupMetadataCache.keys().next().value;
      if (oldest) runtime.groupMetadataCache.delete(oldest);
    }
    return meta;
  } catch {
    return cached?.data;
  }
}

async function sendMediaOrTextToJid(
  runtime: UserBotRuntime,
  sock: WASocket,
  jid: string,
  payload: AnyMessageContent,
  quoted?: WAMessage,
  fallbackJid?: string
): Promise<boolean> {
  let sent;
  try {
    sent = await sock.sendMessage(jid, payload, quoted ? { quoted } : undefined);
  } catch (err) {
    console.warn(`[WA:${runtime.uid}] Quoted/primary send failed to ${jid}:`, err instanceof Error ? err.message : err);
    try {
      sent = await sock.sendMessage(jid, payload);
    } catch (secondErr) {
      if (fallbackJid && fallbackJid !== jid) {
        console.warn(`[WA:${runtime.uid}] Retrying send on fallback JID ${fallbackJid}`);
        sent = await sock.sendMessage(fallbackJid, payload);
      } else {
        console.error(`[WA:${runtime.uid}] sendMediaOrTextToJid failed to ${jid}:`, secondErr);
        throw secondErr;
      }
    }
  }
  if (sent?.key?.id) {
    runtime.sentBotMessageIds.add(sent.key.id);
    return true;
  }
  return Boolean(sent);
}

interface CommandExecutionContext {
  sock?: WASocket | null;
  remoteJid?: string;
  fallbackJid?: string;
  rawMsg?: WAMessage;
  threadKey: string;
  isOwnerSender?: boolean;
  isSelfChat?: boolean;
  onWillReply?: () => void;
}

const OWNER_ONLY_COMMANDS = new Set([
  'bot',
  'do',
  'send',
  'msg',
  'dm',
  'sendgroup',
  'replygroup',
  'schedule',
  'say',
  'poststatus',
  'statuspost',
  'mystatus',
  'setstatus',
  'statusprivacy',
  'edit',
  'pin',
  'unpin',
  'archive',
  'unarchive',
  'mute',
  'unmute',
  'markunread',
  'block',
  'unblock',
  'whitelist',
  'blacklist',
  'setbio',
  'setname',
  'mode',
  'setprefix',
  'anticall',
  'blockcalls',
  'unblockcalls',
  'antidelete',
  'antiviewonce',
  'autostatusview',
  'autostatusreact',
  'antilink',
  'afk',
  'del',
  'delete',
  'tagall',
  'hidetag',
  'lock',
  'unlock',
  'kick',
  'add',
  'promote',
  'demote',
  'groupname',
  'groupdesc',
  'setrules',
  'creategroup',
  'join',
  'leave',
  'revoke',
  'call',
  'video',
  'confirmcall',
  'cancelcall',
]);

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function createTextStickerWebp(rawText: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const clean = rawText.trim().slice(0, 120);
    if (!clean) {
      reject(new Error('Provide text for the sticker.'));
      return;
    }

    const words = clean.split(/\s+/);
    const lines: string[] = [];
    let current = '';
    for (const w of words) {
      if ((current + ' ' + w).trim().length > 14 && current) {
        lines.push(current.trim());
        current = w;
      } else {
        current = `${current} ${w}`.trim();
      }
    }
    if (current) lines.push(current.trim());
    const displayLines = lines.slice(0, 5);
    const fontSize = displayLines.length <= 2 ? 56 : displayLines.length === 3 ? 46 : 38;
    const lineHeight = Math.round(fontSize * 1.28);
    const startY = Math.round(256 - ((displayLines.length - 1) * lineHeight) / 2);

    const textElements = displayLines
      .map(
        (line, idx) =>
          `<text x="256" y="${startY + idx * lineHeight}" text-anchor="middle" dominant-baseline="middle" fill="#ecfdf5" font-family="Noto Sans, DejaVu Sans, Arial, sans-serif" font-weight="800" font-size="${fontSize}">${escapeXml(line)}</text>`
      )
      .join('');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#064e3b"/>
      <stop offset="100%" stop-color="#090d16"/>
    </linearGradient>
  </defs>
  <rect x="24" y="24" width="464" height="464" rx="56" fill="url(#bg)" stroke="#34d399" stroke-width="10"/>
  ${textElements}
</svg>`;

    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const tmpSvg = path.join(os.tmpdir(), `xcorp_ttp_${id}.svg`);
    const tmpOut = path.join(os.tmpdir(), `xcorp_ttp_${id}.webp`);

    fs.promises
      .writeFile(tmpSvg, svg, 'utf-8')
      .then(() => {
        execFile(
          'ffmpeg',
          [
            '-y',
            '-i',
            tmpSvg,
            '-vcodec',
            'libwebp',
            '-vf',
            'scale=512:512',
            tmpOut,
          ],
          { timeout: 10000 },
          async (err) => {
            try {
              if (!err) {
                const webp = await fs.promises.readFile(tmpOut);
                if (webp.length > 0) {
                  resolve(webp);
                  return;
                }
              }
              // Fallback: FFmpeg drawtext without SVG librsvg
              const safeTxt = displayLines.join(' ').replace(/[':\\]/g, '');
              execFile(
                'ffmpeg',
                [
                  '-y',
                  '-f',
                  'lavfi',
                  '-i',
                  'color=c=0x064e3b:s=512x512:d=1',
                  '-vcodec',
                  'libwebp',
                  '-vf',
                  `drawtext=text='${safeTxt}':fontcolor=white:fontsize=44:x=(w-text_w)/2:y=(h-text_h)/2`,
                  '-frames:v',
                  '1',
                  tmpOut,
                ],
                { timeout: 10000 },
                async (drawErr, _so, drawStderr) => {
                  try {
                    if (drawErr) {
                      reject(new Error(drawStderr || drawErr.message));
                      return;
                    }
                    const webp = await fs.promises.readFile(tmpOut);
                    resolve(webp);
                  } catch (readErr) {
                    reject(readErr);
                  } finally {
                    fs.promises.unlink(tmpSvg).catch(() => {});
                    fs.promises.unlink(tmpOut).catch(() => {});
                  }
                }
              );
            } catch (e) {
              fs.promises.unlink(tmpSvg).catch(() => {});
              fs.promises.unlink(tmpOut).catch(() => {});
              reject(e);
            }
          }
        );
      })
      .catch(reject);
  });
}

async function searchWikimediaImages(
  query: string
): Promise<{ buffer: Buffer; title: string; sourceUrl: string; mimeType: string } | null> {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=8&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1024&format=json&origin=*`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'XCorpAI-WhatsAppBot/2.0' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          title?: string;
          imageinfo?: Array<{ url?: string; thumburl?: string; mime?: string; size?: number }>;
        }
      >;
    };
  };
  const pages = Object.values(data.query?.pages ?? {});
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    const mime = (info?.mime || '').toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) continue;
    const downloadUrl = info?.thumburl || info?.url;
    if (!downloadUrl) continue;
    try {
      const imgRes = await fetch(downloadUrl, {
        headers: { 'User-Agent': 'XCorpAI-WhatsAppBot/2.0' },
        signal: AbortSignal.timeout(9000),
      });
      if (!imgRes.ok) continue;
      const buf = Buffer.from(await imgRes.arrayBuffer());
      if (buf.length > 500 && buf.length <= 8 * 1024 * 1024) {
        return {
          buffer: buf,
          title: (page.title || query).replace(/^File:/i, '').replace(/\.[^.]+$/, ''),
          sourceUrl: info?.url || downloadUrl,
          mimeType: mime,
        };
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function probeMediaBufferInfo(
  buf: Buffer,
  mimeType: string,
  mediaType: VaultMediaType,
  fileNameHint?: string
): Promise<string> {
  const sizeKb = (buf.length / 1024).toFixed(1);
  const ext = extensionForMime(mimeType, mediaType).replace(/^\./, '') || 'bin';
  const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const tmpFile = path.join(os.tmpdir(), `xcorp_info_${id}.${ext}`);
  try {
    await fs.promises.writeFile(tmpFile, buf);
    const probeJson = await new Promise<string | null>((resolve) => {
      execFile(
        'ffprobe',
        ['-v', 'error', '-show_entries', 'format=duration,bit_rate:stream=codec_name,codec_type,width,height,sample_rate', '-of', 'json', tmpFile],
        { timeout: 4000 },
        (err, stdout) => resolve(err || !stdout ? null : stdout)
      );
    });
    const lines = [
      `🔎 *Media Info*`,
      fileNameHint ? `• Name: *${fileNameHint}*` : null,
      `• Type: *${mediaType.toUpperCase()}* (${mimeType})`,
      `• Size: *${sizeKb} KB* (${buf.length.toLocaleString()} bytes)`,
    ].filter(Boolean) as string[];

    if (probeJson) {
      const parsed = JSON.parse(probeJson) as {
        format?: { duration?: string; bit_rate?: string };
        streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; sample_rate?: string }>;
      };
      if (parsed.format?.duration && Number(parsed.format.duration) > 0) {
        lines.push(`• Duration: *${Number(parsed.format.duration).toFixed(2)}s*`);
      }
      for (const s of parsed.streams ?? []) {
        if (s.codec_type === 'video' && s.width && s.height) {
          lines.push(`• Video: *${s.width}×${s.height}* (${s.codec_name || 'unknown'})`);
        } else if (s.codec_type === 'audio') {
          lines.push(`• Audio: *${s.codec_name || 'unknown'}*${s.sample_rate ? ` (${s.sample_rate} Hz)` : ''}`);
        }
      }
    }
    return lines.join('\n');
  } finally {
    fs.promises.unlink(tmpFile).catch(() => {});
  }
}

const WMO_WEATHER_LABELS: Record<number, string> = {
  0: '☀️ Clear sky',
  1: '🌤️ Mainly clear',
  2: '⛅ Partly cloudy',
  3: '☁️ Overcast',
  45: '🌫️ Foggy',
  48: '🌫️ Rime fog',
  51: '🌦️ Light drizzle',
  53: '🌦️ Drizzle',
  55: '🌧️ Dense drizzle',
  61: '🌧️ Light rain',
  63: '🌧️ Moderate rain',
  65: '🌧️ Heavy rain',
  71: '❄️ Light snow',
  73: '❄️ Snow',
  75: '❄️ Heavy snow',
  80: '🌦️ Rain showers',
  81: '🌧️ Heavy showers',
  82: '⛈️ Violent showers',
  95: '⛈️ Thunderstorm',
  96: '⛈️ Thunderstorm & hail',
  99: '⛈️ Severe thunderstorm',
};

const CRYPTO_ALIASES: Record<string, string> = {
  btc: 'bitcoin',
  bitcoin: 'bitcoin',
  eth: 'ethereum',
  ethereum: 'ethereum',
  sol: 'solana',
  solana: 'solana',
  bnb: 'binancecoin',
  usdt: 'tether',
  usdc: 'usd-coin',
  xrp: 'ripple',
  ada: 'cardano',
  doge: 'dogecoin',
  ton: 'the-open-network',
  trx: 'tron',
  ltc: 'litecoin',
  avax: 'avalanche-2',
  dot: 'polkadot',
  matic: 'matic-network',
};

function applyRuntimeConfigPatch(runtime: UserBotRuntime, patch: Partial<BotConfig>): void {
  runtime.config = { ...runtime.config, ...patch };
  runtime.pendingConfigPatch = { ...runtime.pendingConfigPatch, ...patch };
  saveRuntimeCache(runtime);
}

function applyRuntimeAdvancedConfigPatch(
  runtime: UserBotRuntime,
  patch: Partial<BotAdvancedConfig>
): void {
  const defAdv = defaultAdvancedRuntimeConfig();
  runtime.advancedConfig = {
    ...runtime.advancedConfig,
    ...patch,
    capabilityToggles: {
      ...defAdv.capabilityToggles,
      ...(runtime.advancedConfig.capabilityToggles ?? {}),
      ...(patch.capabilityToggles ?? {}),
    },
    loggingSettings: {
      ...defAdv.loggingSettings,
      ...(runtime.advancedConfig.loggingSettings ?? {}),
      ...(patch.loggingSettings ?? {}),
    },
    privacySettings: {
      ...defAdv.privacySettings,
      ...(runtime.advancedConfig.privacySettings ?? {}),
      ...(patch.privacySettings ?? {}),
    },
  };
  saveRuntimeCache(runtime);
}

function normalizeVideoBufferForStatus(videoBuffer: Buffer, mimeType: string): Promise<Buffer> {
  const lower = mimeType.toLowerCase();
  if (lower === 'video/mp4') return Promise.resolve(videoBuffer);
  return new Promise((resolve) => {
    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const tmpIn = path.join(os.tmpdir(), `xcorp_st_${id}.vid`);
    const tmpOut = path.join(os.tmpdir(), `xcorp_st_${id}.mp4`);
    fs.promises
      .writeFile(tmpIn, videoBuffer)
      .then(() => {
        execFile(
          'ffmpeg',
          [
            '-y',
            '-i',
            tmpIn,
            '-movflags',
            'faststart',
            '-pix_fmt',
            'yuv420p',
            '-vf',
            "scale='min(1280,trunc(iw/2)*2)':-2",
            '-c:v',
            'libx264',
            '-profile:v',
            'baseline',
            '-level',
            '3.1',
            '-preset',
            'ultrafast',
            '-crf',
            '26',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-t',
            '30',
            tmpOut,
          ],
          { timeout: 25000 },
          async (err) => {
            try {
              if (!err) {
                const outBuf = await fs.promises.readFile(tmpOut);
                if (outBuf.length > 0) {
                  resolve(outBuf);
                  return;
                }
              }
            } catch {
              // fallback to raw buffer
            } finally {
              fs.promises.unlink(tmpIn).catch(() => {});
              fs.promises.unlink(tmpOut).catch(() => {});
            }
            resolve(videoBuffer);
          }
        );
      })
      .catch(() => resolve(videoBuffer));
  });
}

function convertMediaToStickerWebp(inputBuffer: Buffer, ext = 'png'): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const safeExt = ext.replace(/[^a-z0-9]/gi, '') || 'png';
    const tmpIn = path.join(os.tmpdir(), `xcorp_make_stk_${id}.${safeExt}`);
    const tmpOut = path.join(os.tmpdir(), `xcorp_make_stk_${id}.webp`);
    fs.promises
      .writeFile(tmpIn, inputBuffer)
      .then(() => {
        execFile(
          'ffmpeg',
          [
            '-y',
            '-i',
            tmpIn,
            '-vcodec',
            'libwebp',
            '-vf',
            'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=15',
            '-loop',
            '0',
            '-t',
            '6',
            '-an',
            '-vsync',
            '0',
            tmpOut,
          ],
          { timeout: 12000 },
          async (err, _stdout, stderr) => {
            try {
              if (err) {
                reject(new Error(stderr || err.message));
                return;
              }
              const webp = await fs.promises.readFile(tmpOut);
              if (webp.length === 0) {
                reject(new Error('Sticker conversion returned empty file.'));
                return;
              }
              resolve(webp);
            } catch (e) {
              reject(e);
            } finally {
              fs.promises.unlink(tmpIn).catch(() => {});
              fs.promises.unlink(tmpOut).catch(() => {});
            }
          }
        );
      })
      .catch(reject);
  });
}

async function sendGifOrTextOnWhatsApp(
  runtime: UserBotRuntime,
  ctx: CommandExecutionContext | undefined,
  reactionTag: string,
  captionText: string,
  mentions?: string[]
): Promise<boolean> {
  if (!ctx?.sock || !ctx.remoteJid) return false;
  try {
    const item = await fetchReactionGifAsMp4(reactionTag, runtime.config.gifProvider ?? 'auto');
    if (item?.mp4) {
      await sendMediaOrTextToJid(
        runtime,
        ctx.sock,
        ctx.remoteJid,
        {
          video: item.mp4,
          mimetype: 'video/mp4',
          gifPlayback: true,
          width: item.width,
          height: item.height,
          seconds: item.seconds,
          ...(item.jpegThumbnail ? { jpegThumbnail: item.jpegThumbnail } : {}),
          caption: captionText,
          ...(mentions && mentions.length > 0 ? { mentions } : {}),
        },
        ctx.rawMsg,
        ctx.fallbackJid
      );
      runtime.stats.totalReactionGifsSent += 1;
      bumpDailyMetric(runtime, 'gifs');
      saveRuntimeCache(runtime);
      return true;
    }
    recordRuntimeError(runtime, 'gif-engine', `No GIF buffer returned for "${reactionTag}" (using text fallback).`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recordRuntimeError(runtime, 'gif-engine', `Failed sending GIF (${reactionTag}): ${msg}`);
    console.error(`[WA:${runtime.uid}] Failed sending GIF (${reactionTag}) to ${ctx.remoteJid}:`, err);
  }
  await sendMediaOrTextToJid(
    runtime,
    ctx.sock,
    ctx.remoteJid,
    {
      text: captionText,
      ...(mentions && mentions.length > 0 ? { mentions } : {}),
    },
    ctx.rawMsg,
    ctx.fallbackJid
  );
  return true;
}

function convertStickerToPngBuffer(webpBuffer: Buffer): Promise<Buffer> {
  return new Promise((resolve) => {
    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const tmpIn = path.join(os.tmpdir(), `xcorp_stk_${id}.webp`);
    const tmpOut = path.join(os.tmpdir(), `xcorp_stk_${id}.png`);
    fs.promises
      .writeFile(tmpIn, webpBuffer)
      .then(() => {
        execFile(
          'ffmpeg',
          ['-y', '-i', tmpIn, '-vframes', '1', tmpOut],
          { timeout: 6000 },
          async (err) => {
            try {
              if (!err) {
                const out = await fs.promises.readFile(tmpOut);
                if (out.length > 0) {
                  resolve(out);
                  return;
                }
              }
            } catch {
              // fallback
            } finally {
              fs.promises.unlink(tmpIn).catch(() => {});
              fs.promises.unlink(tmpOut).catch(() => {});
            }
            resolve(webpBuffer);
          }
        );
      })
      .catch(() => resolve(webpBuffer));
  });
}

async function collectStatusRecipientJids(
  runtime: UserBotRuntime,
  sock: WASocket,
  options?: {
    privacyMode?: StatusPrivacyMode;
    privacyContacts?: string[];
  }
): Promise<{
  jids: string[];
  appliedMode: StatusPrivacyMode;
  matchedLabels: string[];
}> {
  const jidToLabel = new Map<string, string>();
  const ownJid = getOwnWhatsAppJid(sock);
  if (ownJid) jidToLabel.set(ownJid, 'You');

  const addEntry = (jidRaw: string, label?: string) => {
    const norm = jidNormalizedUser(jidRaw);
    if (!norm || !norm.endsWith('@s.whatsapp.net')) return;
    if (!jidToLabel.has(norm) || (label && !label.startsWith('+'))) {
      jidToLabel.set(norm, label || `+${norm.split('@')[0]}`);
    }
  };

  for (const c of runtime.contacts) {
    const digits = normalizePhone(c.phone);
    if (digits.length >= 7) addEntry(`${digits}@s.whatsapp.net`, c.name);
  }
  for (const kc of runtime.knownContacts.values()) {
    if (kc.jid && kc.jid.endsWith('@s.whatsapp.net')) {
      addEntry(kc.jid, kc.name);
    } else if (kc.phone && kc.phone.length >= 7) {
      addEntry(`${kc.phone}@s.whatsapp.net`, kc.name);
    }
  }
  try {
    const groups = await sock.groupFetchAllParticipating();
    for (const group of Object.values(groups)) {
      for (const p of group.participants ?? []) {
        if (p.id && p.id.endsWith('@s.whatsapp.net')) {
          addEntry(p.id);
        }
      }
    }
  } catch {
    // Non-fatal group participant collection
  }

  const mode: StatusPrivacyMode = options?.privacyMode ?? runtime.statusPrivacyMode ?? 'all_contacts';
  const rawTargets = (
    options?.privacyContacts && options.privacyContacts.length > 0
      ? options.privacyContacts
      : runtime.statusPrivacyContacts
  )
    .map((s) => s.trim())
    .filter(Boolean);

  if (mode === 'all_contacts' || rawTargets.length === 0) {
    return {
      jids: Array.from(jidToLabel.keys()).slice(0, 800),
      appliedMode: 'all_contacts',
      matchedLabels: [],
    };
  }

  const matchedJids = new Set<string>();
  const matchedLabels = new Set<string>();

  for (const query of rawTargets) {
    const qLower = query.toLowerCase();
    const qDigits = normalizePhone(query);
    let foundAny = false;

    for (const [jid, label] of jidToLabel.entries()) {
      if (ownJid && jid === ownJid) continue;
      const phone = jid.split('@')[0] || '';
      const matchesName = qLower.length >= 2 && label.toLowerCase().includes(qLower);
      const matchesPhone = qDigits.length >= 7 && (phone === qDigits || phone.endsWith(qDigits));
      const matchesJid = qLower === jid.toLowerCase();
      if (matchesName || matchesPhone || matchesJid) {
        matchedJids.add(jid);
        matchedLabels.add(label);
        foundAny = true;
      }
    }

    if (!foundAny && qDigits.length >= 7 && qDigits.length <= 15) {
      const syntheticJid = `${qDigits}@s.whatsapp.net`;
      matchedJids.add(syntheticJid);
      matchedLabels.add(`+${qDigits}`);
    }
  }

  if (mode === 'only_share_with') {
    const resultSet = new Set<string>();
    if (ownJid) resultSet.add(ownJid);
    for (const j of matchedJids) resultSet.add(j);
    return {
      jids: Array.from(resultSet).slice(0, 800),
      appliedMode: 'only_share_with',
      matchedLabels: Array.from(matchedLabels),
    };
  }

  // exclude_contacts ("My contacts except...")
  const filtered = Array.from(jidToLabel.keys()).filter((j) => (ownJid && j === ownJid) || !matchedJids.has(j));
  return {
    jids: filtered.slice(0, 800),
    appliedMode: 'exclude_contacts',
    matchedLabels: Array.from(matchedLabels),
  };
}

async function resolveWhatsAppRecipient(
  runtime: UserBotRuntime,
  sock: WASocket,
  queryRaw: string,
  options?: { preferGroup?: boolean }
): Promise<{
  ok: boolean;
  jid?: string;
  label?: string;
  isGroup?: boolean;
  error?: string;
}> {
  const q = queryRaw.trim();
  if (!q) return { ok: false, error: 'Please specify a contact name, group name, or phone number.' };

  if (q.endsWith('@g.us')) {
    return { ok: true, jid: q, label: `Group (${q.split('@')[0]})`, isGroup: true };
  }
  if (q.endsWith('@s.whatsapp.net')) {
    return { ok: true, jid: q, label: q.split('@')[0], isGroup: false };
  }

  const qLower = q.toLowerCase();
  const qDigits = normalizePhone(q);

  const lookupGroup = async (): Promise<{ jid: string; label: string } | null> => {
    try {
      const groups = await sock.groupFetchAllParticipating();
      const groupList = Object.values(groups);
      const exactGroup = groupList.find((g) => g.subject?.trim().toLowerCase() === qLower);
      if (exactGroup?.id) {
        return { jid: exactGroup.id, label: `Group "${exactGroup.subject}"` };
      }
      const partialGroups = groupList.filter((g) => g.subject?.toLowerCase().includes(qLower));
      if (partialGroups.length >= 1 && partialGroups[0]?.id) {
        return { jid: partialGroups[0].id, label: `Group "${partialGroups[0].subject}"` };
      }
    } catch {
      // Non-fatal group lookup failure
    }
    return null;
  };

  if (options?.preferGroup || /\bgroup\b/i.test(q)) {
    const cleanedGroupQuery = q.replace(/\bgroup\b/gi, '').trim();
    const tryQueries = cleanedGroupQuery && cleanedGroupQuery !== q ? [q, cleanedGroupQuery] : [q];
    for (const candidateQ of tryQueries) {
      const cLower = candidateQ.toLowerCase();
      try {
        const groups = await sock.groupFetchAllParticipating();
        const groupList = Object.values(groups);
        const exactGroup = groupList.find((g) => g.subject?.trim().toLowerCase() === cLower);
        if (exactGroup?.id) {
          return { ok: true, jid: exactGroup.id, label: `Group "${exactGroup.subject}"`, isGroup: true };
        }
        const partialGroup = groupList.find((g) => g.subject?.toLowerCase().includes(cLower));
        if (partialGroup?.id) {
          return { ok: true, jid: partialGroup.id, label: `Group "${partialGroup.subject}"`, isGroup: true };
        }
      } catch {
        // Non-fatal
      }
    }
  }

  // 1. Check saved contacts + discovered contacts
  type Candidate = { name: string; phone: string; jid: string };
  const allCandidates: Candidate[] = [];
  const seenKeys = new Set<string>();

  for (const c of runtime.contacts) {
    const phone = normalizePhone(c.phone);
    const jid = phone ? `${phone}@s.whatsapp.net` : '';
    if (!jid) continue;
    if (!seenKeys.has(jid)) {
      seenKeys.add(jid);
      allCandidates.push({ name: c.name, phone, jid });
    }
  }
  for (const kc of runtime.knownContacts.values()) {
    const phone = normalizePhone(kc.phone);
    const jid = kc.jid?.endsWith('@s.whatsapp.net')
      ? jidNormalizedUser(kc.jid)
      : phone
        ? `${phone}@s.whatsapp.net`
        : '';
    if (!jid) continue;
    if (!seenKeys.has(jid)) {
      seenKeys.add(jid);
      allCandidates.push({ name: kc.name, phone, jid });
    }
  }

  // Exact name or exact phone match first
  const exact = allCandidates.find(
    (c) =>
      c.name.trim().toLowerCase() === qLower ||
      (qDigits.length >= 7 && (c.phone === qDigits || c.phone.endsWith(qDigits)))
  );
  if (exact) {
    return { ok: true, jid: exact.jid, label: `${exact.name}${exact.phone ? ` (+${exact.phone})` : ''}`, isGroup: false };
  }

  // Check exact group subject match before ambiguous partial DM contact matches
  const matchedGroup = await lookupGroup();
  if (matchedGroup && matchedGroup.label.toLowerCase() === `group "${qLower}"`) {
    return { ok: true, jid: matchedGroup.jid, label: matchedGroup.label, isGroup: true };
  }

  // Partial contact match
  const partialMatches = allCandidates.filter((c) => c.name.toLowerCase().includes(qLower));
  if (partialMatches.length === 1 && !matchedGroup) {
    const m = partialMatches[0];
    return { ok: true, jid: m.jid, label: `${m.name}${m.phone ? ` (+${m.phone})` : ''}`, isGroup: false };
  }
  if (partialMatches.length > 1 && !matchedGroup) {
    const sample = partialMatches
      .slice(0, 5)
      .map((m) => `${m.name}${m.phone ? ` (+${m.phone})` : ''}`)
      .join(', ');
    return {
      ok: false,
      error: `Multiple contacts match "${q}": ${sample}. Please specify the full name or phone number.`,
    };
  }

  if (matchedGroup) {
    return { ok: true, jid: matchedGroup.jid, label: matchedGroup.label, isGroup: true };
  }
  if (partialMatches.length === 1) {
    const m = partialMatches[0];
    return { ok: true, jid: m.jid, label: `${m.name}${m.phone ? ` (+${m.phone})` : ''}`, isGroup: false };
  }

  // Raw phone digits fallback
  if (qDigits.length >= 7 && qDigits.length <= 15) {
    try {
      const check = await sock.onWhatsApp(`${qDigits}@s.whatsapp.net`);
      if (check?.[0]?.exists && check[0].jid) {
        return { ok: true, jid: check[0].jid, label: `+${qDigits}`, isGroup: false };
      }
      if (check && check.length > 0 && check[0].exists === false) {
        return { ok: false, error: `+${qDigits} is not registered on WhatsApp.` };
      }
    } catch {
      // Fallback to direct JID attempt
    }
    return { ok: true, jid: `${qDigits}@s.whatsapp.net`, label: `+${qDigits}`, isGroup: false };
  }

  return {
    ok: false,
    error: `Could not find "${q}" in your contacts or WhatsApp groups. Provide a group name, saved contact name, or full number with country code.`,
  };
}

function findRecentArchivedMessageInChat(
  runtime: UserBotRuntime,
  chatJid: string,
  options?: { msgId?: string; query?: string }
): ArchivedMessage | undefined {
  if (options?.msgId) {
    const direct = runtime.messageArchive.get(options.msgId);
    if (direct && (!chatJid || direct.remoteJid === chatJid)) return direct;
  }
  const needle = (options?.query || '').trim().toLowerCase();
  const entries = Array.from(runtime.messageArchive.values()).reverse();
  if (!needle) {
    return entries.find((m) => m.remoteJid === chatJid && !m.fromMe);
  }
  return entries.find(
    (m) =>
      m.remoteJid === chatJid &&
      ((m.senderName || '').toLowerCase().includes(needle) ||
        (m.textContent || '').toLowerCase().includes(needle) ||
        (m.caption || '').toLowerCase().includes(needle) ||
        (m.phone || '').includes(needle.replace(/[^\d]/g, '') || '__nomatch__'))
  );
}

function recordOutgoingMessageInArchive(
  runtime: UserBotRuntime,
  remoteJid: string,
  senderName: string,
  sent: WAMessage | undefined,
  text: string,
  mediaType: VaultMediaType = 'text',
  caption?: string
): void {
  const msgId = sent?.key?.id;
  const nowIso = new Date().toISOString();
  const isGroup = remoteJid.endsWith('@g.us');
  runtime.knownChats.set(remoteJid, {
    id: remoteJid,
    name: senderName || runtime.knownChats.get(remoteJid)?.name,
    isGroup,
    lastMessage: (text || caption || `[${mediaType}]`).slice(0, 140),
    lastTimestamp: nowIso,
  });
  if (!msgId) return;
  const archived: ArchivedMessage = {
    id: msgId,
    remoteJid,
    senderName: 'You',
    fromMe: true,
    isGroup,
    mediaType,
    textContent: text || undefined,
    caption,
    isViewOnce: false,
    rawMsg: sent,
    timestamp: nowIso,
  };
  runtime.messageArchive.set(msgId, archived);
  if (runtime.messageArchive.size > 1500) {
    const oldest = runtime.messageArchive.keys().next().value;
    if (oldest) runtime.messageArchive.delete(oldest);
  }
}

async function sendWhatsAppMessageAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  recipientQuery: string,
  messageText: string,
  options?: {
    preferGroup?: boolean;
    replyToMsgId?: string;
    replyToQuery?: string;
    gifReaction?: string;
    asVoiceNote?: boolean;
    mentionAll?: boolean;
    vaultMediaId?: string;
  }
): Promise<{ ok: boolean; summary: string; jid?: string; label?: string; messageId?: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now. Link your WhatsApp first.' };
  }
  const cleanMsg = messageText.trim();
  if (!cleanMsg && !options?.vaultMediaId) {
    return { ok: false, summary: 'Message text cannot be empty.' };
  }
  const resolved = await resolveWhatsAppRecipient(runtime, sock, recipientQuery, {
    preferGroup: options?.preferGroup,
  });
  if (!resolved.ok || !resolved.jid) {
    return { ok: false, summary: resolved.error || 'Recipient or group not found.' };
  }

  let quotedTarget: WAMessage | undefined;
  let quotedSummary = '';
  if (options?.replyToMsgId || options?.replyToQuery) {
    const matchedArchived = findRecentArchivedMessageInChat(runtime, resolved.jid, {
      msgId: options.replyToMsgId,
      query: options.replyToQuery,
    });
    if (matchedArchived?.rawMsg) {
      quotedTarget = matchedArchived.rawMsg;
      const preview = (matchedArchived.textContent || matchedArchived.caption || '').slice(0, 40);
      quotedSummary = ` (replying to ${matchedArchived.senderName}${preview ? `: "${preview}"` : ''})`;
    }
  }

  let mentions: string[] | undefined;
  if (options?.mentionAll && resolved.jid.endsWith('@g.us')) {
    try {
      const meta = await getCachedGroupMetadata(runtime, sock, resolved.jid);
      mentions = (meta?.participants ?? []).map((p) => p.id).filter(Boolean);
    } catch {
      // Non-fatal
    }
  }

  try {
    let sent: WAMessage | undefined;
    let sentMediaType: VaultMediaType = 'text';

    if (options?.vaultMediaId) {
      const media = readMediaBuffer(runtime.uid, options.vaultMediaId);
      if (media) {
        const payload = buildMediaPayload(
          media.buffer,
          media.mediaType,
          media.mimeType,
          cleanMsg || undefined
        );
        sent = await sock.sendMessage(
          resolved.jid,
          payload,
          quotedTarget ? { quoted: quotedTarget } : undefined
        ).catch(() => sock.sendMessage(resolved.jid!, payload));
        sentMediaType = media.mediaType;
      }
    }

    if (!sent && options?.asVoiceNote && cleanMsg) {
      try {
        const vn = await synthesizeVoiceNote(cleanMsg, runtime.config.ttsLanguage || 'en', {
          voice: runtime.config.ttsVoice,
          audioAi: process.env.GEMINI_API_KEY?.trim() ? audioAi : null,
        });
        const audioPayload: AnyMessageContent = {
          audio: vn.buffer,
          mimetype: vn.mimetype,
          ptt: vn.ptt,
          seconds: vn.seconds,
          ...(vn.waveform ? { waveform: vn.waveform } : {}),
        };
        sent = await sock.sendMessage(
          resolved.jid,
          audioPayload,
          quotedTarget ? { quoted: quotedTarget } : undefined
        ).catch(() => sock.sendMessage(resolved.jid!, audioPayload));
        sentMediaType = 'audio';
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to generate voice note.';
        return { ok: false, summary: `Voice note failed: ${msg}` };
      }
    }

    const gifTag = options?.gifReaction?.trim();
    if (!sent && gifTag) {
      const gifItem = await fetchReactionGifAsMp4(gifTag, runtime.config.gifProvider ?? 'auto');
      if (gifItem?.mp4) {
        const gifPayload: AnyMessageContent = {
          video: gifItem.mp4,
          mimetype: 'video/mp4',
          gifPlayback: true,
          width: gifItem.width,
          height: gifItem.height,
          seconds: gifItem.seconds,
          ...(gifItem.jpegThumbnail ? { jpegThumbnail: gifItem.jpegThumbnail } : {}),
          caption: cleanMsg,
          ...(mentions && mentions.length > 0 ? { mentions } : {}),
        };
        try {
          sent = await sock.sendMessage(
            resolved.jid,
            gifPayload,
            quotedTarget ? { quoted: quotedTarget } : undefined
          );
        } catch {
          sent = await sock.sendMessage(resolved.jid, gifPayload);
        }
        sentMediaType = 'video';
        runtime.stats.totalReactionGifsSent += 1;
      }
    }

    if (!sent) {
      const textPayload: AnyMessageContent = {
        text: cleanMsg,
        ...(mentions && mentions.length > 0 ? { mentions } : {}),
      };
      try {
        sent = await sock.sendMessage(
          resolved.jid,
          textPayload,
          quotedTarget ? { quoted: quotedTarget } : undefined
        );
      } catch {
        sent = await sock.sendMessage(resolved.jid, textPayload);
      }
    }

    if (sent?.key?.id) {
      runtime.sentBotMessageIds.add(sent.key.id);
    }
    recordOutgoingMessageInArchive(
      runtime,
      resolved.jid,
      resolved.label || resolved.jid,
      sent,
      cleanMsg,
      sentMediaType
    );

    const targetThreadKey = canonicalThreadKey(resolved.jid);
    const prev = runtime.memory[targetThreadKey] ?? [];
    const nextEntry: ChatMessage = {
      id: makeId('msg'),
      role: 'owner',
      text: cleanMsg || `[Sent ${sentMediaType}]`,
      timestamp: new Date().toISOString(),
      engine: 'manual',
      status: 'delivered',
    };
    runtime.memory[targetThreadKey] = [...prev, nextEntry].slice(-40);
    return {
      ok: true,
      jid: resolved.jid,
      label: resolved.label,
      messageId: sent?.key?.id || undefined,
      summary: `Sent ${options?.asVoiceNote ? 'voice note ' : ''}to ${resolved.label || resolved.jid}${quotedSummary}: "${cleanMsg}"`,
    };
  } catch (err) {
    return {
      ok: false,
      summary: `Failed to send to ${resolved.label}: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}

async function resolveChatAndMessageTarget(
  runtime: UserBotRuntime,
  sock: WASocket,
  options: {
    chat?: string;
    messageId?: string;
    query?: string;
    onlyFromMe?: boolean;
    preferGroup?: boolean;
    ctx?: CommandExecutionContext;
  }
): Promise<{
  ok: boolean;
  jid?: string;
  label?: string;
  archived?: ArchivedMessage;
  error?: string;
}> {
  const rawChat = (options.chat || '').trim();
  let jid = '';
  let label = '';

  if (!rawChat || ['current', 'this', 'here', 'this chat'].includes(rawChat.toLowerCase())) {
    jid = options.ctx?.remoteJid || getOwnWhatsAppJid(sock);
    label = jid || 'current chat';
  } else {
    const resolved = await resolveWhatsAppRecipient(runtime, sock, rawChat, {
      preferGroup: options.preferGroup,
    });
    if (!resolved.ok || !resolved.jid) {
      return { ok: false, error: resolved.error || `Could not find chat "${rawChat}".` };
    }
    jid = resolved.jid;
    label = resolved.label || rawChat;
  }

  // If messageId was specified directly, find it
  if (options.messageId) {
    const direct = runtime.messageArchive.get(options.messageId);
    if (direct) {
      return { ok: true, jid: direct.remoteJid || jid, label, archived: direct };
    }
  }

  // Also allow quoted target from current message when targeting current chat
  if (!options.query && !options.messageId && options.ctx?.rawMsg?.message && (!rawChat || jid === options.ctx.remoteJid)) {
    const ctxInfo = extractContextInfo(options.ctx.rawMsg.message);
    if (ctxInfo?.stanzaId) {
      const qArchived = runtime.messageArchive.get(ctxInfo.stanzaId);
      if (qArchived && (!options.onlyFromMe || qArchived.fromMe)) {
        return { ok: true, jid: qArchived.remoteJid || jid, label, archived: qArchived };
      }
      if (!options.onlyFromMe || (ctxInfo.participant && getOwnWhatsAppJid(sock) === jidNormalizedUser(ctxInfo.participant))) {
        const synthetic: ArchivedMessage = {
          id: ctxInfo.stanzaId,
          remoteJid: jid,
          senderName: ctxInfo.participant ? `+${ctxInfo.participant.split('@')[0]}` : 'Contact',
          fromMe: !ctxInfo.participant || jidNormalizedUser(ctxInfo.participant) === getOwnWhatsAppJid(sock),
          isGroup: jid.endsWith('@g.us'),
          mediaType: detectMediaDescriptor(ctxInfo.quotedMessage).mediaType,
          isViewOnce: false,
          rawMsg: {
            key: {
              remoteJid: jid,
              id: ctxInfo.stanzaId,
              fromMe: !ctxInfo.participant || jidNormalizedUser(ctxInfo.participant) === getOwnWhatsAppJid(sock),
              ...(ctxInfo.participant ? { participant: ctxInfo.participant } : {}),
            },
            message: ctxInfo.quotedMessage || undefined,
          } as WAMessage,
          timestamp: new Date().toISOString(),
        };
        return { ok: true, jid, label, archived: synthetic };
      }
    }
  }

  const needle = (options.query || '').trim().toLowerCase();
  const list = Array.from(runtime.messageArchive.values())
    .reverse()
    .filter((m) => m.remoteJid === jid && (!options.onlyFromMe || m.fromMe));

  const match = needle
    ? list.find(
        (m) =>
          (m.senderName || '').toLowerCase().includes(needle) ||
          (m.textContent || '').toLowerCase().includes(needle) ||
          (m.caption || '').toLowerCase().includes(needle) ||
          m.mediaType.toLowerCase().includes(needle)
      )
    : list[0];

  if (!match) {
    return {
      ok: true,
      jid,
      label,
      archived: undefined,
    };
  }
  return { ok: true, jid, label, archived: match };
}

async function deleteWhatsAppMessageAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    chat?: string;
    messageId?: string;
    query?: string;
    forMeOnly?: boolean;
    ctx?: CommandExecutionContext;
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now.' };
  }
  const target = await resolveChatAndMessageTarget(runtime, sock, {
    chat: params.chat,
    messageId: params.messageId,
    query: params.query,
    onlyFromMe: !params.forMeOnly && !params.messageId && !params.query ? true : undefined,
    ctx: params.ctx,
  });
  if (!target.ok || !target.jid) {
    return { ok: false, summary: target.error || 'Chat not found.' };
  }
  if (!target.archived?.rawMsg?.key?.id) {
    return { ok: false, summary: `Could not find a recent message to delete in ${target.label}.` };
  }

  const key = target.archived.rawMsg.key;
  try {
    if (params.forMeOnly) {
      const ts = Number(target.archived.rawMsg.messageTimestamp) || Math.floor(Date.now() / 1000);
      await sock.chatModify(
        {
          deleteForMe: {
            deleteMedia: true,
            key,
            timestamp: ts,
          },
        },
        target.jid
      );
      return { ok: true, summary: `Deleted message from your chat history in ${target.label}.` };
    }

    await sock.sendMessage(target.jid, { delete: key });
    runtime.messageArchive.delete(target.archived.id);
    const preview = (target.archived.textContent || target.archived.caption || `[${target.archived.mediaType}]`).slice(0, 60);
    return { ok: true, summary: `Deleted/unsent message in ${target.label}: "${preview}"` };
  } catch (err) {
    return {
      ok: false,
      summary: `Could not delete message: ${err instanceof Error ? err.message : 'Permission required (you can only delete for everyone your own messages or, as group admin, group messages).'}`,
    };
  }
}

async function editWhatsAppMessageAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    chat?: string;
    messageId?: string;
    query?: string;
    newText: string;
    ctx?: CommandExecutionContext;
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now.' };
  }
  const cleanText = params.newText.trim();
  if (!cleanText) {
    return { ok: false, summary: 'New message text cannot be empty.' };
  }
  const target = await resolveChatAndMessageTarget(runtime, sock, {
    chat: params.chat,
    messageId: params.messageId,
    query: params.query,
    onlyFromMe: true,
    ctx: params.ctx,
  });
  if (!target.ok || !target.jid) {
    return { ok: false, summary: target.error || 'Chat not found.' };
  }
  if (!target.archived?.rawMsg?.key?.id) {
    return { ok: false, summary: `Could not find a recent message you sent in ${target.label} to edit.` };
  }
  try {
    const sent = await sock.sendMessage(target.jid, {
      text: cleanText,
      edit: target.archived.rawMsg.key,
    });
    if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
    target.archived.textContent = cleanText;
    return { ok: true, summary: `Edited message in ${target.label} to: "${cleanText}"` };
  } catch (err) {
    return {
      ok: false,
      summary: `Could not edit message (WhatsApp only allows editing your own recent text messages): ${err instanceof Error ? err.message : 'Failed'}`,
    };
  }
}

async function reactWhatsAppMessageAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    chat?: string;
    messageId?: string;
    query?: string;
    emoji: string;
    ctx?: CommandExecutionContext;
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now.' };
  }
  const target = await resolveChatAndMessageTarget(runtime, sock, {
    chat: params.chat,
    messageId: params.messageId,
    query: params.query,
    ctx: params.ctx,
  });
  if (!target.ok || !target.jid) {
    return { ok: false, summary: target.error || 'Chat not found.' };
  }
  if (!target.archived?.rawMsg?.key?.id) {
    return { ok: false, summary: `Could not find a recent message in ${target.label} to react to.` };
  }
  const emoji = params.emoji.trim();
  try {
    const sent = await sock.sendMessage(target.jid, {
      react: {
        text: emoji,
        key: target.archived.rawMsg.key,
      },
    });
    if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
    return {
      ok: true,
      summary: emoji
        ? `Reacted ${emoji} to ${target.archived.senderName}'s message in ${target.label}.`
        : `Removed reaction from ${target.archived.senderName}'s message in ${target.label}.`,
    };
  } catch (err) {
    return {
      ok: false,
      summary: `Failed to react to message: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}

async function manageWhatsAppChatAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    chat?: string;
    action: 'archive' | 'unarchive' | 'pin' | 'unpin' | 'mute_8h' | 'mute_1w' | 'unmute' | 'mark_read' | 'mark_unread';
    ctx?: CommandExecutionContext;
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now.' };
  }
  const target = await resolveChatAndMessageTarget(runtime, sock, {
    chat: params.chat,
    ctx: params.ctx,
  });
  if (!target.ok || !target.jid) {
    return { ok: false, summary: target.error || 'Chat not found.' };
  }
  const jid = target.jid;
  const lastArchived = Array.from(runtime.messageArchive.values())
    .reverse()
    .find((m) => m.remoteJid === jid);
  const lastMessages = lastArchived?.rawMsg?.key
    ? [
        {
          key: lastArchived.rawMsg.key,
          messageTimestamp: Number(lastArchived.rawMsg.messageTimestamp) || Math.floor(Date.now() / 1000),
        },
      ]
    : [];

  try {
    switch (params.action) {
      case 'archive':
        await sock.chatModify({ archive: true, lastMessages }, jid);
        return { ok: true, summary: `Archived chat ${target.label}.` };
      case 'unarchive':
        await sock.chatModify({ archive: false, lastMessages }, jid);
        return { ok: true, summary: `Unarchived chat ${target.label}.` };
      case 'pin':
        await sock.chatModify({ pin: true }, jid);
        return { ok: true, summary: `Pinned chat ${target.label}.` };
      case 'unpin':
        await sock.chatModify({ pin: false }, jid);
        return { ok: true, summary: `Unpinned chat ${target.label}.` };
      case 'mute_8h':
        await sock.chatModify({ mute: Date.now() + 8 * 3600 * 1000 }, jid);
        return { ok: true, summary: `Muted ${target.label} for 8 hours.` };
      case 'mute_1w':
        await sock.chatModify({ mute: Date.now() + 7 * 86400 * 1000 }, jid);
        return { ok: true, summary: `Muted ${target.label} for 1 week.` };
      case 'unmute':
        await sock.chatModify({ mute: null }, jid);
        return { ok: true, summary: `Unmuted ${target.label}.` };
      case 'mark_read':
        await sock.chatModify({ markRead: true, lastMessages }, jid);
        return { ok: true, summary: `Marked ${target.label} as read.` };
      case 'mark_unread':
        await sock.chatModify({ markRead: false, lastMessages }, jid);
        return { ok: true, summary: `Marked ${target.label} as unread.` };
    }
  } catch (err) {
    return {
      ok: false,
      summary: `Could not ${params.action} chat: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}

async function forwardWhatsAppMessageAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    fromChat?: string;
    messageId?: string;
    query?: string;
    toRecipient: string;
    toIsGroup?: boolean;
    caption?: string;
    ctx?: CommandExecutionContext;
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now.' };
  }
  const dest = await resolveWhatsAppRecipient(runtime, sock, params.toRecipient, {
    preferGroup: params.toIsGroup,
  });
  if (!dest.ok || !dest.jid) {
    return { ok: false, summary: dest.error || 'Destination contact or group not found.' };
  }

  const src = await resolveChatAndMessageTarget(runtime, sock, {
    chat: params.fromChat,
    messageId: params.messageId,
    query: params.query,
    ctx: params.ctx,
  });
  if (!src.archived) {
    return { ok: false, summary: `Could not find a message in ${src.label || 'that chat'} to forward.` };
  }

  const item = src.archived;
  if (item.downloadPromise) await item.downloadPromise.catch(() => {});

  try {
    let sent: WAMessage | undefined;
    if (item.mediaType !== 'text') {
      let buf: Buffer | null = null;
      let mimeType = item.mimeType || 'application/octet-stream';
      if (item.mediaId) {
        const read = readMediaBuffer(runtime.uid, item.mediaId);
        if (read) {
          buf = read.buffer;
          mimeType = read.mimeType;
        }
      } else if (item.rawMsg) {
        buf = await downloadBaileysBuffer(sock, item.rawMsg);
      }
      if (buf && buf.length > 0) {
        const cap = (params.caption || item.caption || item.textContent || '').trim() || undefined;
        const payload: AnyMessageContent =
          item.mediaType === 'sticker'
            ? { sticker: buf }
            : buildMediaPayload(buf, item.mediaType, mimeType, cap);
        sent = await sock.sendMessage(dest.jid, payload);
      }
    }

    if (!sent) {
      const textOut = (params.caption ? `${params.caption}\n\n` : '') + (item.textContent || item.caption || '');
      if (!textOut.trim()) {
        return { ok: false, summary: 'Selected message has no text or downloadable media to forward.' };
      }
      sent = await sock.sendMessage(dest.jid, { text: textOut.trim() });
    }
    if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
    recordOutgoingMessageInArchive(runtime, dest.jid, dest.label || dest.jid, sent, item.textContent || '[Forwarded]', item.mediaType, item.caption);
    return { ok: true, summary: `Forwarded ${item.mediaType} from ${item.senderName} to ${dest.label}.` };
  } catch (err) {
    return { ok: false, summary: `Forward failed: ${err instanceof Error ? err.message : 'Unknown error'}` };
  }
}

async function inspectAndReadChatMediaAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    chat?: string;
    messageId?: string;
    query?: string;
    prompt?: string;
    ctx?: CommandExecutionContext;
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!process.env.GEMINI_API_KEY) {
    return { ok: false, summary: 'GEMINI_API_KEY is not configured in Settings > Secrets.' };
  }

  let buffer: Buffer | null = null;
  let mimeType = 'image/jpeg';
  let mediaType: VaultMediaType = 'text';
  let fileNameHint = '';
  let senderLabel = '';

  // 1. Direct media attached to current message
  if (sock && params.ctx?.rawMsg?.message && (!params.chat || params.chat === 'current') && !params.messageId && !params.query) {
    const directDesc = detectMediaDescriptor(params.ctx.rawMsg.message);
    if (directDesc.mediaType !== 'text') {
      buffer = await downloadBaileysBuffer(sock, params.ctx.rawMsg);
      mimeType = directDesc.mimeType;
      mediaType = directDesc.mediaType;
      fileNameHint = directDesc.caption || '';
    } else {
      const ctxInfo = extractContextInfo(params.ctx.rawMsg.message);
      const qId = ctxInfo?.stanzaId;
      const archived = qId ? runtime.messageArchive.get(qId) : undefined;
      if (archived?.downloadPromise) await archived.downloadPromise.catch(() => {});
      if (archived?.mediaId) {
        const read = readMediaBuffer(runtime.uid, archived.mediaId);
        if (read) {
          buffer = read.buffer;
          mimeType = read.mimeType;
          mediaType = read.mediaType;
          senderLabel = archived.senderName;
        }
      }
      if (!buffer && ctxInfo?.quotedMessage) {
        const qDesc = detectMediaDescriptor(ctxInfo.quotedMessage);
        if (qDesc.mediaType !== 'text') {
          buffer = await downloadBaileysBuffer(sock, {
            key: { remoteJid: params.ctx.remoteJid || '', id: qId || makeId('med') },
            message: ctxInfo.quotedMessage,
          } as WAMessage);
          mimeType = qDesc.mimeType;
          mediaType = qDesc.mediaType;
          fileNameHint = qDesc.caption || '';
        }
      }
    }
  }

  // 2. Search archived messages in target/current chat (or specific messageId)
  if (!buffer && sock) {
    let targetJid = params.ctx?.remoteJid || '';
    if (params.chat && !['current', 'this', 'here', 'this chat'].includes(params.chat.trim().toLowerCase())) {
      const resolved = await resolveWhatsAppRecipient(runtime, sock, params.chat);
      if (resolved.ok && resolved.jid) targetJid = resolved.jid;
    }

    const candidates = Array.from(runtime.messageArchive.values())
      .reverse()
      .filter((m) => m.mediaType !== 'text' && (!targetJid || m.remoteJid === targetJid));

    const qLower = (params.query || '').trim().toLowerCase();
    const matched = params.messageId
      ? runtime.messageArchive.get(params.messageId)
      : qLower
        ? candidates.find(
            (m) =>
              m.mediaType.toLowerCase().includes(qLower) ||
              (m.senderName || '').toLowerCase().includes(qLower) ||
              (m.caption || '').toLowerCase().includes(qLower) ||
              (m.mimeType || '').toLowerCase().includes(qLower)
          ) || candidates[0]
        : candidates[0];

    if (matched) {
      if (matched.downloadPromise) await matched.downloadPromise.catch(() => {});
      if (matched.mediaId) {
        const read = readMediaBuffer(runtime.uid, matched.mediaId);
        if (read) {
          buffer = read.buffer;
          mimeType = read.mimeType;
          mediaType = read.mediaType;
          senderLabel = matched.senderName;
          fileNameHint = matched.caption || '';
        }
      } else if (matched.rawMsg) {
        buffer = await downloadBaileysBuffer(sock, matched.rawMsg);
        mimeType = matched.mimeType || 'application/octet-stream';
        mediaType = matched.mediaType;
        senderLabel = matched.senderName;
        fileNameHint = matched.caption || '';
      }
    }
  }

  if (!buffer || mediaType === 'text') {
    return {
      ok: false,
      summary: 'No image, sticker, voice note, video, or document was found to inspect in that chat.',
    };
  }

  if (buffer.length > 16 * 1024 * 1024) {
    return { ok: false, summary: 'Media file exceeds the 16 MB inspection limit.' };
  }

  const mediaQuota = consumeDailyAiQuota(runtime, 'media');
  if (!mediaQuota.allowed) {
    return {
      ok: false,
      summary: `Daily media AI limit reached (${mediaQuota.used}/${mediaQuota.limit}). Resets at ${mediaQuota.resetsAtUtc.slice(11, 16)} UTC.`,
    };
  }

  let cleanMime = mimeType.split(';')[0].trim().toLowerCase();
  // Convert WebP stickers to PNG so Gemini inspects every sticker reliably
  if (mediaType === 'sticker' || cleanMime === 'image/webp') {
    const pngBuf = await convertStickerToPngBuffer(buffer);
    if (pngBuf !== buffer) {
      buffer = pngBuf;
      cleanMime = 'image/png';
    }
  }

  const question =
    (params.prompt || '').trim() ||
    (mediaType === 'audio'
      ? 'Transcribe this audio/voice note word-for-word, then give a brief summary.'
      : mediaType === 'sticker'
        ? 'Describe this WhatsApp sticker clearly and read any text written inside it.'
        : mediaType === 'document'
          ? 'Read this document thoroughly, extract its key contents/text, and summarize it clearly.'
          : 'Describe clearly what is shown or spoken in this media and read any visible text accurately.');

  const auditCallback = (ev: { category: AuditCategory; summary: string; modelUsed?: string; retries?: number; details?: string }) =>
    recordAuditEvent(runtime, ev.category, 'media-inspect', ev.summary, {
      modelUsed: ev.modelUsed,
      retries: ev.retries,
      details: ev.details,
    });

  try {
    if (mediaType === 'document') {
      const extracted = extractDocumentContent(buffer, cleanMime, fileNameHint);
      if (!extracted.supported) {
        return {
          ok: false,
          summary: extracted.note || `Unsupported document format (${cleanMime}).`,
        };
      }

      if (extracted.kind !== 'pdf' && extracted.text) {
        const chunks = extracted.chunks.length > 0 ? extracted.chunks : [extracted.text.slice(0, 12000)];
        if (chunks.length === 1) {
          const resp = await callGeminiWithResilience({
            primaryModel: 'gemini-3.5-flash-lite',
            fallbackModels: ['gemini-4-hydrogen', 'gemini-3.5-flash'],
            contents: `${question}\n\nDocument (${fileNameHint || extracted.kind}, ${extracted.wordCount} words):\n${chunks[0]}`,
            systemInstruction:
              `You are X-Corp AI (created by ${BOT_CREATOR_NAME}) analyzing extracted document text for the WhatsApp account owner. Answer accurately based strictly on the document and never invent unsupported details.`,
            thinkingLevel: ThinkingLevel.MEDIUM,
            temperature: 0.2,
            contextTag: 'doc-inspect',
            timeoutMs: 28000,
            onAudit: auditCallback,
          });
          const out = resp.text.trim();
          if (!out) return { ok: false, summary: 'Could not summarize that document.' };
          return {
            ok: true,
            summary: `${senderLabel ? `[From ${senderLabel}] ` : ''}${out}`,
          };
        }

        // Multi-chunk synthesis for larger documents
        const partSummaries: string[] = [];
        for (let i = 0; i < Math.min(chunks.length, 4); i++) {
          const partial = await callGeminiWithResilience({
            primaryModel: 'gemini-3.5-flash-lite',
            fallbackModels: ['gemini-4-hydrogen', 'gemini-3.5-flash'],
            contents: `Section ${i + 1}/${Math.min(chunks.length, 4)} of "${fileNameHint || extracted.kind}". Extract key points relevant to: "${question}"\n\n${chunks[i]}`,
            systemInstruction: 'Extract concise bullet points strictly grounded in this document section.',
            thinkingLevel: ThinkingLevel.MEDIUM,
            temperature: 0.2,
            contextTag: 'doc-chunk',
            timeoutMs: 24000,
            onAudit: auditCallback,
          });
          if (partial.text.trim()) partSummaries.push(partial.text.trim());
        }
        const merged = await callGeminiWithResilience({
          primaryModel: 'gemini-3.5-flash-lite',
          fallbackModels: ['gemini-4-hydrogen', 'gemini-3.5-flash'],
          contents: `${question}\n\nCombine these extracted section notes into a cohesive WhatsApp-friendly answer:\n\n${partSummaries.join('\n\n---\n\n')}`,
          systemInstruction: 'Synthesize these section notes cleanly without inventing details.',
          thinkingLevel: ThinkingLevel.MEDIUM,
          temperature: 0.2,
          contextTag: 'doc-merge',
          timeoutMs: 24000,
          onAudit: auditCallback,
        });
        const out = merged.text.trim();
        if (!out) return { ok: false, summary: 'Could not summarize multi-part document.' };
        return {
          ok: true,
          summary: `${senderLabel ? `[From ${senderLabel}] ` : ''}${out}`,
        };
      }
    }

    const contentsPayload = {
      parts: [
        { inlineData: { mimeType: cleanMime || 'application/octet-stream', data: buffer.toString('base64') } },
        { text: question },
      ],
    };

    const resp = await callGeminiWithResilience({
      primaryModel: 'gemini-3.5-flash-lite',
      fallbackModels: ['gemini-4-hydrogen', 'gemini-3.5-flash'],
      contents: contentsPayload,
      systemInstruction:
        `You are X-Corp AI (created by ${BOT_CREATOR_NAME}) inspecting WhatsApp media (sticker, photo, voice note, video, or PDF document) for the account owner. Be strictly accurate, read text verbatim where present, and never guess unclear details.`,
      thinkingLevel: ThinkingLevel.MEDIUM,
      temperature: 0.2,
      contextTag: 'media-inspect',
      timeoutMs: 28000,
      onAudit: auditCallback,
    });
    const out = resp.text.trim();
    if (!out) return { ok: false, summary: 'Could not extract readable content from that media.' };
    return {
      ok: true,
      summary: `${senderLabel ? `[From ${senderLabel}] ` : ''}${out}`,
    };
  } catch (err) {
    const readable = formatReadableAiError(err);
    return {
      ok: false,
      summary: `Could not read ${mediaType}: ${readable}`,
    };
  }
}

async function runLiveWebSearchAction(queryOrUrl: string): Promise<{ ok: boolean; summary: string }> {
  if (!process.env.GEMINI_API_KEY) {
    return { ok: false, summary: 'GEMINI_API_KEY is not configured in Settings > Secrets.' };
  }
  const clean = queryOrUrl.trim();
  if (!clean) return { ok: false, summary: 'Please provide a search query or URL.' };

  const hasUrl = /https?:\/\/\S+/i.test(clean);
  const searchTools = hasUrl ? [{ urlContext: {} }] : [{ googleSearch: {} }];
  const nowDate = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  try {
    let resp: GeminiResilientResult;
    try {
      resp = await callGeminiWithResilience({
        primaryModel: 'gemini-3.5-flash-lite',
        fallbackModels: [],
        contents: clean,
        tools: searchTools,
        thinkingLevel: ThinkingLevel.MEDIUM,
        temperature: 0.2,
        maxRetriesPerModel: 0,
        fastFailOnToolError: true,
        systemInstruction:
          `${BOT_IDENTITY_DIRECTIVE}\nToday is ${nowDate}. Provide accurate, verified answers based strictly on live Google Search or webpage context. Never fabricate dates, scores, prices, or links. Format cleanly for WhatsApp reading.`,
        contextTag: 'web-search',
        timeoutMs: 22000,
      });
    } catch {
      // If search grounding hits quota rate-limit or error, gracefully answer using reasoned generative intelligence
      resp = await callGeminiWithResilience({
        primaryModel: 'gemini-3.5-flash-lite',
        fallbackModels: ['gemini-4-hydrogen', 'gemini-3.5-flash'],
        contents: clean,
        thinkingLevel: ThinkingLevel.MEDIUM,
        temperature: 0.2,
        systemInstruction:
          `${BOT_IDENTITY_DIRECTIVE}\nToday is ${nowDate}. Answer accurately using verified knowledge only. If the question requires live real-time prices, breaking news, or post-cutoff data you cannot confirm without live web search, say so clearly instead of guessing. Format cleanly for WhatsApp reading.`,
        contextTag: 'web-search-knowledge',
        timeoutMs: 25000,
      });
    }

    const text = resp.text.trim();
    const chunks = resp.response?.candidates?.[0]?.groundingMetadata?.groundingChunks as
      | Array<{ web?: { uri?: string; title?: string } }>
      | undefined;
    const links = (chunks ?? [])
      .map((c) => c.web)
      .filter((w): w is { uri: string; title?: string } => Boolean(w?.uri))
      .slice(0, 3);
    const sourcesBlock =
      links.length > 0
        ? `\n\n*Sources:*\n${links.map((l) => `• ${l.title ? `${l.title}: ` : ''}${l.uri}`).join('\n')}`
        : '';
    return {
      ok: true,
      summary: `${text || 'No results found.'}${sourcesBlock}`.trim(),
    };
  } catch (err) {
    const readable = formatReadableAiError(err);
    return {
      ok: false,
      summary: `Web search failed: ${readable}`,
    };
  }
}

async function sendLocationAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    recipient: string;
    placeName?: string;
    latitude?: number;
    longitude?: number;
    isGroup?: boolean;
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now.' };
  }
  const dest = await resolveWhatsAppRecipient(runtime, sock, params.recipient, {
    preferGroup: params.isGroup,
  });
  if (!dest.ok || !dest.jid) {
    return { ok: false, summary: dest.error || 'Recipient not found.' };
  }

  let lat = params.latitude;
  let lng = params.longitude;
  let displayName = params.placeName?.trim() || 'Shared Location';

  if ((lat === undefined || lng === undefined) && params.placeName?.trim()) {
    try {
      const geoRes = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(params.placeName.trim())}&count=1&language=en&format=json`,
        { signal: AbortSignal.timeout(6000) }
      );
      const geo = (await geoRes.json()) as {
        results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
      };
      const first = geo.results?.[0];
      if (first) {
        lat = first.latitude;
        lng = first.longitude;
        displayName = `${first.name}${first.country ? `, ${first.country}` : ''}`;
      }
    } catch {
      // ignore geocode error
    }
  }

  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, summary: `Could not resolve coordinates for "${params.placeName || 'location'}".` };
  }

  try {
    const sent = await sock.sendMessage(dest.jid, {
      location: {
        degreesLatitude: lat,
        degreesLongitude: lng,
        name: displayName,
        address: displayName,
      },
    });
    if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
    return { ok: true, summary: `Sent WhatsApp location pin (${displayName}) to ${dest.label}.` };
  } catch (err) {
    return { ok: false, summary: `Failed to send location: ${err instanceof Error ? err.message : 'Unknown error'}` };
  }
}

async function sendContactCardAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    toRecipient: string;
    contactQuery: string;
    isGroup?: boolean;
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now.' };
  }
  const dest = await resolveWhatsAppRecipient(runtime, sock, params.toRecipient, {
    preferGroup: params.isGroup,
  });
  if (!dest.ok || !dest.jid) {
    return { ok: false, summary: dest.error || 'Destination chat not found.' };
  }
  const shared = await resolveWhatsAppRecipient(runtime, sock, params.contactQuery, { preferGroup: false });
  if (!shared.ok || !shared.jid || shared.jid.endsWith('@g.us')) {
    return { ok: false, summary: shared.error || `Could not find individual contact "${params.contactQuery}".` };
  }
  const phone = normalizePhone(shared.jid.split('@')[0]);
  const cleanName = (shared.label || `+${phone}`).replace(/\s*\(\+?\d+\)$/, '').trim() || `+${phone}`;
  const vcard = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${cleanName}`,
    `TEL;type=CELL;type=VOICE;waid=${phone}:+${phone}`,
    'END:VCARD',
  ].join('\n');

  try {
    const sent = await sock.sendMessage(dest.jid, {
      contacts: {
        displayName: cleanName,
        contacts: [{ vcard }],
      },
    });
    if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
    return { ok: true, summary: `Sent contact card for ${cleanName} (+${phone}) to ${dest.label}.` };
  } catch (err) {
    return { ok: false, summary: `Failed to send contact card: ${err instanceof Error ? err.message : 'Unknown error'}` };
  }
}

async function manageWhatsAppGroupAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    action:
      | 'create'
      | 'add_member'
      | 'remove_member'
      | 'promote_member'
      | 'demote_member'
      | 'rename'
      | 'set_description'
      | 'lock'
      | 'unlock'
      | 'get_invite_link'
      | 'revoke_invite_link'
      | 'join'
      | 'leave';
    group?: string;
    value?: string;
    members?: string[];
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now.' };
  }

  const resolveMemberJids = async (queries: string[]): Promise<string[]> => {
    const out: string[] = [];
    for (const q of queries) {
      const r = await resolveWhatsAppRecipient(runtime, sock, q, { preferGroup: false });
      if (r.ok && r.jid && !r.jid.endsWith('@g.us')) {
        out.push(r.jid);
      }
    }
    return Array.from(new Set(out));
  };

  try {
    if (params.action === 'create') {
      const title = (params.value || params.group || 'New Group').trim().slice(0, 100);
      const memberJids = await resolveMemberJids(params.members ?? []);
      if (memberJids.length === 0) {
        return { ok: false, summary: 'Provide at least one contact name or phone number to create a group.' };
      }
      const created = await sock.groupCreate(title, memberJids);
      return {
        ok: true,
        summary: `Created WhatsApp group "${created.subject || title}" with ${memberJids.length} participant(s).`,
      };
    }

    if (params.action === 'join') {
      const rawLink = (params.value || params.group || '').trim();
      const match = rawLink.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
      const code = match ? match[1] : rawLink.replace(/^https?:\/\//i, '').trim();
      if (!code) return { ok: false, summary: 'Provide a valid WhatsApp group invite link or code.' };
      const joinedJid = await sock.groupAcceptInvite(code);
      return { ok: true, summary: `Joined WhatsApp group${joinedJid ? ` (${joinedJid})` : ''}.` };
    }

    const groupRes = await resolveWhatsAppRecipient(runtime, sock, params.group || '', { preferGroup: true });
    if (!groupRes.ok || !groupRes.jid || !groupRes.jid.endsWith('@g.us')) {
      return { ok: false, summary: groupRes.error || 'Target WhatsApp group not found.' };
    }
    const gJid = groupRes.jid;

    if (params.action === 'leave') {
      await sock.groupLeave(gJid);
      return { ok: true, summary: `Left ${groupRes.label}.` };
    }
    if (params.action === 'get_invite_link') {
      const code = await sock.groupInviteCode(gJid);
      return { ok: true, summary: `Invite link for ${groupRes.label}: https://chat.whatsapp.com/${code}` };
    }
    if (params.action === 'revoke_invite_link') {
      const code = await sock.groupRevokeInvite(gJid);
      return { ok: true, summary: `Reset invite link for ${groupRes.label}: https://chat.whatsapp.com/${code}` };
    }
    if (params.action === 'lock') {
      await sock.groupSettingUpdate(gJid, 'announcement');
      return { ok: true, summary: `Locked ${groupRes.label} (only admins can message).` };
    }
    if (params.action === 'unlock') {
      await sock.groupSettingUpdate(gJid, 'not_announcement');
      return { ok: true, summary: `Unlocked ${groupRes.label} (all members can message).` };
    }
    if (params.action === 'rename') {
      if (!params.value?.trim()) return { ok: false, summary: 'Provide the new group name.' };
      await sock.groupUpdateSubject(gJid, params.value.trim().slice(0, 100));
      return { ok: true, summary: `Renamed ${groupRes.label} to "${params.value.trim().slice(0, 100)}".` };
    }
    if (params.action === 'set_description') {
      await sock.groupUpdateDescription(gJid, (params.value || '').trim());
      return { ok: true, summary: `Updated description for ${groupRes.label}.` };
    }

    const targets = await resolveMemberJids([
      ...(params.members ?? []),
      ...(params.value ? [params.value] : []),
    ]);
    if (targets.length === 0) {
      return { ok: false, summary: 'Could not resolve the contact/phone number for this group action.' };
    }
    const opMap = {
      add_member: 'add',
      remove_member: 'remove',
      promote_member: 'promote',
      demote_member: 'demote',
    } as const;
    await sock.groupParticipantsUpdate(gJid, targets, opMap[params.action]);
    return { ok: true, summary: `Executed ${params.action} for ${targets.length} contact(s) in ${groupRes.label}.` };
  } catch (err) {
    return {
      ok: false,
      summary: `Group action failed: ${err instanceof Error ? err.message : 'Admin permission may be required'}`,
    };
  }
}

async function manageWhatsAppAccountAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    action: 'check_number' | 'block' | 'unblock' | 'get_profile_pic' | 'get_bio' | 'set_bio' | 'set_name';
    target?: string;
    value?: string;
    replyToJid?: string;
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now.' };
  }
  try {
    if (params.action === 'set_bio') {
      const bio = (params.value || params.target || '').trim();
      if (!bio) return { ok: false, summary: 'Provide the About/bio text to set.' };
      await sock.updateProfileStatus(bio.slice(0, 139));
      return { ok: true, summary: `Updated your WhatsApp About bio to: "${bio.slice(0, 139)}"` };
    }
    if (params.action === 'set_name') {
      const name = (params.value || params.target || '').trim();
      if (!name) return { ok: false, summary: 'Provide the new display name to set.' };
      await sock.updateProfileName(name.slice(0, 50));
      runtime.accountName = name.slice(0, 50);
      return { ok: true, summary: `Updated your WhatsApp profile display name to: "${name.slice(0, 50)}"` };
    }
    if (params.action === 'check_number') {
      const digits = normalizePhone(params.target || params.value);
      if (digits.length < 7 || digits.length > 15) {
        return { ok: false, summary: 'Provide a valid phone number with country code.' };
      }
      const res = await sock.onWhatsApp(`${digits}@s.whatsapp.net`);
      const match = res?.[0];
      return {
        ok: true,
        summary: match?.exists
          ? `+${digits} is on WhatsApp (JID: ${match.jid}).`
          : `+${digits} is NOT registered on WhatsApp.`,
      };
    }

    const resolved = await resolveWhatsAppRecipient(runtime, sock, params.target || '');
    if (!resolved.ok || !resolved.jid) {
      return { ok: false, summary: resolved.error || 'Target contact/group not found.' };
    }

    if (params.action === 'block' || params.action === 'unblock') {
      if (resolved.jid.endsWith('@g.us')) {
        return { ok: false, summary: 'Cannot block/unblock a group — specify an individual contact or phone number.' };
      }
      await sock.updateBlockStatus(resolved.jid, params.action);
      return { ok: true, summary: `${params.action === 'block' ? 'Blocked' : 'Unblocked'} ${resolved.label}.` };
    }
    if (params.action === 'get_bio') {
      const statusRes = await sock.fetchStatus(resolved.jid).catch(() => undefined);
      const bio = (statusRes?.[0] as { status?: string } | undefined)?.status;
      return {
        ok: true,
        summary: bio ? `${resolved.label}'s About bio: "${bio}"` : `No About bio visible for ${resolved.label} (privacy hidden or empty).`,
      };
    }
    if (params.action === 'get_profile_pic') {
      const url = await sock.profilePictureUrl(resolved.jid, 'image').catch(() => '');
      if (!url) return { ok: false, summary: `Profile photo for ${resolved.label} is hidden or unavailable.` };
      if (params.replyToJid) {
        const imgRes = await fetch(url);
        if (imgRes.ok) {
          const buf = Buffer.from(await imgRes.arrayBuffer());
          await sendMediaOrTextToJid(runtime, sock, params.replyToJid, {
            image: buf,
            caption: `🖼️ Profile photo for ${resolved.label}`,
          });
        }
      }
      return { ok: true, summary: `Fetched profile photo for ${resolved.label}.` };
    }
    return { ok: false, summary: 'Unsupported account action.' };
  } catch (err) {
    return { ok: false, summary: `Action failed: ${err instanceof Error ? err.message : 'Unknown error'}` };
  }
}

async function postWhatsAppStatusAction(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  params: {
    text?: string;
    backgroundColor?: string;
    rawMsg?: WAMessage;
    remoteJid?: string;
    mediaBuffer?: Buffer;
    mediaType?: VaultMediaType;
    mimeType?: string;
    vaultMediaId?: string;
    privacyMode?: StatusPrivacyMode;
    privacyContacts?: string[];
  }
): Promise<{ ok: boolean; summary: string }> {
  if (!sock || runtime.status !== 'connected') {
    return { ok: false, summary: 'WhatsApp is not linked right now. Link your WhatsApp first.' };
  }
  const { jids: statusJidList, appliedMode, matchedLabels } = await collectStatusRecipientJids(
    runtime,
    sock,
    {
      privacyMode: params.privacyMode,
      privacyContacts: params.privacyContacts,
    }
  );
  if (appliedMode === 'only_share_with' && matchedLabels.length === 0) {
    return {
      ok: false,
      summary: 'No matching contacts found for "Only share with...". Specify valid contact names or phone numbers.',
    };
  }
  const privacyNote =
    appliedMode === 'only_share_with'
      ? `only shared with ${matchedLabels.join(', ')}`
      : appliedMode === 'exclude_contacts' && matchedLabels.length > 0
        ? `shared with ${statusJidList.length} contacts (except: ${matchedLabels.join(', ')})`
        : `shared with ${statusJidList.length} contacts`;

  const text = (params.text || '').trim();

  let mediaBuffer: Buffer | null = params.mediaBuffer ?? null;
  let mediaType: VaultMediaType = params.mediaType ?? 'text';
  let mimeType = params.mimeType ?? (mediaType === 'image' ? 'image/jpeg' : mediaType === 'video' ? 'video/mp4' : 'text/plain');

  // 1. Explicit Vault mediaId
  if (!mediaBuffer && params.vaultMediaId) {
    const read = readMediaBuffer(runtime.uid, params.vaultMediaId);
    if (read && (read.mediaType === 'image' || read.mediaType === 'video')) {
      mediaBuffer = read.buffer;
      mediaType = read.mediaType;
      mimeType = read.mimeType;
    }
  }

  // 2. Direct attachment or quoted attachment on current WhatsApp message
  if (!mediaBuffer && params.rawMsg?.message) {
    const directDesc = detectMediaDescriptor(params.rawMsg.message);
    if (directDesc.mediaType === 'image' || directDesc.mediaType === 'video') {
      mediaBuffer = await downloadBaileysBuffer(sock, params.rawMsg);
      mediaType = directDesc.mediaType;
      mimeType = directDesc.mimeType;
    } else {
      const ctxInfo = extractContextInfo(params.rawMsg.message);
      const qId = ctxInfo?.stanzaId;
      const archived = qId ? runtime.messageArchive.get(qId) : undefined;
      if (archived?.downloadPromise) await archived.downloadPromise.catch(() => {});
      if (archived?.mediaId && (archived.mediaType === 'image' || archived.mediaType === 'video')) {
        const read = readMediaBuffer(runtime.uid, archived.mediaId);
        if (read) {
          mediaBuffer = read.buffer;
          mediaType = read.mediaType;
          mimeType = read.mimeType;
        }
      } else if (ctxInfo?.quotedMessage) {
        const qDesc = detectMediaDescriptor(ctxInfo.quotedMessage);
        if (qDesc.mediaType === 'image' || qDesc.mediaType === 'video') {
          mediaBuffer = await downloadBaileysBuffer(sock, {
            key: { remoteJid: params.rawMsg.key.remoteJid || '', id: qId || makeId('stpost') },
            message: ctxInfo.quotedMessage,
          } as WAMessage);
          mediaType = qDesc.mediaType;
          mimeType = qDesc.mimeType;
        }
      }
    }
  }

  // 3. Most recent image/video sent in this same chat (e.g. owner sends a photo/video, then tells bot to upload it)
  if (!mediaBuffer) {
    const chatJid = params.remoteJid || params.rawMsg?.key.remoteJid || '';
    const recentMedia = Array.from(runtime.messageArchive.values())
      .reverse()
      .find(
        (m) =>
          (!chatJid || m.remoteJid === chatJid) &&
          (m.mediaType === 'image' || m.mediaType === 'video')
      );
    if (recentMedia) {
      if (recentMedia.downloadPromise) await recentMedia.downloadPromise.catch(() => {});
      if (recentMedia.mediaId) {
        const read = readMediaBuffer(runtime.uid, recentMedia.mediaId);
        if (read && (read.mediaType === 'image' || read.mediaType === 'video')) {
          mediaBuffer = read.buffer;
          mediaType = read.mediaType;
          mimeType = read.mimeType;
        }
      } else if (recentMedia.rawMsg) {
        mediaBuffer = await downloadBaileysBuffer(sock, recentMedia.rawMsg);
        mediaType = recentMedia.mediaType;
        mimeType = recentMedia.mimeType || mimeType;
      }
    }
  }

  try {
    if (mediaBuffer && (mediaType === 'image' || mediaType === 'video')) {
      if (mediaType === 'video') {
        mediaBuffer = await normalizeVideoBufferForStatus(mediaBuffer, mimeType);
        mimeType = 'video/mp4';
      }
      const payload: AnyMessageContent =
        mediaType === 'image'
          ? {
              image: mediaBuffer,
              mimetype: mimeType.startsWith('image/') ? mimeType : 'image/jpeg',
              ...(text ? { caption: text.slice(0, 700) } : {}),
            }
          : {
              video: mediaBuffer,
              mimetype: 'video/mp4',
              ...(text ? { caption: text.slice(0, 700) } : {}),
            };
      const sent = await sock.sendMessage('status@broadcast', payload, {
        statusJidList,
        mediaUploadTimeoutMs: 60000,
      });
      recordOutgoingMessageInArchive(runtime, 'status@broadcast', 'My Status', sent, text || `[Status ${mediaType}]`, mediaType, text);
      if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
      return {
        ok: true,
        summary: `Uploaded ${mediaType} to your WhatsApp Status${text ? ` with caption "${text}"` : ''} (${privacyNote}).`,
      };
    }

    if (!text) {
      return {
        ok: false,
        summary: 'Send or attach a picture/video (or reply to one), or provide status text to post to your WhatsApp Status.',
      };
    }

    const bgHex =
      params.backgroundColor && /^#[0-9a-fA-F]{6}$/.test(params.backgroundColor)
        ? params.backgroundColor
        : '#0D9488';

    const sent = await sock.sendMessage(
      'status@broadcast',
      {
        text: text.slice(0, 700),
      },
      {
        statusJidList,
        backgroundColor: bgHex,
        font: 1,
      }
    );
    recordOutgoingMessageInArchive(runtime, 'status@broadcast', 'My Status', sent, text.slice(0, 700), 'text');
    if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
    return {
      ok: true,
      summary: `Posted text WhatsApp Status: "${text.slice(0, 120)}" (${privacyNote}).`,
    };
  } catch (err) {
    return {
      ok: false,
      summary: `Failed to post WhatsApp Status: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}

const OWNER_ASSISTANT_TOOLS: FunctionDeclaration[] = [
  {
    name: 'list_contacts',
    description:
      'Search saved and WhatsApp-synced individual contacts by name or phone number.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Optional name or partial phone number to search for.',
        },
      },
    },
  },
  {
    name: 'list_chats',
    description:
      'List recent 1-on-1 personal DM chats and WhatsApp group chats with their names, chat IDs, and latest message previews.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Optional contact or group name filter.',
        },
        only_dms: {
          type: Type.BOOLEAN,
          description: 'Optional filter for 1-on-1 direct message chats only.',
        },
        only_groups: {
          type: Type.BOOLEAN,
          description: 'Optional filter for group chats only.',
        },
      },
    },
  },
  {
    name: 'list_groups',
    description:
      'List joined WhatsApp group chats with their exact group names and JIDs.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Optional group name filter.',
        },
      },
    },
  },
  {
    name: 'get_chat_messages',
    description:
      'Read recent message history from ANY WhatsApp chat — works for BOTH 1-on-1 personal DM chats and Group chats! Shows message IDs, sender, media type (text, image, sticker, audio, video, document), and message text.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        chat: {
          type: Type.STRING,
          description: 'Contact name, phone number, group name, or JID (or "current" for this chat).',
        },
        limit: {
          type: Type.NUMBER,
          description: 'How many recent messages to return (default 20, max 40).',
        },
      },
      required: ['chat'],
    },
  },
  {
    name: 'get_group_recent_messages',
    description:
      'Fetch recent messages sent in a specific WhatsApp group so you can see who said what or find the right message to reply to.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        group: {
          type: Type.STRING,
          description: 'Group name or group JID.',
        },
      },
      required: ['group'],
    },
  },
  {
    name: 'read_chat_media',
    description:
      'Inspect, read, or transcribe any sticker, photo/image, voice note/audio, video, or PDF/text document in the current chat or any DM/group chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        chat: {
          type: Type.STRING,
          description: 'Contact name, group name, phone number, or "current" for this Self-Chat (default: current).',
        },
        message_id: {
          type: Type.STRING,
          description: 'Optional exact message ID from get_chat_messages.',
        },
        query: {
          type: Type.STRING,
          description: 'Optional media type or sender filter (e.g. "sticker", "audio", "pdf", "John").',
        },
        prompt: {
          type: Type.STRING,
          description: 'What to answer, transcribe, or extract from the media.',
        },
      },
    },
  },
  {
    name: 'send_whatsapp_message',
    description:
      'Send an exact WhatsApp text, voice note, or reaction GIF message to any contact or group chat, optionally quote-replying to a specific message.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recipient: {
          type: Type.STRING,
          description: 'Contact name, group name, group JID, or full phone number with country code.',
        },
        message: {
          type: Type.STRING,
          description: 'The EXACT verbatim message text the owner wants sent. Never paraphrase or rewrite the owner’s words unless asked.',
        },
        is_group: {
          type: Type.BOOLEAN,
          description: 'Set true when sending or replying inside a WhatsApp group chat.',
        },
        reply_to_sender_or_text: {
          type: Type.STRING,
          description: 'Optional sender name or snippet of the message to quote-reply to in that chat.',
        },
        reply_to_message_id: {
          type: Type.STRING,
          description: 'Optional exact message ID from get_chat_messages to quote-reply to.',
        },
        gif_reaction: {
          type: Type.STRING,
          description: 'Optional animated GIF tag (e.g. hug, dance, celebrate, laugh) to attach with the message.',
        },
        as_voice_note: {
          type: Type.BOOLEAN,
          description: 'Set true to send the message as a WhatsApp voice note (PTT audio) instead of text.',
        },
        mention_all: {
          type: Type.BOOLEAN,
          description: 'Set true in a group chat to silently mention/notify all members.',
        },
      },
      required: ['recipient', 'message'],
    },
  },
  {
    name: 'forward_whatsapp_message',
    description:
      'Forward or copy a message or media item (photo, video, sticker, voice note, document) from one chat to another contact or group.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        from_chat: {
          type: Type.STRING,
          description: 'Source chat name, phone, group, or "current" (default: current).',
        },
        message_id: {
          type: Type.STRING,
          description: 'Optional message ID from get_chat_messages.',
        },
        query: {
          type: Type.STRING,
          description: 'Optional snippet, sender, or media type to locate the message.',
        },
        to_recipient: {
          type: Type.STRING,
          description: 'Destination contact name, phone number, or group name.',
        },
        to_is_group: {
          type: Type.BOOLEAN,
          description: 'Set true if destination is a group chat.',
        },
        caption: {
          type: Type.STRING,
          description: 'Optional caption or note to include.',
        },
      },
      required: ['to_recipient'],
    },
  },
  {
    name: 'delete_whatsapp_message',
    description:
      'Delete / unsend an already-sent WhatsApp message (for everyone or for me only) in any DM chat, group chat, or status@broadcast.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        chat: {
          type: Type.STRING,
          description: 'Contact name, group name, "status@broadcast", or "current" (default: current).',
        },
        message_id: {
          type: Type.STRING,
          description: 'Optional exact message ID from get_chat_messages.',
        },
        query: {
          type: Type.STRING,
          description: 'Optional text snippet or sender to match the message to delete (defaults to latest sent message in that chat).',
        },
        for_me_only: {
          type: Type.BOOLEAN,
          description: 'Set true to delete only from owner device instead of unsending for everyone.',
        },
      },
    },
  },
  {
    name: 'edit_whatsapp_message',
    description:
      'Edit an already-sent text message in any WhatsApp DM or group chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        chat: {
          type: Type.STRING,
          description: 'Contact name, group name, or "current" (default: current).',
        },
        new_text: {
          type: Type.STRING,
          description: 'The updated message text.',
        },
        message_id: {
          type: Type.STRING,
          description: 'Optional message ID from get_chat_messages.',
        },
        query: {
          type: Type.STRING,
          description: 'Optional snippet of the original message to edit (defaults to latest sent message).',
        },
      },
      required: ['new_text'],
    },
  },
  {
    name: 'react_whatsapp_message',
    description:
      'React with an emoji (e.g. ❤️, 😂, 🔥, 👍) or remove reaction ("") on any message in a DM or group chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        chat: {
          type: Type.STRING,
          description: 'Contact name, group name, or "current".',
        },
        emoji: {
          type: Type.STRING,
          description: 'Single emoji reaction, or empty string "" to remove reaction.',
        },
        message_id: {
          type: Type.STRING,
          description: 'Optional message ID.',
        },
        query: {
          type: Type.STRING,
          description: 'Optional sender or text snippet of the target message.',
        },
      },
      required: ['emoji'],
    },
  },
  {
    name: 'manage_whatsapp_chat',
    description:
      'Archive/unarchive, pin/unpin, mute/unmute, or mark read/unread any DM or group chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        chat: {
          type: Type.STRING,
          description: 'Contact name, phone number, group name, or JID.',
        },
        action: {
          type: Type.STRING,
          description: 'One of: archive, unarchive, pin, unpin, mute_8h, mute_1w, unmute, mark_read, mark_unread.',
        },
      },
      required: ['chat', 'action'],
    },
  },
  {
    name: 'post_whatsapp_status',
    description:
      'Post a WhatsApp Status (text, picture, or video) with full WhatsApp privacy control (all_contacts, only_share_with, or exclude_contacts).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: {
          type: Type.STRING,
          description: 'Status text, or optional caption if uploading a picture/video.',
        },
        background_color: {
          type: Type.STRING,
          description: 'Optional 6-digit hex background color like #0D9488 for text status.',
        },
        privacy_mode: {
          type: Type.STRING,
          description: 'Status audience: "all_contacts", "only_share_with", or "exclude_contacts" (My contacts except...).',
        },
        privacy_contacts: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'List of contact names or phone numbers to include (for only_share_with) or exclude (for exclude_contacts).',
        },
      },
    },
  },
  {
    name: 'list_recent_statuses',
    description:
      'List recent WhatsApp Status updates posted by your contacts.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Optional contact name filter.',
        },
      },
    },
  },
  {
    name: 'reply_to_status',
    description:
      'Send a reply directly to a contact’s WhatsApp Status update.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        contact: {
          type: Type.STRING,
          description: 'Contact name or phone number whose status to reply to.',
        },
        message: {
          type: Type.STRING,
          description: 'Exact reply text.',
        },
      },
      required: ['contact', 'message'],
    },
  },
  {
    name: 'send_whatsapp_poll',
    description:
      'Create and send a live interactive WhatsApp poll to any contact or group chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recipient: {
          type: Type.STRING,
          description: 'Contact name, group name, or "current" (default: current).',
        },
        question: {
          type: Type.STRING,
          description: 'Poll question.',
        },
        options: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2 to 12 poll option choices.',
        },
        is_group: {
          type: Type.BOOLEAN,
          description: 'Set true for group chat.',
        },
      },
      required: ['question', 'options'],
    },
  },
  {
    name: 'send_whatsapp_location',
    description:
      'Send a WhatsApp map location pin to any contact or group chat by place name or latitude/longitude.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recipient: {
          type: Type.STRING,
          description: 'Contact name, group name, or "current".',
        },
        place_name: {
          type: Type.STRING,
          description: 'Place or city name to geocode and pin (e.g. "Victoria Island Lagos").',
        },
        latitude: { type: Type.NUMBER, description: 'Optional explicit latitude.' },
        longitude: { type: Type.NUMBER, description: 'Optional explicit longitude.' },
        is_group: { type: Type.BOOLEAN, description: 'Set true for group chat.' },
      },
      required: ['recipient'],
    },
  },
  {
    name: 'send_whatsapp_contact',
    description:
      'Share a real WhatsApp contact card (vCard) of a saved contact or phone number to any chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        to_recipient: {
          type: Type.STRING,
          description: 'Chat/contact/group receiving the contact card.',
        },
        contact_to_share: {
          type: Type.STRING,
          description: 'Name or phone number of the person whose contact card you want to share.',
        },
        to_is_group: { type: Type.BOOLEAN, description: 'Set true if destination is a group.' },
      },
      required: ['to_recipient', 'contact_to_share'],
    },
  },
  {
    name: 'manage_whatsapp_group',
    description:
      'Perform native WhatsApp group management: create group, add/remove/promote/demote members, rename, update description, lock/unlock, get/revoke invite link, join via link, or leave group.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: create, add_member, remove_member, promote_member, demote_member, rename, set_description, lock, unlock, get_invite_link, revoke_invite_link, join, leave.',
        },
        group: { type: Type.STRING, description: 'Group name or JID (or new title when creating).' },
        value: { type: Type.STRING, description: 'New title, description, member name/phone, or invite URL.' },
        members: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Contact names or phone numbers (for create/add/remove/promote/demote).',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_whatsapp_account',
    description:
      'Check if a phone number is on WhatsApp, block/unblock a contact, fetch a user profile picture or About bio, or update the owner’s own WhatsApp display name or About bio.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: check_number, block, unblock, get_profile_pic, get_bio, set_bio, set_name.',
        },
        target: { type: Type.STRING, description: 'Contact name, phone number, or group.' },
        value: { type: Type.STRING, description: 'New bio or display name when using set_bio / set_name.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'web_search',
    description:
      'Search the live internet with Google Search or read any webpage URL in real time (live news, sports scores, facts, articles, links).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Search query or URL (https://...) with question.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'schedule_whatsapp_message',
    description:
      'Schedule a reminder or delayed WhatsApp message to be sent after a delay (e.g. "10m", "1h", "30s").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        delay: {
          type: Type.STRING,
          description: 'Delay duration like 30s, 10m, or 2h (max 24h).',
        },
        recipient: {
          type: Type.STRING,
          description: 'Contact name, group name, phone number, or "me" to remind the owner directly.',
        },
        message: {
          type: Type.STRING,
          description: 'Exact message or reminder text to send when the timer fires.',
        },
      },
      required: ['delay', 'recipient', 'message'],
    },
  },
  {
    name: 'send_visual_card',
    description:
      'Render and send a clean visual PNG answer/solution card image directly into the chat (ideal for math solutions, study questions, step-by-step explanations, or when the user asks for a visual/non-text reply).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Short card header, e.g. "Question 21 Solution" or "Quick Summary".',
        },
        answer: {
          type: Type.STRING,
          description: 'Main bold answer line (plain math, no LaTeX), e.g. "Option A — 17/30".',
        },
        steps: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Up to 5 short working steps using plain math (e.g. "Total fruits = 6 + 11 + 13 = 30").',
        },
        tip: {
          type: Type.STRING,
          description: 'Optional 1-line takeaway tip.',
        },
        caption: {
          type: Type.STRING,
          description: 'Short clean WhatsApp caption to send with the image.',
        },
      },
      required: ['title', 'answer', 'steps'],
    },
  },
  {
    name: 'update_bot_settings',
    description:
      'Update bot controls such as public/private mode, auto-reply toggle, status view/react, AFK away message, or default status privacy.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        bot_mode: {
          type: Type.STRING,
          description: 'Set "public" or "private".',
        },
        automation_enabled: {
          type: Type.BOOLEAN,
          description: 'Enable or pause automatic replies to other contacts.',
        },
        auto_view_status: {
          type: Type.BOOLEAN,
          description: 'Turn auto-viewing contacts WhatsApp statuses on/off.',
        },
        auto_react_status: {
          type: Type.BOOLEAN,
          description: 'Turn auto-reacting to WhatsApp statuses on/off.',
        },
        afk_message: {
          type: Type.STRING,
          description: 'Set AFK away auto-message, or "off" to clear AFK.',
        },
        block_incoming_calls: {
          type: Type.BOOLEAN,
          description: 'Block (auto-decline) or unblock (allow) incoming WhatsApp voice and video calls.',
        },
        status_privacy_mode: {
          type: Type.STRING,
          description: 'Default status privacy: "all_contacts", "only_share_with", or "exclude_contacts".',
        },
        status_privacy_contacts: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Default contact names/phones for status privacy.',
        },
      },
    },
  },
  {
    name: 'run_bot_command',
    description:
      'Execute any built-in bot command/tool such as hug, kiss, cuddle, laugh, blush, dance, slap, gif, joke, dice, flip, rps, slot, weather, crypto, currency, calc, time, wiki, bible, qr, tts, vault, status, alive, menu.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command_text: {
          type: Type.STRING,
          description: 'Command with arguments, e.g. "!hug", "!gif celebrate", "!dice", "!joke", "!weather Lagos".',
        },
      },
      required: ['command_text'],
    },
  },
];

async function runOwnerAssistantChat(
  runtime: UserBotRuntime,
  userMessage: string,
  startedAt: number,
  ctx?: CommandExecutionContext
): Promise<{
  reply: string;
  alreadySentOnWhatsApp?: boolean;
  reason: string;
  error?: string;
}> {
  if (!process.env.GEMINI_API_KEY) {
    return {
      reply: '',
      reason: 'Missing GEMINI_API_KEY',
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    };
  }

  const ownerQuota = consumeDailyAiQuota(runtime, 'text');
  if (!ownerQuota.allowed) {
    const msg = `Daily AI quota reached (${ownerQuota.used}/${ownerQuota.limit}). Resets at ${ownerQuota.resetsAtUtc.slice(11, 16)} UTC.`;
    return {
      reply: msg,
      reason: 'Daily quota limit reached',
    };
  }

  const threadKey = ctx?.threadKey || 'owner_assistant';
  const prefix = runtime.config.menuPrefix || '!';
  const ownerLimit = isQuotaPressureActive() ? 6 : 10;
  const historyTurns = filterCleanMemoryTurns(runtime.memory[threadKey] ?? [])
    .slice(-ownerLimit)
    .map((m) => ({
      role: m.role === 'bot' ? ('model' as const) : ('user' as const),
      parts: [{ text: m.text.slice(0, 600) }],
    }));

  // If the owner directly attached an image/sticker/voice note/audio/PDF with this message, attach it inline
  const initialUserParts: any[] = [{ text: userMessage }];
  if (ctx?.sock && ctx.rawMsg?.message) {
    const desc = detectMediaDescriptor(ctx.rawMsg.message);
    if (desc.mediaType !== 'text' && desc.mediaType !== 'video' && (!desc.fileLength || desc.fileLength <= 10 * 1024 * 1024)) {
      try {
        let buf = await downloadBaileysBuffer(ctx.sock, ctx.rawMsg);
        if (buf && buf.length > 0 && buf.length <= 10 * 1024 * 1024) {
          let mime = desc.mimeType.split(';')[0].trim().toLowerCase();
          if (desc.mediaType === 'sticker' || mime === 'image/webp') {
            const png = await convertStickerToPngBuffer(buf);
            if (png !== buf) {
              buf = png;
              mime = 'image/png';
            }
          }
          if (mime.startsWith('text/') || ['application/json', 'application/csv'].includes(mime)) {
            initialUserParts.push({ text: `\n[Attached file content]:\n${buf.toString('utf-8').slice(0, 20000)}` });
          } else {
            initialUserParts.unshift({ inlineData: { mimeType: mime || 'application/octet-stream', data: buf.toString('base64') } });
          }
        }
      } catch {
        // Non-fatal direct media inline fallback; read_chat_media tool still handles it
      }
    }
  }

  const contents: Array<{ role: 'user' | 'model'; parts: any[] }> = [
    ...historyTurns,
    { role: 'user', parts: initialUserParts },
  ];

  const contactsPreview = Array.from(runtime.contacts)
    .slice(0, 25)
    .map((c) => `${c.name}${c.phone ? ` (+${c.phone})` : ''}`)
    .join(', ');

  const nowDate = new Date().toLocaleString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const systemInstruction = [
    `You are ${runtime.config.botName} (X-Corp AI), created and developed by ${BOT_CREATOR_NAME}. You are the owner's personal WhatsApp AI assistant with full control over their WhatsApp account.`,
    BOT_IDENTITY_DIRECTIVE,
    `Current date & time: ${nowDate} (${new Date().toISOString()}).`,
    'You are chatting DIRECTLY with the account owner (NOT replying to an external contact).',
    'ACCURACY & REASONING:',
    '- Think through math, dates, logic, technical questions, and tool arguments carefully step-by-step before replying.',
    '- Never guess or fabricate facts, numbers, message histories, or tool results. If live info is needed and web_search cannot retrieve it, clearly tell the owner instead of guessing.',
    'CAPABILITIES — You are NOT text-only! You CAN do rich multimodal & WhatsApp actions:',
    '- Send visual PNG answer/solution cards (send_visual_card) for math, exam, or study questions and whenever the user asks for a visual/non-text answer!',
    '- Send messages, voice notes (as_voice_note=true), polls, locations, contact cards (vCards), and moving animated reaction GIFs to DMs or Groups.',
    '- Delete/unsend sent messages (delete_whatsapp_message), edit sent messages (edit_whatsapp_message), react with emojis (react_whatsapp_message), forward messages/media (forward_whatsapp_message), and archive/pin/mute/mark-unread chats (manage_whatsapp_chat).',
    '- Read BOTH personal 1-on-1 DM chat history AND group chat history (list_chats, get_chat_messages, get_group_recent_messages).',
    '- Inspect and read stickers, photos, voice notes/audio, videos, and PDF/text documents (read_chat_media).',
    '- Post text, photo, or video WhatsApp Statuses WITH custom privacy filters: All Contacts, Only Share With, or Everyone Except (post_whatsapp_status with privacy_mode + privacy_contacts), plus view/reply to contacts’ statuses (list_recent_statuses, reply_to_status).',
    '- Create and manage WhatsApp groups (create, add/remove/promote/demote, rename, lock/unlock, invite links, join, leave via manage_whatsapp_group) and account settings (check numbers, block/unblock, fetch/set bio, profile pic, display name via manage_whatsapp_account).',
    '- Search the live web and read webpages in real time (web_search).',
    '- Execute all fun/game/GIF reaction commands (run_bot_command sends real moving MP4/gifPlayback animated GIFs directly on WhatsApp!).',
    'WHATSAPP FORMATTING & META-AI STYLE (MANDATORY):',
    '- Write short, clean, scannable WhatsApp replies like Meta AI: put the FINAL ANSWER on line 1 (e.g. "You got it right — *Option A: 17/30* ✅"), then "Here\'s why:" with 2–4 short working lines, and an optional 1-line tip.',
    '- NEVER output raw LaTeX (no $$, $, \\frac, \\text, \\times), NEVER output Markdown headings (###), horizontal rules (---), or double-asterisk (**bold**). Use plain fractions like 17/30, Unicode math (×, ÷, ², √, ≤, ≥, ≠), and single *asterisks* for bold only.',
    '- When answering a photo/math/study question, send a crisp PNG card with send_visual_card when helpful (or whenever the user asks for non-text/visual answers) plus a short caption — keep answers concise and crystal clear!',
    'CRITICAL RULES:',
    '- VERBATIM MESSAGE RULE: Whenever the owner tells you what to send or reply to someone or to a group chat (e.g. "tell Tech Group I am on my way" or "reply to John in Family group saying Call me at 6"), call send_whatsapp_message with the owner’s EXACT wording unchanged. Never paraphrase or alter the owner’s words unless explicitly asked to compose/draft.',
    '- Never tell the user you lack WhatsApp capabilities listed above (deleting/editing messages, reading DM history, reading stickers/audio/PDFs, sending visual PNG answer cards, sending voice notes, sending real animated GIFs on WhatsApp, applying status privacy filters, or live web search) — USE the tools! Only external non-WhatsApp phone apps (banking, Instagram, phone OS settings) are outside WhatsApp.',
    '- Never claim you sent, edited, deleted, or posted anything unless the tool succeeded.',
    '- Never output raw system confirmations like "Completed.", "Done!", or internal tool/action names (such as sent_message or visual_card). Output only your intended conversational reply, or leave the text empty when a visual card or poll already answered the user.',
    `- Current Bot Mode: ${(runtime.config.botMode || 'public').toUpperCase()} | Auto-Reply: ${runtime.config.automationEnabled ? 'Active' : 'Paused'} | Status Privacy Default: ${runtime.statusPrivacyMode}${runtime.statusPrivacyContacts.length ? ` (${runtime.statusPrivacyContacts.join(', ')})` : ''} | Prefix: ${prefix}`,
    contactsPreview ? `- Saved Contacts: ${contactsPreview}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  ctx?.onWillReply?.();

  let alreadySentMediaOrPoll = false;
  const actionsTaken: string[] = [];
  let modelUsedOverall = 'gemini-3.5-flash-lite';
  let totalAssistantRetries = 0;

  try {
    for (let step = 0; step < 6; step++) {
      const respResult = await callGeminiWithResilience({
        primaryModel: 'gemini-3.5-flash-lite',
        fallbackModels: ['gemini-4-hydrogen', 'gemini-3.5-flash'],
        contents,
        systemInstruction,
        tools: [{ functionDeclarations: OWNER_ASSISTANT_TOOLS }],
        thinkingLevel: ThinkingLevel.MEDIUM,
        temperature: 0.25,
        contextTag: 'owner-assistant',
        timeoutMs: 28000,
        onAudit: (ev) => recordAuditEvent(runtime, ev.category, 'owner-assistant', ev.summary, ev),
      });

      modelUsedOverall = respResult.modelUsed;
      totalAssistantRetries += respResult.retries;

      const resp = respResult.response;
      const calls = resp.functionCalls;
      const modelContent = resp.candidates?.[0]?.content;
      if (!calls || calls.length === 0 || !modelContent) {
        const rawText = formatTextForWhatsApp(respResult.text || resp.text || '');
        const cleanReply = alreadySentMediaOrPoll
          ? ''
          : suppressRawToolConfirmation(rawText, actionsTaken.length > 0);
        return {
          reply: cleanReply,
          alreadySentOnWhatsApp: alreadySentMediaOrPoll,
          reason:
            actionsTaken.length > 0
              ? `Owner Assistant (${actionsTaken.join(', ')}) [${modelUsedOverall}]`
              : `Owner Assistant Chat [${modelUsedOverall}${totalAssistantRetries > 0 ? `, ${totalAssistantRetries} retries` : ''}]`,
        };
      }

      contents.push(modelContent as { role: 'user' | 'model'; parts: any[] });
      const toolResponseParts: any[] = [];

      for (const call of calls) {
        const args = (call.args ?? {}) as Record<string, unknown>;
        let output: Record<string, unknown> = { ok: false, result: 'Unknown tool' };

        if (call.name === 'list_contacts') {
          const q = String(args.query || '').trim().toLowerCase();
          const combined = new Map<string, { name: string; phone: string }>();
          for (const c of runtime.contacts) {
            const p = normalizePhone(c.phone);
            combined.set(p || c.name.toLowerCase(), { name: c.name, phone: p });
          }
          for (const kc of runtime.knownContacts.values()) {
            const p = normalizePhone(kc.phone);
            const k = p || kc.name.toLowerCase();
            if (!combined.has(k)) combined.set(k, { name: kc.name, phone: p });
          }
          const matches = Array.from(combined.values())
            .filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(normalizePhone(q)))
            .slice(0, 30);
          output = { ok: true, count: matches.length, contacts: matches };
        } else if (call.name === 'list_chats') {
          const q = String(args.query || '').trim().toLowerCase();
          const onlyDms = Boolean(args.only_dms);
          const onlyGroups = Boolean(args.only_groups);
          const chatMap = new Map<string, { chat_id: string; name: string; is_group: boolean; last_message: string; last_timestamp: string }>();

          for (const ch of runtime.knownChats.values()) {
            chatMap.set(ch.id, {
              chat_id: ch.id,
              name: ch.name || ch.id,
              is_group: ch.isGroup,
              last_message: ch.lastMessage || '',
              last_timestamp: ch.lastTimestamp || '',
            });
          }
          for (const m of runtime.messageArchive.values()) {
            const prev = chatMap.get(m.remoteJid);
            chatMap.set(m.remoteJid, {
              chat_id: m.remoteJid,
              name: prev?.name && !prev.name.includes('@') ? prev.name : m.isGroup ? prev?.name || m.remoteJid : m.senderName,
              is_group: m.isGroup,
              last_message: (m.textContent || m.caption || `[${m.mediaType}]`).slice(0, 120),
              last_timestamp: m.timestamp,
            });
          }
          if (ctx?.sock && runtime.status === 'connected') {
            try {
              const groups = await ctx.sock.groupFetchAllParticipating();
              for (const g of Object.values(groups)) {
                const prev = chatMap.get(g.id);
                chatMap.set(g.id, {
                  chat_id: g.id,
                  name: g.subject || g.id,
                  is_group: true,
                  last_message: prev?.last_message || '',
                  last_timestamp: prev?.last_timestamp || '',
                });
              }
            } catch {
              // Non-fatal
            }
          }
          const list = Array.from(chatMap.values())
            .filter((c) => c.chat_id !== 'status@broadcast')
            .filter((c) => (!onlyDms || !c.is_group) && (!onlyGroups || c.is_group))
            .filter((c) => !q || c.name.toLowerCase().includes(q) || c.chat_id.toLowerCase().includes(q))
            .sort((a, b) => (b.last_timestamp || '').localeCompare(a.last_timestamp || ''))
            .slice(0, 30);
          output = { ok: true, count: list.length, chats: list };
        } else if (call.name === 'list_groups') {
          if (!ctx?.sock || runtime.status !== 'connected') {
            output = { ok: false, error: 'WhatsApp is not linked.' };
          } else {
            try {
              const q = String(args.query || '').trim().toLowerCase();
              const groups = await ctx.sock.groupFetchAllParticipating();
              const list = Object.values(groups)
                .filter((g) => !q || g.subject?.toLowerCase().includes(q))
                .slice(0, 30)
                .map((g) => ({
                  jid: g.id,
                  name: g.subject || g.id,
                  participants: g.participants?.length ?? 0,
                }));
              output = { ok: true, count: list.length, groups: list };
            } catch (err) {
              output = { ok: false, error: err instanceof Error ? err.message : 'Failed to list groups.' };
            }
          }
        } else if (call.name === 'get_chat_messages' || call.name === 'get_group_recent_messages') {
          if (!ctx?.sock || runtime.status !== 'connected') {
            output = { ok: false, error: 'WhatsApp is not linked.' };
          } else {
            const rawTarget = String(args.chat || args.group || '');
            const isGroupCall = call.name === 'get_group_recent_messages';
            const limit = Math.min(40, Math.max(1, Number(args.limit) || 20));
            const targetJid =
              !rawTarget || ['current', 'this', 'here'].includes(rawTarget.trim().toLowerCase())
                ? ctx.remoteJid
                : (await resolveWhatsAppRecipient(runtime, ctx.sock, rawTarget, { preferGroup: isGroupCall })).jid;

            if (!targetJid) {
              output = { ok: false, error: `Could not find chat or group "${rawTarget}".` };
            } else {
              const archivedList = Array.from(runtime.messageArchive.values())
                .filter((m) => m.remoteJid === targetJid)
                .slice(-limit)
                .map((m) => ({
                  message_id: m.id,
                  sender: m.fromMe ? 'You' : m.senderName,
                  from_me: m.fromMe,
                  media_type: m.mediaType,
                  text: (m.textContent || m.caption || `[${m.mediaType}]`).slice(0, 300),
                  timestamp: m.timestamp,
                }));

              // Fallback to conversation memory if messageArchive has fewer items
              const memKey = canonicalThreadKey(targetJid);
              const memList = archivedList.length > 0
                ? []
                : (runtime.memory[memKey] ?? []).slice(-limit).map((m) => ({
                    message_id: m.id,
                    sender: m.role === 'contact' ? rawTarget : 'You/Bot',
                    from_me: m.role !== 'contact',
                    media_type: 'text',
                    text: m.text.slice(0, 300),
                    timestamp: m.timestamp,
                  }));

              const messages = archivedList.length > 0 ? archivedList : memList;
              output = {
                ok: true,
                jid: targetJid,
                count: messages.length,
                messages,
              };
            }
          }
        } else if (call.name === 'read_chat_media') {
          const res = await inspectAndReadChatMediaAction(runtime, ctx?.sock, {
            chat: typeof args.chat === 'string' ? args.chat : undefined,
            messageId: typeof args.message_id === 'string' ? args.message_id : undefined,
            query: typeof args.query === 'string' ? args.query : undefined,
            prompt: typeof args.prompt === 'string' ? args.prompt : undefined,
            ctx,
          });
          if (res.ok) actionsTaken.push('read_media');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'send_whatsapp_message') {
          const res = await sendWhatsAppMessageAction(
            runtime,
            ctx?.sock,
            String(args.recipient || ''),
            String(args.message || ''),
            {
              preferGroup: Boolean(args.is_group),
              replyToMsgId: typeof args.reply_to_message_id === 'string' ? args.reply_to_message_id : undefined,
              replyToQuery:
                typeof args.reply_to_sender_or_text === 'string' ? args.reply_to_sender_or_text : undefined,
              gifReaction: typeof args.gif_reaction === 'string' ? args.gif_reaction : undefined,
              asVoiceNote: Boolean(args.as_voice_note),
              mentionAll: Boolean(args.mention_all),
            }
          );
          if (res.ok) actionsTaken.push('sent_message');
          output = { ok: res.ok, summary: res.summary, message_id: res.messageId };
        } else if (call.name === 'forward_whatsapp_message') {
          const res = await forwardWhatsAppMessageAction(runtime, ctx?.sock, {
            fromChat: typeof args.from_chat === 'string' ? args.from_chat : undefined,
            messageId: typeof args.message_id === 'string' ? args.message_id : undefined,
            query: typeof args.query === 'string' ? args.query : undefined,
            toRecipient: String(args.to_recipient || ''),
            toIsGroup: Boolean(args.to_is_group),
            caption: typeof args.caption === 'string' ? args.caption : undefined,
            ctx,
          });
          if (res.ok) actionsTaken.push('forwarded_message');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'delete_whatsapp_message') {
          const res = await deleteWhatsAppMessageAction(runtime, ctx?.sock, {
            chat: typeof args.chat === 'string' ? args.chat : undefined,
            messageId: typeof args.message_id === 'string' ? args.message_id : undefined,
            query: typeof args.query === 'string' ? args.query : undefined,
            forMeOnly: Boolean(args.for_me_only),
            ctx,
          });
          if (res.ok) actionsTaken.push('deleted_message');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'edit_whatsapp_message') {
          const res = await editWhatsAppMessageAction(runtime, ctx?.sock, {
            chat: typeof args.chat === 'string' ? args.chat : undefined,
            messageId: typeof args.message_id === 'string' ? args.message_id : undefined,
            query: typeof args.query === 'string' ? args.query : undefined,
            newText: String(args.new_text || ''),
            ctx,
          });
          if (res.ok) actionsTaken.push('edited_message');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'react_whatsapp_message') {
          const res = await reactWhatsAppMessageAction(runtime, ctx?.sock, {
            chat: typeof args.chat === 'string' ? args.chat : undefined,
            messageId: typeof args.message_id === 'string' ? args.message_id : undefined,
            query: typeof args.query === 'string' ? args.query : undefined,
            emoji: String(args.emoji ?? ''),
            ctx,
          });
          if (res.ok) actionsTaken.push('reacted_message');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'manage_whatsapp_chat') {
          const res = await manageWhatsAppChatAction(runtime, ctx?.sock, {
            chat: typeof args.chat === 'string' ? args.chat : undefined,
            action: String(args.action || 'mark_read') as any,
            ctx,
          });
          if (res.ok) actionsTaken.push('managed_chat');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'post_whatsapp_status') {
          const pMode =
            args.privacy_mode === 'only_share_with' ||
            args.privacy_mode === 'exclude_contacts' ||
            args.privacy_mode === 'all_contacts'
              ? (args.privacy_mode as StatusPrivacyMode)
              : undefined;
          const pContacts = Array.isArray(args.privacy_contacts)
            ? args.privacy_contacts.map((v) => String(v)).filter(Boolean)
            : undefined;
          const res = await postWhatsAppStatusAction(runtime, ctx?.sock, {
            text: typeof args.text === 'string' ? args.text : '',
            backgroundColor: typeof args.background_color === 'string' ? args.background_color : undefined,
            rawMsg: ctx?.rawMsg,
            remoteJid: ctx?.remoteJid,
            privacyMode: pMode,
            privacyContacts: pContacts,
          });
          if (res.ok) actionsTaken.push('posted_status');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'list_recent_statuses') {
          const q = String(args.query || '').trim().toLowerCase();
          const list = [...runtime.recentStatuses]
            .reverse()
            .filter((s) => !q || s.authorName.toLowerCase().includes(q) || (s.phone || '').includes(q))
            .slice(0, 20)
            .map((s) => ({
              id: s.id,
              author: s.authorName,
              phone: s.phone || '',
              media_type: s.mediaType,
              caption: s.caption || '',
              timestamp: s.timestamp,
            }));
          output = { ok: true, count: list.length, statuses: list };
        } else if (call.name === 'reply_to_status') {
          if (!ctx?.sock || runtime.status !== 'connected') {
            output = { ok: false, summary: 'WhatsApp is not linked.' };
          } else {
            const q = String(args.contact || '').trim().toLowerCase();
            const qDigits = normalizePhone(q);
            const st = [...runtime.recentStatuses]
              .reverse()
              .find(
                (s) =>
                  s.authorName.toLowerCase().includes(q) ||
                  (qDigits && s.phone && s.phone.includes(qDigits))
              );
            const replyText = String(args.message || '').trim();
            if (!st || !replyText) {
              output = { ok: false, summary: `Could not find a recent status from "${args.contact}" or message is empty.` };
            } else {
              const targetJid = st.rawMsg.key.participant || (st.phone ? `${st.phone}@s.whatsapp.net` : '');
              if (!targetJid) {
                output = { ok: false, summary: 'Status sender JID unavailable.' };
              } else {
                const sent = await ctx.sock.sendMessage(targetJid, { text: replyText }, { quoted: st.rawMsg });
                if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
                actionsTaken.push('replied_status');
                output = { ok: true, summary: `Replied to ${st.authorName}'s status: "${replyText}"` };
              }
            }
          }
        } else if (call.name === 'send_whatsapp_poll') {
          if (!ctx?.sock || runtime.status !== 'connected') {
            output = { ok: false, summary: 'WhatsApp is not linked.' };
          } else {
            const rec = String(args.recipient || 'current');
            const targetJid =
              rec === 'current' || !rec
                ? ctx.remoteJid
                : (await resolveWhatsAppRecipient(runtime, ctx.sock, rec, { preferGroup: Boolean(args.is_group) })).jid;
            const question = String(args.question || '').trim();
            const options = Array.isArray(args.options)
              ? args.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 12)
              : [];
            if (!targetJid || !question || options.length < 2) {
              output = { ok: false, summary: 'Provide recipient, question, and at least 2 poll options.' };
            } else {
              const sent = await ctx.sock.sendMessage(targetJid, {
                poll: { name: question.slice(0, 255), values: options, selectableCount: 1 },
              });
              if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
              if (targetJid === ctx.remoteJid) alreadySentMediaOrPoll = true;
              actionsTaken.push('sent_poll');
              output = { ok: true, summary: `Sent poll "${question}" (${options.join(', ')})` };
            }
          }
        } else if (call.name === 'send_whatsapp_location') {
          const rec = String(args.recipient || 'current');
          const resolvedRec = rec === 'current' && ctx?.remoteJid ? ctx.remoteJid : rec;
          const res = await sendLocationAction(runtime, ctx?.sock, {
            recipient: resolvedRec,
            placeName: typeof args.place_name === 'string' ? args.place_name : undefined,
            latitude: typeof args.latitude === 'number' ? args.latitude : undefined,
            longitude: typeof args.longitude === 'number' ? args.longitude : undefined,
            isGroup: Boolean(args.is_group),
          });
          if (res.ok) actionsTaken.push('sent_location');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'send_whatsapp_contact') {
          const rec = String(args.to_recipient || 'current');
          const resolvedRec = rec === 'current' && ctx?.remoteJid ? ctx.remoteJid : rec;
          const res = await sendContactCardAction(runtime, ctx?.sock, {
            toRecipient: resolvedRec,
            contactQuery: String(args.contact_to_share || ''),
            isGroup: Boolean(args.to_is_group),
          });
          if (res.ok) actionsTaken.push('sent_contact');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'manage_whatsapp_group') {
          const res = await manageWhatsAppGroupAction(runtime, ctx?.sock, {
            action: String(args.action || '') as any,
            group: typeof args.group === 'string' ? args.group : undefined,
            value: typeof args.value === 'string' ? args.value : undefined,
            members: Array.isArray(args.members) ? args.members.map((m) => String(m)) : undefined,
          });
          if (res.ok) actionsTaken.push(`group:${String(args.action)}`);
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'manage_whatsapp_account') {
          const res = await manageWhatsAppAccountAction(runtime, ctx?.sock, {
            action: String(args.action || '') as any,
            target: typeof args.target === 'string' ? args.target : undefined,
            value: typeof args.value === 'string' ? args.value : undefined,
            replyToJid: ctx?.remoteJid,
          });
          if (res.ok) actionsTaken.push(`account:${String(args.action)}`);
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'web_search') {
          const res = await runLiveWebSearchAction(String(args.query || ''));
          if (res.ok) actionsTaken.push('web_search');
          output = { ok: res.ok, summary: res.summary };
        } else if (call.name === 'send_visual_card') {
          if (!ctx?.sock || !ctx.remoteJid) {
            output = { ok: false, summary: 'WhatsApp must be connected to send a visual card.' };
          } else {
            const title = String(args.title || 'Solution').trim();
            const answer = String(args.answer || '').trim();
            const steps = Array.isArray(args.steps)
              ? args.steps.map((s) => String(s)).filter(Boolean)
              : [];
            const tip = typeof args.tip === 'string' ? args.tip.trim() : undefined;
            const captionRaw = typeof args.caption === 'string' ? args.caption.trim() : '';
            const caption = formatTextForWhatsApp(
              captionRaw || `*${answer}*${tip ? `\n${tip}` : ''}`
            );
            const png = await renderAnswerCardPng({ title, answer, steps, tip });
            if (png) {
              const sent = await ctx.sock.sendMessage(
                ctx.remoteJid,
                { image: png, mimetype: 'image/png', caption },
                ctx.rawMsg ? { quoted: ctx.rawMsg } : undefined
              );
              if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
              alreadySentMediaOrPoll = true;
              actionsTaken.push('visual_card');
              output = { ok: true, summary: 'Sent visual PNG solution card on WhatsApp.' };
            } else {
              output = { ok: false, summary: 'Visual renderer unavailable; reply cleanly in formatted text.' };
            }
          }
        } else if (call.name === 'schedule_whatsapp_message') {
          const delayStr = String(args.delay || '10m');
          const recipient = String(args.recipient || 'me');
          const msgText = String(args.message || '').trim();
          const m = delayStr.match(/^(\d+)\s*(s|sec|secs|m|min|mins|h|hr|hrs)/i);
          if (!m || !msgText) {
            output = { ok: false, summary: 'Specify a valid delay (e.g. 10m) and message.' };
          } else {
            const amt = Number(m[1]);
            const unit = m[2].toLowerCase();
            const mult = unit.startsWith('h') ? 3600000 : unit.startsWith('m') ? 60000 : 1000;
            const delayMs = Math.min(24 * 3600000, Math.max(2000, amt * mult));
            const targetSock = ctx?.sock;
            if (!targetSock || runtime.status !== 'connected') {
              output = { ok: false, summary: 'WhatsApp must be connected to schedule messages.' };
            } else {
              let resolvedJid = ctx?.remoteJid || getOwnWhatsAppJid(targetSock);
              let resolvedLabel = 'you';
              if (recipient.toLowerCase() !== 'me' && recipient.toLowerCase() !== 'self') {
                const resolved = await resolveWhatsAppRecipient(runtime, targetSock, recipient);
                if (!resolved.ok || !resolved.jid) {
                  output = { ok: false, summary: resolved.error || 'Recipient not found.' };
                  toolResponseParts.push({
                    functionResponse: { id: call.id, name: call.name, response: output },
                  });
                  continue;
                }
                resolvedJid = resolved.jid;
                resolvedLabel = resolved.label || recipient;
              }
              const timer = setTimeout(async () => {
                runtime.activeReminders.delete(timer);
                if (runtime.sock !== targetSock || runtime.status !== 'connected') return;
                try {
                  const textOut = resolvedLabel === 'you' ? `⏰ *Reminder:* ${msgText}` : msgText;
                  const sent = await targetSock.sendMessage(resolvedJid, { text: textOut });
                  if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
                } catch {
                  // Non-fatal scheduled send error
                }
              }, delayMs);
              runtime.activeReminders.add(timer);
              actionsTaken.push('scheduled_message');
              output = {
                ok: true,
                summary: `Scheduled message to ${resolvedLabel} in ${amt}${unit[0]}: "${msgText}"`,
              };
            }
          }
        } else if (call.name === 'update_bot_settings') {
          const patch: Partial<BotConfig> = {};
          const changes: string[] = [];
          if (args.bot_mode === 'public' || args.bot_mode === 'private') {
            patch.botMode = args.bot_mode;
            changes.push(`mode=${args.bot_mode}`);
          }
          if (typeof args.automation_enabled === 'boolean') {
            patch.automationEnabled = args.automation_enabled;
            changes.push(`autoReply=${args.automation_enabled}`);
          }
          if (typeof args.auto_view_status === 'boolean') {
            patch.autoViewStatus = args.auto_view_status;
            changes.push(`autoViewStatus=${args.auto_view_status}`);
          }
          if (typeof args.auto_react_status === 'boolean') {
            patch.autoReactStatus = args.auto_react_status;
            changes.push(`autoReactStatus=${args.auto_react_status}`);
          }
          if (typeof args.afk_message === 'string') {
            if (args.afk_message.trim().toLowerCase() === 'off') {
              runtime.afkReason = null;
              runtime.afkSince = null;
              runtime.afkRepliedChats.clear();
              changes.push('afk=off');
            } else if (args.afk_message.trim()) {
              runtime.afkReason = args.afk_message.trim();
              runtime.afkSince = Date.now();
              runtime.afkRepliedChats.clear();
              changes.push('afk=on');
            }
            saveRuntimeCache(runtime);
          }
          if (
            args.status_privacy_mode === 'all_contacts' ||
            args.status_privacy_mode === 'only_share_with' ||
            args.status_privacy_mode === 'exclude_contacts'
          ) {
            runtime.statusPrivacyMode = args.status_privacy_mode;
            changes.push(`statusPrivacy=${args.status_privacy_mode}`);
            saveRuntimeCache(runtime);
          }
          if (Array.isArray(args.status_privacy_contacts)) {
            runtime.statusPrivacyContacts = args.status_privacy_contacts.map((v) => String(v).trim()).filter(Boolean);
            changes.push(`statusContacts=${runtime.statusPrivacyContacts.length}`);
            saveRuntimeCache(runtime);
          }
          if (typeof args.block_incoming_calls === 'boolean') {
            applyRuntimeAdvancedConfigPatch(runtime, {
              capabilityToggles: {
                ...runtime.advancedConfig.capabilityToggles,
                antiCall: args.block_incoming_calls,
              },
            });
            changes.push(`blockCalls=${args.block_incoming_calls}`);
            recordAuditEvent(
              runtime,
              'security',
              'owner-assistant',
              args.block_incoming_calls
                ? 'Owner Assistant enabled incoming call blocking'
                : 'Owner Assistant allowed incoming calls'
            );
          }
          if (Object.keys(patch).length > 0) {
            applyRuntimeConfigPatch(runtime, patch);
          }
          actionsTaken.push('updated_settings');
          output = { ok: true, summary: `Updated bot settings (${changes.join(', ') || 'saved'}).` };
        } else if (call.name === 'run_bot_command') {
          let cmdText = String(args.command_text || '').trim();
          if (cmdText && !['!', '.', '/', '#'].includes(cmdText[0])) {
            cmdText = `${prefix}${cmdText}`;
          }
          const cmdRes = await runMenuCommand(runtime, cmdText, 'Owner', startedAt, ctx);
          if (cmdRes.alreadySentOnWhatsApp) alreadySentMediaOrPoll = true;
          actionsTaken.push(`cmd:${cmdText.split(' ')[0]}`);
          output = {
            ok: !cmdRes.error && cmdRes.matched,
            already_delivered_to_chat: Boolean(cmdRes.alreadySentOnWhatsApp),
            reply: cmdRes.reply || cmdRes.error || 'Command did not match.',
          };
        }

        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: call.name,
            response: output,
          },
        });
      }

      contents.push({ role: 'user', parts: toolResponseParts });
    }

    return {
      reply: '',
      alreadySentOnWhatsApp: alreadySentMediaOrPoll,
      reason:
        actionsTaken.length > 0
          ? `Owner Assistant (${actionsTaken.join(', ')}) [${modelUsedOverall}]`
          : `Owner Assistant [${modelUsedOverall}]`,
    };
  } catch (err) {
    const readable = formatReadableAiError(err);
    recordRuntimeError(runtime, 'owner-assistant', readable);
    return {
      reply:
        "⚠️ Google AI servers are experiencing temporary peak demand right now. I couldn't complete that action immediately. Please try again shortly, or use direct commands like !menu or !help.",
      reason: `Owner Assistant error: ${readable}`,
      error: readable,
    };
  }
}

const REACTION_COMMAND_SET = new Set([
  'hug', 'pat', 'poke', 'dance', 'cry', 'wave', 'highfive', 'facepalm',
  'happy', 'sad', 'laugh', 'shy', 'clap', 'smile', 'wink', 'slap',
  'cheer', 'salute', 'kiss', 'cuddle', 'blush', 'punch', 'shrug', 'bye', 'thumbsup', 'gif',
]);

function participantMatchesAnyJid(
  participant: { id?: string; lid?: string; phoneNumber?: string },
  candidateJids: string[]
): boolean {
  const normalizedCandidates = candidateJids.filter(Boolean).map((j) => jidNormalizedUser(j));
  if (normalizedCandidates.length === 0) return false;
  const pJids = [participant.id, participant.lid, participant.phoneNumber]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .map((j) => jidNormalizedUser(j));
  return pJids.some((pj) => normalizedCandidates.includes(pj));
}

async function checkSenderIsGroupAdmin(
  runtime: UserBotRuntime,
  sock: WASocket | null | undefined,
  groupJid: string,
  senderJids: string | string[]
): Promise<boolean> {
  const candidates = Array.isArray(senderJids) ? senderJids : [senderJids];
  if (!sock || !groupJid.endsWith('@g.us') || candidates.every((c) => !c)) return false;
  try {
    const meta = await getCachedGroupMetadata(runtime, sock, groupJid);
    return Boolean(
      meta?.participants?.some(
        (p) =>
          (p.admin === 'admin' || p.admin === 'superadmin') &&
          participantMatchesAnyJid(p as { id?: string; lid?: string; phoneNumber?: string }, candidates)
      )
    );
  } catch {
    return false;
  }
}

async function runMenuCommand(
  runtime: UserBotRuntime,
  message: string,
  senderName: string,
  startedAt: number,
  ctx?: CommandExecutionContext
): Promise<{
  matched: boolean;
  reply?: string;
  alreadySentOnWhatsApp?: boolean;
  reason?: string;
  error?: string;
}> {
  if (!runtime.config.menuEnabled) return { matched: false };
  const trimmed = message.trim();
  const configuredPrefix = runtime.config.menuPrefix || '!';
  const configuredReactionPrefix = runtime.config.reactionPrefix || '.';
  const prefix = configuredPrefix;
  const candidatePrefixes = Array.from(
    new Set([configuredPrefix, configuredReactionPrefix, '!', '.', '/', '#'])
  );
  const matchedPrefix = candidatePrefixes.find((p) => trimmed.startsWith(p));
  if (!matchedPrefix) return { matched: false };

  const withoutPrefix = trimmed.slice(matchedPrefix.length).trim();
  if (!withoutPrefix) return { matched: false };

  const spaceIdx = withoutPrefix.indexOf(' ');
  const rawCmd = (spaceIdx === -1 ? withoutPrefix : withoutPrefix.slice(0, spaceIdx)).toLowerCase();
  const arg = spaceIdx === -1 ? '' : withoutPrefix.slice(spaceIdx + 1).trim();

  const botMode = runtime.config.botMode || 'public';
  if (botMode === 'private' && !ctx?.isOwnerSender) {
    return { matched: false };
  }

  // Disabled commands / reactions & custom aliases enforcement
  const adv = runtime.advancedConfig;
  const cmd = (adv.commandAliases?.[rawCmd] || rawCmd).toLowerCase();
  if (adv.disabledCommands?.includes(cmd)) {
    return {
      matched: true,
      reply: `⛔ Command *${matchedPrefix}${cmd}* is currently disabled by the owner.`,
      reason: `Disabled command: ${cmd}`,
    };
  }

  if (REACTION_COMMAND_SET.has(cmd)) {
    if (runtime.config.reactionsEnabled === false || adv.capabilityToggles?.reactionGifs === false) {
      return {
        matched: true,
        reply: '🎞️ Animated reaction GIFs are currently turned off in the dashboard.',
        reason: `Reactions disabled: ${cmd}`,
      };
    }
    if (adv.disabledReactions?.includes(cmd)) {
      return {
        matched: true,
        reply: `⛔ Reaction *${configuredReactionPrefix}${cmd}* is currently disabled.`,
        reason: `Disabled reaction: ${cmd}`,
      };
    }
  }

  // Role permission check (configurable in Command Center)
  const configuredPerm: CommandPermission =
    adv.commandPermissions?.[cmd] ?? (OWNER_ONLY_COMMANDS.has(cmd) ? 'owner' : 'everyone');
  if (configuredPerm === 'owner' && !ctx?.isOwnerSender) {
    return {
      matched: true,
      reply: '👑 Owner-only command. Only the linked WhatsApp owner can run this.',
      reason: `Owner-only command blocked: ${cmd}`,
    };
  }
  if (configuredPerm === 'admin' && !ctx?.isOwnerSender) {
    const senderJid = ctx?.rawMsg?.key?.participant || ctx?.remoteJid || '';
    const senderAlt = (ctx?.rawMsg?.key as { participantAlt?: string } | undefined)?.participantAlt || '';
    const isAdmin = ctx?.remoteJid?.endsWith('@g.us')
      ? await checkSenderIsGroupAdmin(runtime, ctx?.sock, ctx.remoteJid, [senderJid, senderAlt])
      : false;
    if (!isAdmin) {
      return {
        matched: true,
        reply: '🛡️ Group Admin permission required to run this command.',
        reason: `Admin-only command blocked: ${cmd}`,
      };
    }
  }

  // Track per-command execution count
  runtime.commandUsage[cmd] = (runtime.commandUsage[cmd] || 0) + 1;
  saveRuntimeCache(runtime);

  // Call preparation commands (.call, .video, .confirmcall, .cancelcall)
  if (cmd === 'call' || cmd === 'video' || cmd === 'confirmcall' || cmd === 'cancelcall') {
    if (adv.capabilityToggles?.callLinks === false && (cmd === 'call' || cmd === 'video' || cmd === 'confirmcall')) {
      return {
        matched: true,
        reply: '📞 Call Link commands are currently disabled in the Capability Centre.',
        reason: `Capability disabled: ${cmd}`,
      };
    }
    const callRes = await handleWhatsAppCallCommand({
      uid: runtime.uid,
      chatJid: ctx?.remoteJid || ctx?.threadKey || senderName,
      senderId: ctx?.rawMsg?.key?.participant || ctx?.remoteJid || senderName,
      isOwner: Boolean(ctx?.isOwnerSender),
      sock: ctx?.sock,
      cmd,
      arg,
      prefix: matchedPrefix,
      approvedContacts: runtime.contacts,
      knownContacts: runtime.knownContacts,
      quotedParticipant: extractContextInfo(ctx?.rawMsg?.message)?.participant || undefined,
    });
    if (callRes.matched) {
      return { matched: true, reply: callRes.reply, reason: callRes.reason };
    }
  }

  if (cmd === 'menu' || cmd === 'help' || cmd === 'commands') {
    return { matched: true, reply: buildMenuText(runtime), reason: 'Bot Menu requested' };
  }
  if (cmd === 'bot' || cmd === 'do') {
    if (!arg) {
      return {
        matched: true,
        reply: `Tell me anything to do, e.g. *${prefix}bot send John Hello I'm running late* or *${prefix}bot post status Feeling blessed today!*`,
        reason: `Command: ${cmd} hint`,
      };
    }
    const assistantRes = await runOwnerAssistantChat(runtime, arg, startedAt, ctx);
    if (assistantRes.error) {
      return { matched: true, error: assistantRes.error };
    }
    return {
      matched: true,
      reply: assistantRes.reply,
      alreadySentOnWhatsApp: assistantRes.alreadySentOnWhatsApp,
      reason: assistantRes.reason,
    };
  }
  if (cmd === 'send' || cmd === 'msg' || cmd === 'dm') {
    const sepIdx = arg.indexOf('|');
    let targetQuery = '';
    let messageBody = '';
    if (sepIdx !== -1) {
      targetQuery = arg.slice(0, sepIdx).trim();
      messageBody = arg.slice(sepIdx + 1).trim();
    } else {
      const firstSpace = arg.indexOf(' ');
      if (firstSpace !== -1) {
        targetQuery = arg.slice(0, firstSpace).trim();
        messageBody = arg.slice(firstSpace + 1).trim();
      }
    }
    if (!targetQuery || !messageBody) {
      return {
        matched: true,
        reply: `Usage: *${prefix}send Name or Number | Your message*\nExample: *${prefix}send John | Hey, I'll call you in 10 mins!*`,
        reason: `Command: ${cmd} hint`,
      };
    }
    const sendRes = await sendWhatsAppMessageAction(runtime, ctx?.sock, targetQuery, messageBody);
    return {
      matched: true,
      reply: sendRes.ok ? `✅ ${sendRes.summary}` : `⚠️ ${sendRes.summary}`,
      reason: `Command: ${cmd}`,
    };
  }
  if (cmd === 'sendgroup' || cmd === 'replygroup') {
    const parts = arg
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 2) {
      return {
        matched: true,
        reply:
          cmd === 'replygroup'
            ? `Usage: *${prefix}replygroup Group Name | Person or message snippet | Your exact reply*\nOr: *${prefix}replygroup Group Name | Your exact reply*`
            : `Usage: *${prefix}sendgroup Group Name | Your exact message*`,
        reason: `Command: ${cmd} hint`,
      };
    }
    const groupQuery = parts[0];
    const replyToQuery = parts.length >= 3 ? parts[1] : cmd === 'replygroup' ? '' : undefined;
    const messageBody = parts.length >= 3 ? parts.slice(2).join(' | ') : parts[1];
    const sendRes = await sendWhatsAppMessageAction(runtime, ctx?.sock, groupQuery, messageBody, {
      preferGroup: true,
      ...(replyToQuery !== undefined ? { replyToQuery: replyToQuery || undefined } : {}),
    });
    return {
      matched: true,
      reply: sendRes.ok ? `✅ ${sendRes.summary}` : `⚠️ ${sendRes.summary}`,
      reason: `Command: ${cmd}`,
    };
  }
  if (cmd === 'say') {
    if (!arg) {
      return {
        matched: true,
        reply: `Usage: *${prefix}say Your exact message here*`,
        reason: 'Command: say hint',
      };
    }
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      const ctxInfo = extractContextInfo(ctx.rawMsg?.message);
      const qId = ctxInfo?.stanzaId;
      const quotedArchived = qId ? runtime.messageArchive.get(qId) : undefined;
      await sendMediaOrTextToJid(
        runtime,
        ctx.sock,
        ctx.remoteJid,
        { text: arg },
        quotedArchived?.rawMsg,
        ctx.fallbackJid
      );
      return {
        matched: true,
        reply: arg,
        alreadySentOnWhatsApp: true,
        reason: 'Command: say',
      };
    }
    return { matched: true, reply: arg, reason: 'Command: say' };
  }
  if (cmd === 'poststatus' || cmd === 'statuspost' || cmd === 'mystatus' || cmd === 'setstatus') {
    const postRes = await postWhatsAppStatusAction(runtime, ctx?.sock, {
      text: arg,
      rawMsg: ctx?.rawMsg,
      remoteJid: ctx?.remoteJid,
    });
    return {
      matched: true,
      reply: postRes.ok ? `✅ ${postRes.summary}` : `⚠️ ${postRes.summary}`,
      reason: `Command: ${cmd}`,
    };
  }
  if (cmd === 'statusprivacy') {
    const lower = arg.toLowerCase();
    if (!arg) {
      const modeLabel =
        runtime.statusPrivacyMode === 'only_share_with'
          ? `Only share with (${runtime.statusPrivacyContacts.join(', ') || 'none'})`
          : runtime.statusPrivacyMode === 'exclude_contacts'
            ? `My contacts except (${runtime.statusPrivacyContacts.join(', ') || 'none'})`
            : 'All contacts';
      return {
        matched: true,
        reply: `🔒 *Current Status Privacy:* ${modeLabel}\n\nChange it with:\n• *${prefix}statusprivacy all*\n• *${prefix}statusprivacy only John, Mary*\n• *${prefix}statusprivacy except Boss, Dave*`,
        reason: 'Command: statusprivacy view',
      };
    }
    if (lower === 'all' || lower === 'all_contacts' || lower === 'everyone') {
      runtime.statusPrivacyMode = 'all_contacts';
      runtime.statusPrivacyContacts = [];
      saveRuntimeCache(runtime);
      return { matched: true, reply: '✅ Status privacy set to *All Contacts*.', reason: 'Command: statusprivacy all' };
    }
    if (lower.startsWith('only ') || lower.startsWith('except ')) {
      const isOnly = lower.startsWith('only ');
      const listRaw = arg.slice(isOnly ? 5 : 7).trim();
      const names = listRaw.split(/[,;|]+/).map((s) => s.trim()).filter(Boolean);
      if (names.length === 0) {
        return { matched: true, reply: `Specify at least one contact name or phone number after *${isOnly ? 'only' : 'except'}*.`, reason: 'Command: statusprivacy hint' };
      }
      runtime.statusPrivacyMode = isOnly ? 'only_share_with' : 'exclude_contacts';
      runtime.statusPrivacyContacts = names;
      saveRuntimeCache(runtime);
      return {
        matched: true,
        reply: isOnly
          ? `✅ Status privacy set to *Only Share With:* ${names.join(', ')}`
          : `✅ Status privacy set to *My Contacts Except:* ${names.join(', ')}`,
        reason: `Command: statusprivacy ${runtime.statusPrivacyMode}`,
      };
    }
    return {
      matched: true,
      reply: `Usage:\n• *${prefix}statusprivacy all*\n• *${prefix}statusprivacy only Alice, Bob*\n• *${prefix}statusprivacy except Boss*`,
      reason: 'Command: statusprivacy hint',
    };
  }
  if (cmd === 'search' || cmd === 'google') {
    if (!arg) {
      return { matched: true, reply: `Usage: *${prefix}search latest AI news* or paste any webpage URL.`, reason: 'Command: search hint' };
    }
    ctx?.onWillReply?.();
    const res = await runLiveWebSearchAction(arg);
    return { matched: true, reply: res.ok ? res.summary : `⚠️ ${res.summary}`, reason: 'Command: search' };
  }
  if (cmd === 'creategroup') {
    const sep = arg.indexOf('|');
    if (sep === -1) {
      return { matched: true, reply: `Usage: *${prefix}creategroup Project Team | John, 2348012345678*`, reason: 'Command: creategroup hint' };
    }
    const title = arg.slice(0, sep).trim();
    const members = arg.slice(sep + 1).split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
    const res = await manageWhatsAppGroupAction(runtime, ctx?.sock, { action: 'create', value: title, members });
    return { matched: true, reply: res.ok ? `✅ ${res.summary}` : `⚠️ ${res.summary}`, reason: 'Command: creategroup' };
  }
  if (cmd === 'join') {
    if (!arg) return { matched: true, reply: `Usage: *${prefix}join https://chat.whatsapp.com/...*`, reason: 'Command: join hint' };
    const res = await manageWhatsAppGroupAction(runtime, ctx?.sock, { action: 'join', value: arg });
    return { matched: true, reply: res.ok ? `✅ ${res.summary}` : `⚠️ ${res.summary}`, reason: 'Command: join' };
  }
  if (cmd === 'edit') {
    if (!arg) {
      return { matched: true, reply: `Reply to your sent message with *${prefix}edit new message text*`, reason: 'Command: edit hint' };
    }
    const res = await editWhatsAppMessageAction(runtime, ctx?.sock, { newText: arg, ctx });
    return {
      matched: true,
      reply: res.ok ? res.summary : `⚠️ ${res.summary}`,
      alreadySentOnWhatsApp: res.ok,
      reason: 'Command: edit',
    };
  }
  if (cmd === 'react') {
    const emoji = arg.toLowerCase() === 'clear' || arg.toLowerCase() === 'remove' ? '' : arg;
    if (!arg) {
      return { matched: true, reply: `Reply to a message with *${prefix}react 🔥* (or *${prefix}react clear*)`, reason: 'Command: react hint' };
    }
    const res = await reactWhatsAppMessageAction(runtime, ctx?.sock, { emoji, ctx });
    return {
      matched: true,
      reply: res.ok ? res.summary : `⚠️ ${res.summary}`,
      alreadySentOnWhatsApp: res.ok,
      reason: 'Command: react',
    };
  }
  if (
    cmd === 'pin' ||
    cmd === 'unpin' ||
    cmd === 'archive' ||
    cmd === 'unarchive' ||
    cmd === 'mute' ||
    cmd === 'unmute' ||
    cmd === 'markunread'
  ) {
    const actionMap: Record<string, 'pin' | 'unpin' | 'archive' | 'unarchive' | 'mute_8h' | 'mute_1w' | 'unmute' | 'mark_unread'> = {
      pin: 'pin',
      unpin: 'unpin',
      archive: 'archive',
      unarchive: 'unarchive',
      mute: 'mute_8h',
      unmute: 'unmute',
      markunread: 'mark_unread',
    };
    const res = await manageWhatsAppChatAction(runtime, ctx?.sock, {
      chat: arg || undefined,
      action: actionMap[cmd],
      ctx,
    });
    return { matched: true, reply: res.ok ? `✅ ${res.summary}` : `⚠️ ${res.summary}`, reason: `Command: ${cmd}` };
  }
  if (cmd === 'vcard' || cmd === 'contact') {
    if (!arg || !ctx?.remoteJid) {
      return { matched: true, reply: `Usage: *${prefix}vcard John*`, reason: 'Command: vcard hint' };
    }
    const res = await sendContactCardAction(runtime, ctx.sock, {
      toRecipient: ctx.remoteJid,
      contactQuery: arg,
      isGroup: ctx.remoteJid.endsWith('@g.us'),
    });
    return {
      matched: true,
      reply: res.ok ? res.summary : `⚠️ ${res.summary}`,
      alreadySentOnWhatsApp: res.ok,
      reason: 'Command: vcard',
    };
  }
  if (cmd === 'location' || cmd === 'loc') {
    if (!arg || !ctx?.remoteJid) {
      return { matched: true, reply: `Usage: *${prefix}location Victoria Island, Lagos*`, reason: 'Command: location hint' };
    }
    const res = await sendLocationAction(runtime, ctx.sock, {
      recipient: ctx.remoteJid,
      placeName: arg,
      isGroup: ctx.remoteJid.endsWith('@g.us'),
    });
    return {
      matched: true,
      reply: res.ok ? res.summary : `⚠️ ${res.summary}`,
      alreadySentOnWhatsApp: res.ok,
      reason: 'Command: location',
    };
  }
  if (cmd === 'block' || cmd === 'unblock') {
    const target = arg || (!ctx?.remoteJid?.endsWith('@g.us') ? ctx?.remoteJid || '' : '');
    if (!target) {
      return { matched: true, reply: `Usage: *${prefix}${cmd} 2348012345678* (or run in a DM)`, reason: `Command: ${cmd} hint` };
    }
    const res = await manageWhatsAppAccountAction(runtime, ctx?.sock, { action: cmd, target });
    return { matched: true, reply: res.ok ? `✅ ${res.summary}` : `⚠️ ${res.summary}`, reason: `Command: ${cmd}` };
  }
  if (cmd === 'setbio' || cmd === 'setname') {
    if (!arg) {
      return { matched: true, reply: `Usage: *${prefix}${cmd} New text*`, reason: `Command: ${cmd} hint` };
    }
    const res = await manageWhatsAppAccountAction(runtime, ctx?.sock, {
      action: cmd === 'setbio' ? 'set_bio' : 'set_name',
      value: arg,
    });
    return { matched: true, reply: res.ok ? `✅ ${res.summary}` : `⚠️ ${res.summary}`, reason: `Command: ${cmd}` };
  }
  if (cmd === 'ping') {
    const ms = Math.max(1, Date.now() - startedAt);
    return { matched: true, reply: `Pong! ${runtime.config.botName} is online (${ms} ms).`, reason: 'Command: ping' };
  }
  if (cmd === 'runtime' || cmd === 'uptime') {
    return {
      matched: true,
      reply: `⏱️ *${runtime.config.botName} Uptime:* ${formatUptime(Date.now() - SERVER_STARTED_AT)}`,
      reason: `Command: ${cmd}`,
    };
  }
  if (cmd === 'alive') {
    const num = runtime.phoneNumber ? `+${runtime.phoneNumber.replace(/^\+/, '')}` : 'Linked';
    return {
      matched: true,
      reply: [
        `⚡ *${runtime.config.botName} is Active*`,
        `• Created by: *${BOT_CREATOR_NAME}*`,
        `• Bot: ${num}`,
        `• Mode: *${(runtime.config.botMode || 'public').toUpperCase()}*`,
        `• Prefix: *${prefix}*`,
        `• Uptime: *${formatUptime(Date.now() - SERVER_STARTED_AT)}*`,
        `• Anti-Delete: ${runtime.config.antiDeleteEnabled ? 'On' : 'Off'} | View-Once: ${runtime.config.antiViewOnceEnabled ? 'On' : 'Off'}`,
        `• Status View: ${runtime.config.autoViewStatus ? 'On' : 'Off'} | React: ${runtime.config.autoReactStatus ? 'On' : 'Off'}`,
        `Type *${prefix}menu* to see all ${MENU_COMMANDS.length} commands.`,
      ].join('\n'),
      reason: 'Command: alive',
    };
  }
  if (cmd === 'creator' || cmd === 'about' || cmd === 'dev' || cmd === 'developer') {
    return {
      matched: true,
      reply: [
        `⚡ *${runtime.config.botName} (X-Corp AI)*`,
        `• Created by: *${BOT_CREATOR_NAME}*`,
        `• Engine: Multi-Model Gemini AI + Giphy + Baileys WhatsApp`,
        `• Mode: *${(runtime.config.botMode || 'public').toUpperCase()}* | Commands: *${MENU_COMMANDS.length}*`,
        `Type *${prefix}menu* to explore all AI, media, automation & game commands.`,
      ].join('\n'),
      reason: `Command: ${cmd}`,
    };
  }
  if (cmd === 'owner') {
    const num = runtime.phoneNumber ? `+${runtime.phoneNumber.replace(/^\+/, '')}` : 'Linked Account';
    return {
      matched: true,
      reply: [
        `👑 *Bot Owner & Creator Info*`,
        `• Bot Name: *${runtime.config.botName}*`,
        `• Created by: *${BOT_CREATOR_NAME}*`,
        `• Linked Number: ${num}`,
        `• Account Name: ${runtime.accountName || 'Owner'}`,
        `• Access Mode: *${(runtime.config.botMode || 'public').toUpperCase()}*`,
      ].join('\n'),
      reason: 'Command: owner',
    };
  }
  if (cmd === 'mode') {
    const nextArg = arg.toLowerCase();
    if (nextArg !== 'public' && nextArg !== 'private') {
      return {
        matched: true,
        reply: `Current mode: *${(runtime.config.botMode || 'public').toUpperCase()}*\nSwitch with *${prefix}mode public* or *${prefix}mode private*.`,
        reason: 'Command: mode status',
      };
    }
    applyRuntimeConfigPatch(runtime, { botMode: nextArg });
    return {
      matched: true,
      reply:
        nextArg === 'private'
          ? `🔒 *${runtime.config.botName}* switched to *PRIVATE* mode. Only you (the owner) can run commands or trigger replies.`
          : `🌐 *${runtime.config.botName}* switched to *PUBLIC* mode. Contacts and groups can interact based on your settings.`,
      reason: `Command: mode ${nextArg}`,
    };
  }
  if (cmd === 'setprefix') {
    const sym = arg.trim().slice(0, 1);
    if (!['!', '.', '/', '#'].includes(sym)) {
      return {
        matched: true,
        reply: `Current prefix: *${prefix}*\nSupported prefixes: *!*, *.*, */*, *#*\nExample: *${prefix}setprefix .*`,
        reason: 'Command: setprefix hint',
      };
    }
    applyRuntimeConfigPatch(runtime, { menuPrefix: sym });
    return {
      matched: true,
      reply: `⌨️ Command prefix updated to *${sym}* (example: *${sym}menu*).`,
      reason: `Command: setprefix ${sym}`,
    };
  }
  if (cmd === 'anticall' || cmd === 'blockcalls' || cmd === 'blockcall') {
    const lower = arg.toLowerCase().trim();
    const current = Boolean(runtime.advancedConfig.capabilityToggles?.antiCall);
    const nextVal =
      lower === 'on' || lower === 'block' || lower === 'true'
        ? true
        : lower === 'off' || lower === 'unblock' || lower === 'false'
          ? false
          : !current;
    applyRuntimeAdvancedConfigPatch(runtime, {
      capabilityToggles: {
        ...runtime.advancedConfig.capabilityToggles,
        antiCall: nextVal,
      },
    });
    recordAuditEvent(
      runtime,
      'security',
      'command',
      nextVal ? 'Incoming call blocking enabled via command' : 'Incoming call blocking disabled via command'
    );
    return {
      matched: true,
      reply: nextVal
        ? `📵 *Incoming Calls Blocked:* ${runtime.config.botName} will automatically decline incoming WhatsApp voice & video calls and send a text notice.`
        : `📞 *Incoming Calls Allowed:* Call rejection is now disabled. Incoming WhatsApp calls will ring normally.`,
      reason: `Command: ${cmd} ${nextVal ? 'on' : 'off'}`,
    };
  }
  if (cmd === 'unblockcalls' || cmd === 'allowcalls') {
    applyRuntimeAdvancedConfigPatch(runtime, {
      capabilityToggles: {
        ...runtime.advancedConfig.capabilityToggles,
        antiCall: false,
      },
    });
    recordAuditEvent(runtime, 'security', 'command', 'Incoming call blocking disabled via command');
    return {
      matched: true,
      reply: `📞 *Incoming Calls Allowed:* Call rejection is now disabled. Incoming WhatsApp calls will ring normally.`,
      reason: 'Command: unblockcalls',
    };
  }
  if (cmd === 'antidelete') {
    const lower = arg.toLowerCase();
    const nextVal = lower === 'on' ? true : lower === 'off' ? false : !runtime.config.antiDeleteEnabled;
    applyRuntimeConfigPatch(runtime, { antiDeleteEnabled: nextVal });
    return {
      matched: true,
      reply: `🛡️ Anti-Delete recovery is now *${nextVal ? 'ON' : 'OFF'}*.`,
      reason: `Command: antidelete ${nextVal}`,
    };
  }
  if (cmd === 'antiviewonce') {
    const lower = arg.toLowerCase();
    const nextVal = lower === 'on' ? true : lower === 'off' ? false : !runtime.config.antiViewOnceEnabled;
    applyRuntimeConfigPatch(runtime, { antiViewOnceEnabled: nextVal });
    return {
      matched: true,
      reply: `👁️ View-Once capture is now *${nextVal ? 'ON' : 'OFF'}*.`,
      reason: `Command: antiviewonce ${nextVal}`,
    };
  }
  if (cmd === 'autostatusview') {
    const lower = arg.toLowerCase();
    const nextVal = lower === 'on' ? true : lower === 'off' ? false : !runtime.config.autoViewStatus;
    applyRuntimeConfigPatch(runtime, { autoViewStatus: nextVal });
    return {
      matched: true,
      reply: `👀 Auto-View Status is now *${nextVal ? 'ON' : 'OFF'}*.`,
      reason: `Command: autostatusview ${nextVal}`,
    };
  }
  if (cmd === 'autostatusreact') {
    const lower = arg.toLowerCase();
    const nextVal = lower === 'on' ? true : lower === 'off' ? false : !runtime.config.autoReactStatus;
    applyRuntimeConfigPatch(runtime, { autoReactStatus: nextVal });
    return {
      matched: true,
      reply: `❤️ Auto-React to Status is now *${nextVal ? 'ON' : 'OFF'}*.`,
      reason: `Command: autostatusreact ${nextVal}`,
    };
  }
  if (cmd === 'jid') {
    const ctxInfo = extractContextInfo(ctx?.rawMsg?.message);
    const quotedUser = ctxInfo?.participant || ctxInfo?.mentionedJid?.[0];
    return {
      matched: true,
      reply: [
        `🆔 *Chat JID:* \`${ctx?.remoteJid || 'app'}\``,
        quotedUser ? `👤 *Target JID:* \`${quotedUser}\`` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      reason: 'Command: jid',
    };
  }
  if (cmd === 'checkwa') {
    const digits = normalizePhone(arg);
    if (!digits || digits.length < 7 || digits.length > 15) {
      return {
        matched: true,
        reply: `Usage: *${prefix}checkwa 2348012345678* (include country code).`,
        reason: 'Command: checkwa hint',
      };
    }
    if (!ctx?.sock) {
      return { matched: true, reply: 'WhatsApp must be linked to check numbers.', reason: 'Command: checkwa' };
    }
    try {
      const results = await ctx.sock.onWhatsApp(`${digits}@s.whatsapp.net`);
      const match = results?.[0];
      return {
        matched: true,
        reply: match?.exists
          ? `✅ *+${digits}* is registered on WhatsApp (\`${match.jid}\`).`
          : `❌ *+${digits}* is not registered on WhatsApp.`,
        reason: 'Command: checkwa',
      };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Number check failed.' };
    }
  }
  if (cmd === 'afk') {
    if (arg.toLowerCase() === 'off') {
      runtime.afkReason = null;
      runtime.afkSince = null;
      runtime.afkRepliedChats.clear();
      saveRuntimeCache(runtime);
      return { matched: true, reply: '✅ AFK / Away mode turned *OFF*.', reason: 'Command: afk off' };
    }
    runtime.afkReason = arg || 'I am currently away from my phone and will reply soon.';
    runtime.afkSince = Date.now();
    runtime.afkRepliedChats.clear();
    saveRuntimeCache(runtime);
    return {
      matched: true,
      reply: `⏳ *AFK Mode Active*\nMessage: "${runtime.afkReason}"\nSending any normal message or typing *${prefix}afk off* will turn it off.`,
      reason: 'Command: afk on',
    };
  }
  if (cmd === 'status') {
    return {
      matched: true,
      reply: [
        `*${runtime.config.botName} Status*`,
        `• Created by: *${BOT_CREATOR_NAME}*`,
        `• Mode: *${(runtime.config.botMode || 'public').toUpperCase()}*`,
        `• Prefix: *${prefix}*`,
        `• Uptime: *${formatUptime(Date.now() - SERVER_STARTED_AT)}*`,
        `• Tone: *${runtime.config.tone}* (max ${runtime.config.maxWords} words)`,
        `• Anti-Delete: ${runtime.config.antiDeleteEnabled ? 'On' : 'Off'}`,
        `• View-Once Capture: ${runtime.config.antiViewOnceEnabled ? 'On' : 'Off'}`,
        `• Auto-Save Media: ${runtime.config.autoSaveMedia ? 'On' : 'Off'}`,
        `• Auto-View Status: ${runtime.config.autoViewStatus ? 'On' : 'Off'}`,
      ].join('\n'),
      reason: 'Command: status',
    };
  }
  if (cmd === 'vault') {
    return {
      matched: true,
      reply: [
        `*${runtime.config.botName} Vault*`,
        `• Deleted messages recovered: *${runtime.vaultStats.deleted}*`,
        `• View-Once captured: *${runtime.vaultStats.viewOnce}*`,
        `• Saved media items: *${runtime.vaultStats.media}*`,
        `Open the Vault tab in X-Corp AI to inspect or download any item.`,
      ].join('\n'),
      reason: 'Command: vault',
    };
  }

  // Save Status command (!savestatus)
  if (cmd === 'savestatus') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: 'WhatsApp must be linked to save status updates.', reason: 'Command: savestatus' };
    }
    const query = arg.toLowerCase();
    const candidate =
      (query
        ? [...runtime.recentStatuses]
            .reverse()
            .find(
              (s) =>
                s.authorName.toLowerCase().includes(query) ||
                (s.phone && s.phone.includes(normalizePhone(query)))
            )
        : runtime.recentStatuses[runtime.recentStatuses.length - 1]) ?? null;

    if (!candidate) {
      return {
        matched: true,
        reply: `No recent status captured yet. Once contacts post a status, type *${prefix}savestatus* (or *${prefix}savestatus Name*) to save it into your Vault.`,
        reason: 'Command: savestatus (empty)',
      };
    }

    let mediaId = candidate.mediaId;
    let fileSize = candidate.fileSize;
    let mimeType = candidate.mimeType || 'application/octet-stream';
    const mediaType = candidate.mediaType;

    if (mediaType !== 'text' && !mediaId) {
      const buf = await downloadBaileysBuffer(ctx.sock, candidate.rawMsg);
      if (buf && buf.length > 0) {
        const saved = saveMediaFile(runtime.uid, buf, mediaType, mimeType);
        mediaId = saved.mediaId;
        fileSize = saved.fileSize;
        candidate.mediaId = mediaId;
        candidate.fileSize = fileSize;
      }
    }

    const item: VaultItem = {
      id: makeId('stat'),
      kind: 'media',
      contactName: `${candidate.authorName} (Status)`,
      phone: candidate.phone,
      mediaType,
      ...(candidate.caption ? { caption: candidate.caption } : {}),
      ...(mediaId ? { mediaId, mimeType, fileSize } : { textContent: candidate.caption || '[Status update]' }),
      timestamp: new Date().toISOString(),
    };
    runtime.pendingVaultItems = [...runtime.pendingVaultItems, item].slice(-50);
    runtime.vaultStats.media += 1;

    if (mediaId && mediaType !== 'text') {
      const mediaData = readMediaBuffer(runtime.uid, mediaId);
      if (mediaData) {
        const cap = `💾 *Status Saved to Vault*\n*From:* ${candidate.authorName}${candidate.caption ? `\n*Caption:* ${candidate.caption}` : ''}`;
        await sendMediaOrTextToJid(
          runtime,
          ctx.sock,
          ctx.remoteJid,
          buildMediaPayload(mediaData.buffer, mediaData.mediaType, mediaData.mimeType, cap),
          ctx.rawMsg
        );
        return {
          matched: true,
          reply: `Saved status (${mediaType}) from ${candidate.authorName} to Vault`,
          alreadySentOnWhatsApp: true,
          reason: 'Command: savestatus',
        };
      }
    }

    return {
      matched: true,
      reply: `💾 *Status Saved to Vault*\n*From:* ${candidate.authorName}\n*Text:* ${candidate.caption || '[Status]'}`,
      reason: 'Command: savestatus',
    };
  }

  // Get Profile Picture (!getpp)
  if (cmd === 'getpp' || cmd === 'pp') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: 'WhatsApp must be linked to fetch profile photos.', reason: 'Command: getpp' };
    }
    const target = extractTargetParticipant(ctx.rawMsg, arg) || ctx.remoteJid;
    try {
      const ppUrl = await ctx.sock.profilePictureUrl(target, 'image');
      if (!ppUrl) {
        return { matched: true, reply: 'No profile photo available (may be hidden by privacy settings).', reason: 'Command: getpp' };
      }
      const imgRes = await fetch(ppUrl);
      if (!imgRes.ok) throw new Error('Could not download profile photo');
      const buf = Buffer.from(await imgRes.arrayBuffer());
      await sendMediaOrTextToJid(
        runtime,
        ctx.sock,
        ctx.remoteJid,
        { image: buf, caption: `🖼️ Profile picture for ${target.split('@')[0]}` },
        ctx.rawMsg
      );
      return {
        matched: true,
        reply: `Fetched profile photo for ${target.split('@')[0]}`,
        alreadySentOnWhatsApp: true,
        reason: 'Command: getpp',
      };
    } catch {
      return {
        matched: true,
        reply: 'Could not fetch that profile photo (the user may have hidden their DP in privacy settings).',
        reason: 'Command: getpp',
      };
    }
  }

  // Image/Video to WhatsApp Sticker (.sticker / !sticker)
  if (cmd === 'sticker' || cmd === 's' || cmd === 'stiker') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: `Reply to a photo or short video on WhatsApp with *${prefix}sticker*.`, reason: 'Command: sticker' };
    }
    const ctxInfo = extractContextInfo(ctx.rawMsg?.message);
    const quotedId = ctxInfo?.stanzaId;
    const quotedMsg = ctxInfo?.quotedMessage;
    let buf: Buffer | null = null;
    let ext = 'png';

    const ownDesc = detectMediaDescriptor(ctx.rawMsg?.message);
    if (ownDesc.mediaType === 'image' || ownDesc.mediaType === 'video' || ownDesc.mediaType === 'sticker') {
      buf = await downloadBaileysBuffer(ctx.sock, ctx.rawMsg!);
      ext = ownDesc.mediaType === 'video' ? 'mp4' : ownDesc.mediaType === 'sticker' ? 'webp' : 'png';
    }
    if (!buf && quotedId) {
      const archived = runtime.messageArchive.get(quotedId);
      if (archived?.mediaId && (archived.mediaType === 'image' || archived.mediaType === 'video' || archived.mediaType === 'sticker')) {
        const read = readMediaBuffer(runtime.uid, archived.mediaId);
        if (read) {
          buf = read.buffer;
          ext = archived.mediaType === 'video' ? 'mp4' : archived.mediaType === 'sticker' ? 'webp' : 'png';
        }
      }
    }
    if (!buf && quotedMsg) {
      const qDesc = detectMediaDescriptor(quotedMsg);
      if (qDesc.mediaType === 'image' || qDesc.mediaType === 'video' || qDesc.mediaType === 'sticker') {
        buf = await downloadBaileysBuffer(ctx.sock, {
          key: { remoteJid: ctx.remoteJid, id: quotedId || makeId('stk') },
          message: quotedMsg,
        } as WAMessage);
        ext = qDesc.mediaType === 'video' ? 'mp4' : qDesc.mediaType === 'sticker' ? 'webp' : 'png';
      }
    }
    if (!buf) {
      return { matched: true, reply: `Reply to an image or short video with *${prefix}sticker*.`, reason: 'Command: sticker (no media)' };
    }
    try {
      ctx.onWillReply?.();
      const webpBuf = await convertMediaToStickerWebp(buf, ext);
      await sendMediaOrTextToJid(runtime, ctx.sock, ctx.remoteJid, { sticker: webpBuf }, ctx.rawMsg);
      return { matched: true, reply: 'Sent WhatsApp sticker', alreadySentOnWhatsApp: true, reason: 'Command: sticker' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      recordRuntimeError(runtime, 'sticker', msg);
      return { matched: true, reply: `⚠️ Could not create sticker: ${msg}`, reason: 'Command: sticker error' };
    }
  }

  // Sticker to Image (!toimage / !toimg)
  if (cmd === 'toimage' || cmd === 'toimg') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: 'Reply to a sticker with *!toimage* on WhatsApp.', reason: 'Command: toimage' };
    }
    const ctxInfo = extractContextInfo(ctx.rawMsg?.message);
    const quotedId = ctxInfo?.stanzaId;
    const quotedMsg = ctxInfo?.quotedMessage;
    let buf: Buffer | null = null;

    if (quotedId) {
      const archived = runtime.messageArchive.get(quotedId);
      if (archived?.mediaId && (archived.mediaType === 'sticker' || archived.mediaType === 'image')) {
        buf = readMediaBuffer(runtime.uid, archived.mediaId)?.buffer ?? null;
      }
    }
    if (!buf && quotedMsg) {
      const qDesc = detectMediaDescriptor(quotedMsg);
      if (qDesc.mediaType === 'sticker' || qDesc.mediaType === 'image') {
        buf = await downloadBaileysBuffer(ctx.sock, {
          key: { remoteJid: ctx.remoteJid, id: quotedId || makeId('st') },
          message: quotedMsg,
        } as WAMessage);
      }
    }
    if (!buf) {
      return { matched: true, reply: `Reply directly to a sticker with *${prefix}toimage*.`, reason: 'Command: toimage (no sticker)' };
    }
    const pngBuf = await convertStickerToPngBuffer(buf);
    await sendMediaOrTextToJid(
      runtime,
      ctx.sock,
      ctx.remoteJid,
      { image: pngBuf, caption: '🖼️ Converted sticker to image.' },
      ctx.rawMsg
    );
    return {
      matched: true,
      reply: 'Converted sticker to image',
      alreadySentOnWhatsApp: true,
      reason: 'Command: toimage',
    };
  }

  // Generate QR Code (!qr)
  if (cmd === 'qr') {
    const ctxInfo = extractContextInfo(ctx?.rawMsg?.message);
    const quotedText = ctxInfo?.quotedMessage ? extractWhatsAppText({ message: ctxInfo.quotedMessage }).trim() : '';
    const qrContent = arg || quotedText;
    if (!qrContent) {
      return { matched: true, reply: `Usage: *${prefix}qr https://example.com*`, reason: 'Command: qr hint' };
    }
    try {
      const qrBuf = await QRCode.toBuffer(qrContent.slice(0, 1000), { width: 512, margin: 2 });
      if (ctx?.sock && ctx.remoteJid) {
        await sendMediaOrTextToJid(
          runtime,
          ctx.sock,
          ctx.remoteJid,
          { image: qrBuf, caption: `📲 *QR Code Generated*\n${qrContent.slice(0, 200)}` },
          ctx.rawMsg
        );
        return {
          matched: true,
          reply: 'Generated QR code image',
          alreadySentOnWhatsApp: true,
          reason: 'Command: qr',
        };
      }
      return { matched: true, reply: `QR code ready for: ${qrContent}`, reason: 'Command: qr' };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Failed to generate QR code.' };
    }
  }

  // Text-to-Speech voice note (!tts / !speak)
  if (cmd === 'tts' || cmd === 'speak') {
    if (cmd === 'tts' && /^(voices|list)$/i.test(arg.trim())) {
      return {
        matched: true,
        reply: formatVoiceChoicesForWhatsApp(runtime.config.ttsVoice),
        reason: 'Command: tts voices',
      };
    }
    const ctxInfo = extractContextInfo(ctx?.rawMsg?.message);
    const quotedText = ctxInfo?.quotedMessage ? extractWhatsAppText({ message: ctxInfo.quotedMessage }).trim() : '';
    const parsedInput = cmd === 'tts'
      ? parseTtsCommandInput(arg, runtime.config.ttsLanguage || 'en', runtime.config.ttsVoice || DEFAULT_AI_VOICE_ID)
      : {
          lang: runtime.config.ttsLanguage || 'en',
          voice: resolveAiVoice(runtime.config.ttsVoice).id,
          text: arg.trim(),
        };
    const ttsText = (parsedInput.text || quotedText).trim();
    const ttsLang = parsedInput.lang || runtime.config.ttsLanguage || 'en';
    const ttsVoice = parsedInput.voice;
    if (!ttsText) {
      return {
        matched: true,
        reply: `Usage: *${prefix}${cmd} Hello everyone!*\nTry a voice: *${prefix}tts kore Hi!*, *${prefix}tts puck Hey!*, or *${prefix}tts voices* to see all choices.`,
        reason: `Command: ${cmd} hint`,
      };
    }
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: `🔊 TTS ready (${ttsVoice}, ${ttsLang}): "${ttsText.slice(0, 120)}"`, reason: `Command: ${cmd}` };
    }
    try {
      ctx.onWillReply?.();
      const vn = await synthesizeVoiceNote(ttsText, ttsLang, {
        voice: ttsVoice,
        audioAi: process.env.GEMINI_API_KEY?.trim() ? audioAi : null,
      });
      await sendMediaOrTextToJid(
        runtime,
        ctx.sock,
        ctx.remoteJid,
        {
          audio: vn.buffer,
          mimetype: vn.mimetype,
          ptt: vn.ptt,
          seconds: vn.seconds,
          ...(vn.waveform ? { waveform: vn.waveform } : {}),
        },
        ctx.rawMsg
      );
      return {
        matched: true,
        reply: `Sent voice note (${vn.voiceUsed}, ${vn.seconds}s, ${ttsLang}) for "${ttsText.slice(0, 50)}"`,
        alreadySentOnWhatsApp: true,
        reason: `Command: ${cmd}`,
      };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Failed to generate voice audio.' };
    }
  }

  // Text-to-Sticker (!ttp <text>)
  if (cmd === 'ttp' || cmd === 'textsticker') {
    const ctxInfo = extractContextInfo(ctx?.rawMsg?.message);
    const quotedText = ctxInfo?.quotedMessage ? extractWhatsAppText({ message: ctxInfo.quotedMessage }).trim() : '';
    const stkText = (arg || quotedText).trim();
    if (!stkText) {
      return { matched: true, reply: `Usage: *${prefix}ttp Hello Boss!* (or reply to a text message)`, reason: 'Command: ttp hint' };
    }
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: `🎨 Text sticker generated for "${stkText.slice(0, 40)}"`, reason: 'Command: ttp' };
    }
    try {
      ctx.onWillReply?.();
      const webpBuf = await createTextStickerWebp(stkText);
      await sendMediaOrTextToJid(runtime, ctx.sock, ctx.remoteJid, { sticker: webpBuf }, ctx.rawMsg);
      return {
        matched: true,
        reply: `Sent text sticker for "${stkText.slice(0, 40)}"`,
        alreadySentOnWhatsApp: true,
        reason: 'Command: ttp',
      };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Failed to generate text sticker.' };
    }
  }

  // Image Search (!img <query>)
  if (cmd === 'img' || cmd === 'image') {
    if (!arg) {
      return { matched: true, reply: `Usage: *${prefix}img Golden Gate Bridge*`, reason: 'Command: img hint' };
    }
    try {
      ctx?.onWillReply?.();
      const found = await searchWikimediaImages(arg);
      if (!found) {
        return { matched: true, reply: `🖼️ No safe image match found for "${arg}". Try another search term.`, reason: 'Command: img (no match)' };
      }
      if (ctx?.sock && ctx.remoteJid) {
        await sendMediaOrTextToJid(
          runtime,
          ctx.sock,
          ctx.remoteJid,
          { image: found.buffer, caption: `🖼️ *${found.title}*\nQuery: ${arg}` },
          ctx.rawMsg
        );
        return { matched: true, reply: `Sent image for "${arg}"`, alreadySentOnWhatsApp: true, reason: 'Command: img' };
      }
      return { matched: true, reply: `🖼️ Found image *${found.title}* (${found.sourceUrl})`, reason: 'Command: img' };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Image search failed.' };
    }
  }

  // Media File Inspection (!mediainfo)
  if (cmd === 'mediainfo' || cmd === 'minfo') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: `Reply to any photo, audio, video, sticker, or document with *${prefix}mediainfo*.`, reason: 'Command: mediainfo hint' };
    }
    const ctxInfo = extractContextInfo(ctx.rawMsg?.message);
    const quotedId = ctxInfo?.stanzaId;
    const archived = quotedId ? runtime.messageArchive.get(quotedId) : undefined;
    let buf: Buffer | null = null;
    let mimeType = archived?.mimeType || 'application/octet-stream';
    let mediaType: VaultMediaType = archived?.mediaType || 'document';
    let fileNameHint: string | undefined;

    const ownDesc = detectMediaDescriptor(ctx.rawMsg?.message);
    if (ownDesc.mediaType !== 'text') {
      buf = await downloadBaileysBuffer(ctx.sock, ctx.rawMsg!);
      mimeType = ownDesc.mimeType;
      mediaType = ownDesc.mediaType;
      fileNameHint = unwrapMessageContent(ctx.rawMsg?.message)?.documentMessage?.fileName ?? undefined;
    }
    if (!buf && archived?.mediaId) {
      const stored = readMediaBuffer(runtime.uid, archived.mediaId);
      if (stored) {
        buf = stored.buffer;
        mimeType = stored.mimeType;
        mediaType = stored.mediaType;
      }
    }
    if (!buf && ctxInfo?.quotedMessage) {
      const qDesc = detectMediaDescriptor(ctxInfo.quotedMessage);
      if (qDesc.mediaType !== 'text') {
        buf = await downloadBaileysBuffer(ctx.sock, {
          key: { remoteJid: ctx.remoteJid, id: quotedId || makeId('mi') },
          message: ctxInfo.quotedMessage,
        } as WAMessage);
        mimeType = qDesc.mimeType;
        mediaType = qDesc.mediaType;
        fileNameHint = unwrapMessageContent(ctxInfo.quotedMessage)?.documentMessage?.fileName ?? undefined;
      }
    }
    if (!buf) {
      return { matched: true, reply: `Reply to an image, audio, video, sticker, or document with *${prefix}mediainfo*.`, reason: 'Command: mediainfo (no media)' };
    }
    const infoReport = await probeMediaBufferInfo(buf, mimeType, mediaType, fileNameHint);
    return { matched: true, reply: infoReport, reason: 'Command: mediainfo' };
  }

  if (cmd === 'premium' || cmd === 'plan' || cmd === 'subscribe' || cmd === 'billing') {
    const snap = buildPremiumStatusSnapshot(runtime.premium, isRuntimeAdminExempt(runtime));
    return {
      matched: true,
      reply: formatPremiumPaymentInfoForWhatsApp(snap),
      reason: 'Command: premium',
    };
  }

  // Persisted Scheduled Message (!schedule 30m John | Hello!)
  if (cmd === 'schedule') {
    const sep = arg.indexOf('|');
    if (sep === -1) {
      return {
        matched: true,
        reply: `Usage: *${prefix}schedule 30m John | Good morning!* or *${prefix}schedule 2026-12-25 09:00 Family | Merry Christmas!*`,
        reason: 'Command: schedule hint',
      };
    }
    const left = arg.slice(0, sep).trim();
    const msgBody = arg.slice(sep + 1).trim();
    let sendAtMs: number | null = null;
    let targetQuery = '';

    const relMatch = left.match(/^(\d+)\s*(m|min|mins|h|hr|hrs|d|day|days)\s+(.+)$/i);
    if (relMatch) {
      const amt = Number(relMatch[1]);
      const unit = relMatch[2].toLowerCase();
      const mult = unit.startsWith('d') ? 86400000 : unit.startsWith('h') ? 3600000 : 60000;
      sendAtMs = Date.now() + Math.max(60000, amt * mult);
      targetQuery = relMatch[3].trim();
    } else {
      const isoMatch = left.match(/^(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2})?)\s+(.+)$/);
      if (isoMatch) {
        const parsed = Date.parse(isoMatch[1]);
        if (Number.isFinite(parsed)) {
          sendAtMs = parsed;
          targetQuery = isoMatch[2].trim();
        }
      }
    }
    if (!sendAtMs || !targetQuery || !msgBody) {
      return {
        matched: true,
        reply: `Could not parse schedule time. Example: *${prefix}schedule 45m Mary | Don't forget our call!*`,
        reason: 'Command: schedule hint',
      };
    }
    const resolvedTarget =
      targetQuery.toLowerCase() === 'here' || targetQuery.toLowerCase() === 'me'
        ? ctx?.remoteJid || targetQuery
        : targetQuery;
    const task: ScheduledTask = {
      id: makeId('sch'),
      targetJid: resolvedTarget,
      targetLabel: targetQuery,
      message: msgBody,
      sendAt: new Date(sendAtMs).toISOString(),
      repeat: 'none',
      enabled: true,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    runtime.scheduledTasks = [...runtime.scheduledTasks, task].slice(-100);
    recordAuditEvent(runtime, 'admin', 'command:schedule', `Scheduled message to ${targetQuery} for ${task.sendAt}`);
    saveRuntimeCache(runtime);
    return {
      matched: true,
      reply: `🗓️ *Scheduled Message Saved*\n• Target: *${targetQuery}*\n• Time: *${new Date(sendAtMs).toLocaleString()}*\n• Message: "${msgBody.slice(0, 120)}"`,
      reason: 'Command: schedule',
    };
  }

  // Whitelist / Blacklist Contacts from Auto-Reply (!whitelist / !blacklist)
  if (cmd === 'whitelist' || cmd === 'blacklist') {
    const query = arg.trim();
    const targetDigits = normalizePhone(query) || (!ctx?.remoteJid?.endsWith('@g.us') ? normalizePhone(ctx?.remoteJid?.split('@')[0]) : '');
    const targetName = query && !/^\+?\d+$/.test(query) ? query : senderName;
    if (!targetDigits && !query) {
      return { matched: true, reply: `Usage: *${prefix}${cmd} 2348012345678* or *${prefix}${cmd} John*`, reason: `Command: ${cmd} hint` };
    }
    const isBlock = cmd === 'blacklist';
    const idx = runtime.contacts.findIndex(
      (c) =>
        (targetDigits && normalizePhone(c.phone) === targetDigits) ||
        (targetName && c.name.toLowerCase() === targetName.toLowerCase())
    );
    if (idx !== -1) {
      runtime.contacts[idx] = {
        ...runtime.contacts[idx],
        enabled: !isBlock,
        blocked: isBlock,
      };
    } else {
      runtime.contacts.push({
        id: makeId('ct'),
        name: targetName || `+${targetDigits}`,
        phone: targetDigits || undefined,
        relationship: isBlock ? 'Excluded' : 'Whitelisted',
        customInstruction: '',
        enabled: !isBlock,
        blocked: isBlock,
        messageCount: 0,
      });
    }
    recordAuditEvent(runtime, 'admin', `command:${cmd}`, `${isBlock ? 'Blacklisted' : 'Whitelisted'} ${targetName || targetDigits}`);
    saveRuntimeCache(runtime);
    return {
      matched: true,
      reply: isBlock
        ? `🚫 *${targetName || targetDigits}* added to Auto-Reply Blacklist.`
        : `✅ *${targetName || targetDigits}* added to Auto-Reply Whitelist.`,
      reason: `Command: ${cmd}`,
    };
  }

  // Group & Shield commands
  const groupCommands = new Set([
    'groupinfo',
    'ginfo',
    'listadmins',
    'grouplink',
    'revoke',
    'tagall',
    'hidetag',
    'tagadmins',
    'lock',
    'unlock',
    'groupname',
    'groupdesc',
    'setrules',
    'rules',
    'groupsummary',
    'promote',
    'demote',
    'kick',
    'add',
    'leave',
    'antilink',
  ]);

  if (groupCommands.has(cmd)) {
    if (!ctx?.sock || !ctx.remoteJid || !ctx.remoteJid.endsWith('@g.us')) {
      return {
        matched: true,
        reply: `👥 *${prefix}${cmd}* can only be used inside a WhatsApp group.`,
        reason: `Command: ${cmd} (not a group)`,
      };
    }
    const groupJid = ctx.remoteJid;
    const sock = ctx.sock;

    if (cmd === 'antilink') {
      const lower = arg.toLowerCase();
      const enable = lower === 'on' ? true : lower === 'off' ? false : !runtime.antiLinkGroups.has(groupJid);
      if (enable) runtime.antiLinkGroups.add(groupJid);
      else runtime.antiLinkGroups.delete(groupJid);
      saveRuntimeCache(runtime);
      return {
        matched: true,
        reply: `🛡️ Group Anti-Link is now *${enable ? 'ON' : 'OFF'}*. WhatsApp group invite links posted by non-admins will be ${enable ? 'removed automatically' : 'allowed'}.`,
        reason: `Command: antilink ${enable}`,
      };
    }

    if (cmd === 'setrules') {
      if (!arg) {
        return { matched: true, reply: `Usage: *${prefix}setrules 1. Be respectful. 2. No spam links.*`, reason: 'Command: setrules hint' };
      }
      const existing = runtime.groupConfigs.get(groupJid);
      const subject = existing?.subject || (await getCachedGroupMetadata(runtime, sock, groupJid))?.subject || groupJid;
      runtime.groupConfigs.set(groupJid, {
        id: existing?.id || groupJid.replace(/[^a-zA-Z0-9_-]/g, '_'),
        groupJid,
        subject,
        status: existing?.status ?? 'allowed',
        replyTrigger: existing?.replyTrigger ?? 'mention',
        customInstruction: existing?.customInstruction ?? '',
        enabled: existing?.enabled ?? true,
        welcomeEnabled: existing?.welcomeEnabled ?? false,
        welcomeMessage: existing?.welcomeMessage ?? 'Welcome {{user}} to {{group}}!',
        goodbyeEnabled: existing?.goodbyeEnabled ?? false,
        goodbyeMessage: existing?.goodbyeMessage ?? 'Goodbye {{user}}, we will miss you in {{group}}.',
        antiLinkEnabled: existing?.antiLinkEnabled ?? false,
        antiSpamEnabled: existing?.antiSpamEnabled ?? false,
        personality: existing?.personality ?? '',
        language: existing?.language ?? '',
        groupRules: arg,
        messageCount: existing?.messageCount ?? 0,
        replyCount: existing?.replyCount ?? 0,
        lastActiveAt: new Date().toISOString(),
      });
      recordAuditEvent(runtime, 'admin', 'command:setrules', `Updated group rules for ${subject}`);
      saveRuntimeCache(runtime);
      return {
        matched: true,
        reply: `📜 *Group Rules Updated for ${subject}:*\n${arg}`,
        reason: 'Command: setrules',
      };
    }

    if (cmd === 'rules') {
      const existing = runtime.groupConfigs.get(groupJid);
      const savedRules = existing?.groupRules?.trim();
      if (savedRules) {
        return {
          matched: true,
          reply: `📜 *Group Rules (${existing?.subject || 'Group'}):*\n${savedRules}`,
          reason: 'Command: rules',
        };
      }
      const meta = await getCachedGroupMetadata(runtime, sock, groupJid);
      if (meta?.desc?.trim()) {
        return {
          matched: true,
          reply: `📜 *Group Description / Rules (${meta.subject}):*\n${meta.desc.trim().slice(0, 800)}`,
          reason: 'Command: rules',
        };
      }
      return {
        matched: true,
        reply: `📜 No rules configured yet for this group. Admins/owner can set them with *${prefix}setrules ...*.`,
        reason: 'Command: rules',
      };
    }

    if (cmd === 'groupsummary') {
      const archived = Array.from(runtime.messageArchive.values())
        .filter((m) => m.remoteJid === groupJid && (m.textContent || m.caption))
        .slice(-25);
      if (archived.length === 0) {
        return { matched: true, reply: '📭 No recent archived messages in this group yet to summarize.', reason: 'Command: groupsummary' };
      }
      const transcript = archived
        .map((m) => `${m.senderName}: ${(m.textContent || m.caption || '').slice(0, 180)}`)
        .join('\n');
      if (!process.env.GEMINI_API_KEY) {
        return { matched: true, reply: `📋 *Recent Group Messages (${archived.length}):*\n${transcript.slice(0, 1200)}`, reason: 'Command: groupsummary' };
      }
      const summaryQuota = consumeDailyAiQuota(runtime, 'text');
      if (!summaryQuota.allowed) {
        return {
          matched: true,
          reply: `Daily AI limit reached (${summaryQuota.used}/${summaryQuota.limit}). Resets at ${summaryQuota.resetsAtUtc.slice(11, 16)} UTC.`,
          reason: 'Daily quota limit reached',
        };
      }
      ctx?.onWillReply?.();
      const resp = await callGeminiWithResilience({
        primaryModel: 'gemini-3.5-flash-lite',
        fallbackModels: ['gemini-4-hydrogen', 'gemini-3.5-flash'],
        contents: `Summarize this recent WhatsApp group discussion into 3-5 clear bullet points (key topics, questions, and decisions):\n\n${transcript}`,
        contextTag: 'cmd:groupsummary',
        timeoutMs: 22000,
        onAudit: (ev) => recordAuditEvent(runtime, ev.category, 'cmd:groupsummary', ev.summary, ev),
      });
      return { matched: true, reply: `📋 *Group Summary (${archived.length} messages):*\n${resp.text.trim()}`, reason: 'Command: groupsummary' };
    }

    try {
      const meta = await getCachedGroupMetadata(runtime, sock, groupJid);
      if (!meta) throw new Error('Could not fetch group info.');
      const participants = meta.participants ?? [];
      const admins = participants.filter((p) => p.admin === 'admin' || p.admin === 'superadmin');

      if (cmd === 'groupinfo' || cmd === 'ginfo') {
        return {
          matched: true,
          reply: [
            `👥 *${meta.subject}*`,
            `• Members: *${participants.length}*`,
            `• Admins: *${admins.length}*`,
            `• Messaging: *${meta.announce ? 'Admins Only (Locked)' : 'All Members'}*`,
            `• Anti-Link Shield: *${runtime.antiLinkGroups.has(groupJid) ? 'On' : 'Off'}*`,
            meta.desc ? `\n*Description:*\n${meta.desc.slice(0, 350)}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
          reason: 'Command: groupinfo',
        };
      }

      if (cmd === 'listadmins' || cmd === 'tagadmins') {
        const mentionJids = admins.map((a) => a.id);
        const listText = admins.map((a, idx) => `${idx + 1}. @${a.id.split('@')[0]}`).join('\n');
        const msgText =
          cmd === 'tagadmins' && arg
            ? `👑 *Admins:* ${arg}\n\n${listText}`
            : `👑 *Group Admins (${admins.length}):*\n${listText}`;
        await sendMediaOrTextToJid(runtime, sock, groupJid, { text: msgText, mentions: mentionJids }, ctx.rawMsg);
        return { matched: true, reply: 'Tagged group admins', alreadySentOnWhatsApp: true, reason: `Command: ${cmd}` };
      }

      if (cmd === 'grouplink') {
        const code = await sock.groupInviteCode(groupJid);
        return {
          matched: true,
          reply: `🔗 *Group Invite Link:*\nhttps://chat.whatsapp.com/${code}`,
          reason: 'Command: grouplink',
        };
      }

      if (cmd === 'revoke') {
        const res = await manageWhatsAppGroupAction(runtime, sock, { action: 'revoke_invite_link', group: groupJid });
        return { matched: true, reply: res.ok ? `🔄 ${res.summary}` : `⚠️ ${res.summary}`, reason: 'Command: revoke' };
      }

      if (cmd === 'leave') {
        const res = await manageWhatsAppGroupAction(runtime, sock, { action: 'leave', group: groupJid });
        return { matched: true, reply: res.ok ? `👋 ${res.summary}` : `⚠️ ${res.summary}`, alreadySentOnWhatsApp: res.ok, reason: 'Command: leave' };
      }

      if (cmd === 'add') {
        const members = arg.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
        if (members.length === 0) {
          return { matched: true, reply: `Usage: *${prefix}add 2348012345678* (or contact name)`, reason: 'Command: add hint' };
        }
        const res = await manageWhatsAppGroupAction(runtime, sock, { action: 'add_member', group: groupJid, members });
        return { matched: true, reply: res.ok ? `✅ ${res.summary}` : `⚠️ ${res.summary}`, reason: 'Command: add' };
      }

      if (cmd === 'tagall') {
        const mentionJids = participants.map((p) => p.id);
        const header = arg ? `📢 *${arg}*\n\n` : '📢 *Group Mention*\n\n';
        const tags = mentionJids.map((id) => `@${id.split('@')[0]}`).join(' ');
        await sendMediaOrTextToJid(runtime, sock, groupJid, { text: `${header}${tags}`, mentions: mentionJids }, ctx.rawMsg);
        return { matched: true, reply: `Mentioned ${mentionJids.length} members`, alreadySentOnWhatsApp: true, reason: 'Command: tagall' };
      }

      if (cmd === 'hidetag') {
        const mentionJids = participants.map((p) => p.id);
        await sendMediaOrTextToJid(
          runtime,
          sock,
          groupJid,
          { text: arg || '📢 Announcement for everyone.', mentions: mentionJids },
          ctx.rawMsg
        );
        return { matched: true, reply: `Sent silent hidetag to ${mentionJids.length} members`, alreadySentOnWhatsApp: true, reason: 'Command: hidetag' };
      }

      if (cmd === 'lock') {
        await sock.groupSettingUpdate(groupJid, 'announcement');
        return { matched: true, reply: '🔒 Group locked — only admins can send messages now.', reason: 'Command: lock' };
      }

      if (cmd === 'unlock') {
        await sock.groupSettingUpdate(groupJid, 'not_announcement');
        return { matched: true, reply: '🔓 Group unlocked — all members can chat now.', reason: 'Command: unlock' };
      }

      if (cmd === 'groupname') {
        if (!arg) return { matched: true, reply: `Usage: *${prefix}groupname New Group Title*`, reason: 'Command: groupname hint' };
        await sock.groupUpdateSubject(groupJid, arg.slice(0, 100));
        return { matched: true, reply: `✏️ Group renamed to *${arg.slice(0, 100)}*.`, reason: 'Command: groupname' };
      }

      if (cmd === 'groupdesc') {
        if (!arg) return { matched: true, reply: `Usage: *${prefix}groupdesc New description text*`, reason: 'Command: groupdesc hint' };
        await sock.groupUpdateDescription(groupJid, arg);
        return { matched: true, reply: '📝 Group description updated.', reason: 'Command: groupdesc' };
      }

      if (cmd === 'promote' || cmd === 'demote' || cmd === 'kick') {
        const target = extractTargetParticipant(ctx.rawMsg, arg);
        if (!target) {
          return {
            matched: true,
            reply: `Reply to a member's message or @mention them with *${prefix}${cmd}*.`,
            reason: `Command: ${cmd} (no target)`,
          };
        }
        const action = cmd === 'kick' ? 'remove' : cmd;
        await sock.groupParticipantsUpdate(groupJid, [target], action);
        const verb = cmd === 'kick' ? 'removed from the group' : cmd === 'promote' ? 'promoted to admin' : 'demoted from admin';
        await sendMediaOrTextToJid(
          runtime,
          sock,
          groupJid,
          { text: `✅ @${target.split('@')[0]} has been ${verb}.`, mentions: [target] },
          ctx.rawMsg
        );
        return { matched: true, reply: `${cmd} executed`, alreadySentOnWhatsApp: true, reason: `Command: ${cmd}` };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Group action failed.';
      return {
        matched: true,
        reply: `⚠️ Could not complete *${prefix}${cmd}*: make sure your WhatsApp account is an admin in this group. (${msg})`,
        reason: `Command: ${cmd} error`,
      };
    }
  }

  // Delete / unsend message (!del)
  if (cmd === 'del' || cmd === 'delete') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: 'Reply to a message on WhatsApp with *!del*.', reason: 'Command: del' };
    }
    const forMeOnly = arg.toLowerCase() === 'forme' || arg.toLowerCase() === 'me';
    const res = await deleteWhatsAppMessageAction(runtime, ctx.sock, { forMeOnly, ctx });
    return {
      matched: true,
      reply: res.ok ? res.summary : `⚠️ ${res.summary}`,
      alreadySentOnWhatsApp: res.ok,
      reason: 'Command: del',
    };
  }

  // Power Tools: Weather, Currency, Crypto, GitHub, Wiki, Bible, Password, Base64, Binary, UUID
  if (cmd === 'weather') {
    if (!arg) return { matched: true, reply: `Usage: *${prefix}weather Lagos*`, reason: 'Command: weather hint' };
    try {
      const geoRes = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(arg)}&count=1&language=en&format=json`);
      const geo = (await geoRes.json()) as {
        results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
      };
      const place = geo.results?.[0];
      if (!place) {
        return { matched: true, reply: `Could not find location "${arg}". Try a major city name.`, reason: 'Command: weather' };
      }
      const wxRes = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code&timezone=auto`
      );
      const wx = (await wxRes.json()) as {
        current?: {
          temperature_2m: number;
          relative_humidity_2m: number;
          apparent_temperature: number;
          wind_speed_10m: number;
          weather_code: number;
        };
      };
      const cur = wx.current;
      if (!cur) throw new Error('Weather data unavailable.');
      const label = WMO_WEATHER_LABELS[cur.weather_code] ?? '🌡️ Current conditions';
      return {
        matched: true,
        reply: [
          `🌍 *Weather in ${place.name}${place.country ? `, ${place.country}` : ''}*`,
          `${label}`,
          `• Temp: *${cur.temperature_2m}°C* (feels like ${cur.apparent_temperature}°C)`,
          `• Humidity: *${cur.relative_humidity_2m}%*`,
          `• Wind: *${cur.wind_speed_10m} km/h*`,
        ].join('\n'),
        reason: 'Command: weather',
      };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Failed to fetch weather.' };
    }
  }

  if (cmd === 'currency' || cmd === 'fx') {
    const tokens = arg.toUpperCase().split(/\s+/).filter(Boolean);
    let amount = 1;
    let from = 'USD';
    let to = 'NGN';
    if (tokens.length >= 3 && !Number.isNaN(Number(tokens[0]))) {
      amount = Number(tokens[0]);
      from = tokens[1];
      to = tokens[2];
    } else if (tokens.length === 2) {
      from = tokens[0];
      to = tokens[1];
    } else {
      return {
        matched: true,
        reply: `Usage: *${prefix}currency 100 USD NGN* or *${prefix}currency EUR GBP*`,
        reason: 'Command: currency hint',
      };
    }
    try {
      const fxRes = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`);
      const fx = (await fxRes.json()) as { result?: string; rates?: Record<string, number> };
      const rate = fx.rates?.[to];
      if (!rate) {
        return { matched: true, reply: `Could not find exchange rate for ${from} → ${to}.`, reason: 'Command: currency' };
      }
      const total = amount * rate;
      return {
        matched: true,
        reply: `💱 *${amount.toLocaleString()} ${from}* = *${total.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${to}*\n(1 ${from} = ${rate.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${to})`,
        reason: 'Command: currency',
      };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Exchange rate lookup failed.' };
    }
  }

  if (cmd === 'crypto') {
    const key = (arg || 'btc').toLowerCase().trim();
    const coinId = CRYPTO_ALIASES[key] || key.replace(/\s+/g, '-');
    try {
      const res = await fetch(
        `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coinId)}&vs_currencies=usd,ngn,eur&include_24hr_change=true`
      );
      const data = (await res.json()) as Record<string, { usd?: number; ngn?: number; eur?: number; usd_24h_change?: number }>;
      const entry = data[coinId];
      if (!entry || entry.usd === undefined) {
        return { matched: true, reply: `Coin "${arg}" not found. Try e.g. *${prefix}crypto btc*, *eth*, *sol*, *ton*, or *doge*.`, reason: 'Command: crypto' };
      }
      const chg = typeof entry.usd_24h_change === 'number' ? `${entry.usd_24h_change >= 0 ? '+' : ''}${entry.usd_24h_change.toFixed(2)}%` : 'N/A';
      return {
        matched: true,
        reply: [
          `🪙 *${coinId.toUpperCase()} Live Price*`,
          `• USD: *$${entry.usd.toLocaleString()}* (${chg} 24h)`,
          entry.ngn ? `• NGN: *₦${entry.ngn.toLocaleString()}*` : null,
          entry.eur ? `• EUR: *€${entry.eur.toLocaleString()}*` : null,
        ]
          .filter(Boolean)
          .join('\n'),
        reason: 'Command: crypto',
      };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Crypto price lookup failed.' };
    }
  }

  if (cmd === 'github' || cmd === 'gh') {
    const username = arg.replace(/^@/, '').trim();
    if (!username) return { matched: true, reply: `Usage: *${prefix}github torvalds*`, reason: 'Command: github hint' };
    try {
      const res = await fetch(`https://api.github.com/users/${encodeURIComponent(username)}`, {
        headers: { 'User-Agent': 'X-Corp-Bot' },
      });
      if (res.status === 404) {
        return { matched: true, reply: `GitHub user "${username}" not found.`, reason: 'Command: github' };
      }
      const u = (await res.json()) as {
        login: string;
        name?: string;
        bio?: string;
        public_repos: number;
        followers: number;
        following: number;
        location?: string;
        html_url: string;
      };
      return {
        matched: true,
        reply: [
          `🐙 *GitHub: ${u.name || u.login}* (@${u.login})`,
          u.bio ? `${u.bio}` : null,
          `• Public Repos: *${u.public_repos}*`,
          `• Followers: *${u.followers}* · Following: *${u.following}*`,
          u.location ? `• Location: ${u.location}` : null,
          `🔗 ${u.html_url}`,
        ]
          .filter(Boolean)
          .join('\n'),
        reason: 'Command: github',
      };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'GitHub lookup failed.' };
    }
  }

  if (cmd === 'wiki' || cmd === 'wikipedia') {
    if (!arg) return { matched: true, reply: `Usage: *${prefix}wiki Artificial Intelligence*`, reason: 'Command: wiki hint' };
    try {
      const res = await fetch(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(arg.trim().replace(/\s+/g, '_'))}`,
        { headers: { 'User-Agent': 'X-Corp-Bot/1.0' } }
      );
      if (!res.ok) {
        return { matched: true, reply: `No Wikipedia article found for "${arg}".`, reason: 'Command: wiki' };
      }
      const data = (await res.json()) as { title?: string; extract?: string; content_urls?: { desktop?: { page?: string } } };
      return {
        matched: true,
        reply: [
          `📚 *${data.title || arg}*`,
          (data.extract || '').slice(0, 600),
          data.content_urls?.desktop?.page ? `\n🔗 ${data.content_urls.desktop.page}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
        reason: 'Command: wiki',
      };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Wikipedia lookup failed.' };
    }
  }

  if (cmd === 'bible') {
    const ref = arg || 'John 3:16';
    try {
      const res = await fetch(`https://bible-api.com/${encodeURIComponent(ref)}`);
      if (!res.ok) {
        return { matched: true, reply: `Could not find Bible verse "${ref}". Try e.g. *${prefix}bible Psalm 23:1*`, reason: 'Command: bible' };
      }
      const data = (await res.json()) as { reference?: string; text?: string; translation_name?: string };
      return {
        matched: true,
        reply: `📖 *${data.reference || ref}* (${data.translation_name || 'WEB'})\n${(data.text || '').trim()}`,
        reason: 'Command: bible',
      };
    } catch (err) {
      return { matched: true, error: err instanceof Error ? err.message : 'Bible lookup failed.' };
    }
  }

  if (cmd === 'password' || cmd === 'pass') {
    const len = Math.min(64, Math.max(8, Number.parseInt(arg, 10) || 16));
    const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-';
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += charset[bytes[i] % charset.length];
    }
    return {
      matched: true,
      reply: `🔐 *Generated Password (${len} chars):*\n\`${out}\``,
      reason: 'Command: password',
    };
  }

  if (cmd === 'base64') {
    const [sub, ...rest] = arg.split(/\s+/);
    const body = rest.join(' ');
    if (!body || !['enc', 'encode', 'dec', 'decode'].includes((sub || '').toLowerCase())) {
      return {
        matched: true,
        reply: `Usage: *${prefix}base64 enc hello world* or *${prefix}base64 dec aGVsbG8=*`,
        reason: 'Command: base64 hint',
      };
    }
    const isDec = sub.toLowerCase().startsWith('dec');
    const converted = isDec
      ? Buffer.from(body, 'base64').toString('utf-8')
      : Buffer.from(body, 'utf-8').toString('base64');
    return {
      matched: true,
      reply: `🔡 *Base64 ${isDec ? 'Decoded' : 'Encoded'}:*\n${converted}`,
      reason: 'Command: base64',
    };
  }

  if (cmd === 'binary') {
    const [sub, ...rest] = arg.split(/\s+/);
    const body = rest.join(' ');
    if (!body || !['enc', 'encode', 'dec', 'decode'].includes((sub || '').toLowerCase())) {
      return {
        matched: true,
        reply: `Usage: *${prefix}binary enc hello* or *${prefix}binary dec 01101000 01101001*`,
        reason: 'Command: binary hint',
      };
    }
    if (sub.toLowerCase().startsWith('dec')) {
      const textOut = body
        .split(/\s+/)
        .map((b) => String.fromCharCode(parseInt(b, 2)))
        .join('');
      return { matched: true, reply: `💻 *Decoded Text:*\n${textOut}`, reason: 'Command: binary' };
    }
    const binOut = Array.from(body)
      .map((ch) => ch.charCodeAt(0).toString(2).padStart(8, '0'))
      .join(' ');
    return { matched: true, reply: `💻 *Binary:*\n${binOut}`, reason: 'Command: binary' };
  }

  if (cmd === 'uuid') {
    return { matched: true, reply: `🆔 \`${crypto.randomUUID()}\``, reason: 'Command: uuid' };
  }

  if (cmd === 'ship') {
    const parts = arg.split(/&|and|\+/i).map((s) => s.trim()).filter(Boolean);
    const a = parts[0] || senderName;
    const b = parts[1] || 'Mystery Crush';
    const score = Math.floor(Math.random() * 101);
    const bar = '💖'.repeat(Math.max(1, Math.round(score / 20))).padEnd(5, '🤍');
    const verdict =
      score >= 85
        ? 'Soulmates energy!'
        : score >= 60
          ? 'Strong match!'
          : score >= 35
            ? 'Could work with good snacks.'
            : 'Better off as chaos partners.';
    const text = `💘 *Ship Meter:* ${a} + ${b}\n*Score:* ${score}% ${bar}\n_${verdict}_`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, score >= 60 ? 'love' : 'blush', text);
      return { matched: true, reply: text, alreadySentOnWhatsApp: true, reason: 'Command: ship' };
    }
    return { matched: true, reply: text, reason: 'Command: ship' };
  }

  if (cmd === 'aura') {
    const target = arg || senderName;
    const score = Math.floor(Math.random() * 10000) - 1500;
    const sign = score >= 0 ? `+${score.toLocaleString()}` : score.toLocaleString();
    const text = `✨ *${target}'s Aura Today:* *${sign} Aura*`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, score >= 0 ? 'cool' : 'facepalm', text);
      return { matched: true, reply: text, alreadySentOnWhatsApp: true, reason: 'Command: aura' };
    }
    return { matched: true, reply: text, reason: 'Command: aura' };
  }

  // Explicit GIF sender (!gif <query or reaction>)
  if (cmd === 'gif') {
    const query = arg.trim().toLowerCase() || 'happy';
    if (query === 'list' || query === 'help') {
      const sampleTags = Array.from(VALID_GIF_REACTIONS).slice(0, 35).join(', ');
      return {
        matched: true,
        reply: `🎞️ *Available GIF Reactions:*\n${sampleTags}...\n\nOr search Giphy directly: *${prefix}gif funny cat*`,
        reason: 'Command: gif list',
      };
    }
    const line = `🎞️ *${query}*`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, query, line);
      return { matched: true, reply: line, alreadySentOnWhatsApp: true, reason: `Command: gif ${query}` };
    }
    return { matched: true, reply: line, reason: `Command: gif ${query}` };
  }

  // Stateful Interactive Games & Social Arena (strictly isolated per chatJid)
  const gameChatJid = ctx?.remoteJid || ctx?.threadKey || senderName;
  const senderId = ctx?.rawMsg?.key?.participant || ctx?.remoteJid || senderName;
  if (adv.capabilityToggles?.gamesArena !== false) {
    const funRes = runFunOrGameCommand({
      uid: runtime.uid,
      chatJid: gameChatJid,
      senderId,
      senderName,
      cmd,
      arg,
      prefix: matchedPrefix,
    });
    if (funRes.matched) {
      if (funRes.gameStarted) {
        runtime.stats.totalGamesPlayed += 1;
        bumpDailyMetric(runtime, 'games');
        saveRuntimeCache(runtime);
      }
      if (funRes.gifTag && ctx?.sock && ctx.remoteJid && funRes.reply) {
        ctx.onWillReply?.();
        await sendGifOrTextOnWhatsApp(runtime, ctx, funRes.gifTag, funRes.reply, funRes.mentions);
        return { matched: true, reply: funRes.reply, alreadySentOnWhatsApp: true, reason: funRes.reason };
      }
      return { matched: true, reply: funRes.reply, reason: funRes.reason };
    }
  }

  // Playful Reaction commands (with animated WhatsApp GIF playback)
  const REACTION_VERBS: Record<string, string> = {
    hug: '🤗 sends a warm hug to',
    pat: '🫳 gently pats',
    slap: '🖐️ playfully slaps',
    wave: '👋 waves cheerfully at',
    wink: '😉 winks at',
    highfive: '🙌 gives a crisp high-five to',
    cheer: '🎉 cheers loudly for',
    dance: '💃 breaks into a victory dance with',
    salute: '🫡 gives a sharp salute to',
    kiss: '😘 sends a sweet kiss to',
    cuddle: '🫂 gives a cozy cuddle to',
    happy: '😄 bursts with happiness around',
    sad: '😢 feels sad with',
    shy: '😳 gets shy around',
    laugh: '😂 bursts out laughing with',
    cry: '😭 cries dramatically for',
    blush: '😊 blushes because of',
    punch: '👊 delivers an anime punch to',
    poke: '👉 playfully pokes',
    smile: '😄 smiles brightly at',
    facepalm: '🤦 facepalms at',
    shrug: '🤷 shrugs at',
    clap: '👏 claps proudly for',
    bye: '👋 waves goodbye to',
    thumbsup: '👍 gives a big thumbs up to',
  };

  if (REACTION_VERBS[cmd]) {
    const targetJid = extractTargetParticipant(ctx?.rawMsg, arg);
    const targetLabel = targetJid ? `@${targetJid.split('@')[0]}` : arg || 'everyone';
    const line = `*${senderName}* ${REACTION_VERBS[cmd]} *${targetLabel}*!`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, cmd, line, targetJid ? [targetJid] : undefined);
      return { matched: true, reply: line, alreadySentOnWhatsApp: true, reason: `Command: ${cmd}` };
    }
    return { matched: true, reply: line, reason: `Command: ${cmd}` };
  }

  if (cmd === 'dice' || cmd === 'roll') {
    const roll = Math.floor(Math.random() * 6) + 1;
    const text = `🎲 *${senderName}* rolled a *${roll}*!`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, 'roll', text);
      return { matched: true, reply: text, alreadySentOnWhatsApp: true, reason: 'Command: dice' };
    }
    return { matched: true, reply: text, reason: 'Command: dice' };
  }
  if (cmd === 'flip' || cmd === 'coin') {
    const side = Math.random() < 0.5 ? 'Heads' : 'Tails';
    const text = `🪙 Coin landed on *${side}*!`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, 'yay', text);
      return { matched: true, reply: text, alreadySentOnWhatsApp: true, reason: 'Command: flip' };
    }
    return { matched: true, reply: text, reason: 'Command: flip' };
  }
  if (cmd === 'rps') {
    const choices = ['rock', 'paper', 'scissors'] as const;
    const player = arg.toLowerCase();
    if (!choices.includes(player as (typeof choices)[number])) {
      return {
        matched: true,
        reply: `Choose one: *${prefix}rps rock*, *${prefix}rps paper*, or *${prefix}rps scissors*`,
        reason: 'Command: rps hint',
      };
    }
    const bot = choices[Math.floor(Math.random() * choices.length)];
    let outcome = "It's a tie!";
    let gifTag = 'shrug';
    let rpsResult: 'win' | 'loss' | 'tie' = 'tie';
    if (
      (player === 'rock' && bot === 'scissors') ||
      (player === 'paper' && bot === 'rock') ||
      (player === 'scissors' && bot === 'paper')
    ) {
      outcome = 'You win!';
      gifTag = 'celebrate';
      rpsResult = 'win';
    } else if (player !== bot) {
      outcome = 'Bot wins!';
      gifTag = 'smug';
      rpsResult = 'loss';
    }
    recordPlayerGameScore(
      runtime.uid,
      senderId,
      senderName,
      rpsResult === 'win' ? 10 : rpsResult === 'tie' ? 3 : 0,
      rpsResult === 'win'
    );
    bumpDailyMetric(runtime, 'games');
    const emoji: Record<string, string> = { rock: '🪨', paper: '📄', scissors: '✂️' };
    const text = `${emoji[player]} vs ${emoji[bot]} — *${outcome}*`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, gifTag, text);
      return { matched: true, reply: text, alreadySentOnWhatsApp: true, reason: 'Command: rps' };
    }
    return { matched: true, reply: text, reason: 'Command: rps' };
  }
  if (cmd === 'slot' || cmd === 'slots') {
    const reels = ['🍒', '🍋', '💎', '🔔', '⭐', '7️⃣'];
    const a = reels[Math.floor(Math.random() * reels.length)];
    const b = reels[Math.floor(Math.random() * reels.length)];
    const c = reels[Math.floor(Math.random() * reels.length)];
    const isJackpot = a === b && b === c;
    const isMatch = !isJackpot && (a === b || b === c || a === c);
    const verdict = isJackpot ? 'JACKPOT!' : isMatch ? 'Double match!' : 'Try again!';
    const text = `🎰 [ ${a} | ${b} | ${c} ]\n*${verdict}*`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(
        runtime,
        ctx,
        isJackpot ? 'celebrate' : isMatch ? 'cheers' : 'nervous',
        text
      );
      return { matched: true, reply: text, alreadySentOnWhatsApp: true, reason: 'Command: slot' };
    }
    return { matched: true, reply: text, reason: 'Command: slot' };
  }
  if (cmd === '8ball') {
    const ans = pickNonRepeating(runtime, '8ball', EIGHT_BALL_ANSWERS);
    const text = arg ? `🎱 *Q:* ${arg}\n*A:* ${ans}` : `🎱 ${ans}`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, 'huh', text);
      return { matched: true, reply: text, alreadySentOnWhatsApp: true, reason: 'Command: 8ball' };
    }
    return { matched: true, reply: text, reason: 'Command: 8ball' };
  }
  if (cmd === 'truth') {
    const text = `💬 *Truth:* ${pickNonRepeating(runtime, 'truth', BUILTIN_TRUTHS)}`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, 'nervous', text);
      return { matched: true, reply: text, alreadySentOnWhatsApp: true, reason: 'Command: truth' };
    }
    return { matched: true, reply: text, reason: 'Command: truth' };
  }
  if (cmd === 'dare') {
    const text = `⚡ *Dare:* ${pickNonRepeating(runtime, 'dare', BUILTIN_DARES)}`;
    if (ctx?.sock && ctx.remoteJid) {
      ctx.onWillReply?.();
      await sendGifOrTextOnWhatsApp(runtime, ctx, 'smug', text);
      return { matched: true, reply: text, alreadySentOnWhatsApp: true, reason: 'Command: dare' };
    }
    return { matched: true, reply: text, reason: 'Command: dare' };
  }
  if (cmd === 'calc' || cmd === 'math') {
    if (!arg) {
      return { matched: true, reply: `Usage: *${prefix}calc (42 * 8) / 4*`, reason: 'Command: calc hint' };
    }
    try {
      const value = evaluateMathExpression(arg);
      const formatted = Number.isInteger(value) ? String(value) : Number(value.toFixed(6)).toString();
      return { matched: true, reply: `🧮 ${arg} = *${formatted}*`, reason: 'Command: calc' };
    } catch {
      return { matched: true, reply: `Could not evaluate "${arg}". Try e.g. *${prefix}calc 15 * 24 + 10*`, reason: 'Command: calc' };
    }
  }
  if (cmd === 'time' || cmd === 'clock') {
    return { matched: true, reply: resolveWorldTime(arg), reason: 'Command: time' };
  }
  if (cmd === 'remind') {
    const match = arg.match(/^(\d+)\s*(s|sec|secs|m|min|mins|h|hr|hrs)\s+(.+)$/i);
    if (!match) {
      return {
        matched: true,
        reply: `Usage: *${prefix}remind 10m Check the oven* (supports s, m, or h up to 24h)`,
        reason: 'Command: remind hint',
      };
    }
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const note = match[3].trim();
    const mult = unit.startsWith('h') ? 3600000 : unit.startsWith('m') ? 60000 : 1000;
    const delayMs = Math.min(24 * 3600000, Math.max(2000, amount * mult));

    if (ctx?.sock && ctx.remoteJid) {
      const targetJid = ctx.remoteJid;
      const targetSock = ctx.sock;
      const timer = setTimeout(async () => {
        runtime.activeReminders.delete(timer);
        if (runtime.sock !== targetSock || runtime.status !== 'connected') return;
        try {
          const sent = await targetSock.sendMessage(targetJid, {
            text: `⏰ *Reminder:* ${note}`,
          });
          if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
        } catch {
          // Non-fatal reminder send failure
        }
      }, delayMs);
      runtime.activeReminders.add(timer);
    }
    return {
      matched: true,
      reply: `⏰ Reminder set for *${amount}${unit[0]}*: "${note}"`,
      reason: 'Command: remind',
    };
  }
  if (cmd === 'poll') {
    const parts = arg
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 3) {
      return {
        matched: true,
        reply: `Usage: *${prefix}poll Dinner tonight? | Pizza | Burgers | Tacos* (min 2 options)`,
        reason: 'Command: poll hint',
      };
    }
    const [question, ...options] = parts;
    if (ctx?.sock && ctx.remoteJid) {
      try {
        const sent = await ctx.sock.sendMessage(ctx.remoteJid, {
          poll: {
            name: question.slice(0, 255),
            values: options.slice(0, 12),
            selectableCount: 1,
          },
        });
        if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
        return {
          matched: true,
          reply: `Poll created: ${question}`,
          alreadySentOnWhatsApp: true,
          reason: 'Command: poll',
        };
      } catch (err) {
        return {
          matched: true,
          error: err instanceof Error ? err.message : 'Failed to create poll',
        };
      }
    }
    return {
      matched: true,
      reply: `📊 *Poll Preview:* ${question}\n${options.map((o, i) => `${i + 1}. ${o}`).join('\n')}`,
      reason: 'Command: poll',
    };
  }

  // Reveal View-Once command (!vv)
  if (cmd === 'vv' || cmd === 'viewonce') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: 'Open the Vault tab to inspect captured View-Once media.', reason: 'Command: vv' };
    }
    const contextInfo = extractContextInfo(ctx.rawMsg?.message);
    const quotedId = contextInfo?.stanzaId;
    let targetArchived = quotedId ? runtime.messageArchive.get(quotedId) : undefined;
    if (!targetArchived && contextInfo?.quotedMessage) {
      const syntheticMsg = {
        key: { remoteJid: ctx.remoteJid, id: quotedId || makeId('vv') },
        message: contextInfo.quotedMessage,
      } as WAMessage;
      const desc = detectMediaDescriptor(contextInfo.quotedMessage);
      if (desc.mediaType !== 'text') {
        const buf = await downloadBaileysBuffer(ctx.sock, syntheticMsg);
        if (buf) {
          const saved = saveMediaFile(runtime.uid, buf, desc.mediaType, desc.mimeType);
          targetArchived = {
            id: syntheticMsg.key.id!,
            remoteJid: ctx.remoteJid,
            senderName,
            fromMe: false,
            isGroup: ctx.remoteJid.endsWith('@g.us'),
            mediaType: desc.mediaType,
            caption: desc.caption,
            mediaId: saved.mediaId,
            mimeType: desc.mimeType,
            fileSize: saved.fileSize,
            isViewOnce: true,
            rawMsg: syntheticMsg,
            timestamp: new Date().toISOString(),
          };
        }
      }
    }
    if (!targetArchived) {
      targetArchived = runtime.lastViewOnceByChat.get(ctx.remoteJid);
    }

    if (targetArchived?.downloadPromise) {
      await targetArchived.downloadPromise.catch(() => {});
    }

    if (!targetArchived || !targetArchived.mediaId) {
      return {
        matched: true,
        reply: `Reply directly to a View-Once message with *${prefix}vv*, or check the Vault tab for previously captured items.`,
        reason: 'Command: vv (none found)',
      };
    }

    const mediaData = readMediaBuffer(runtime.uid, targetArchived.mediaId);
    if (!mediaData) {
      return { matched: true, reply: 'Could not read the View-Once media file from Vault.', reason: 'Command: vv' };
    }

    const caption = `👁️ *View-Once Revealed*\n*From:* ${targetArchived.senderName}${targetArchived.caption ? `\n*Caption:* ${targetArchived.caption}` : ''}`;
    await sendMediaOrTextToJid(
      runtime,
      ctx.sock,
      ctx.remoteJid,
      buildMediaPayload(mediaData.buffer, mediaData.mediaType, mediaData.mimeType, caption),
      ctx.rawMsg
    );
    return {
      matched: true,
      reply: `Revealed View-Once ${mediaData.mediaType} from ${targetArchived.senderName}`,
      alreadySentOnWhatsApp: true,
      reason: 'Command: vv',
    };
  }

  // Save quoted media into Vault (!save)
  if (cmd === 'save') {
    if (!ctx?.sock || !ctx.remoteJid) {
      return { matched: true, reply: `Reply to any WhatsApp photo, video, voice note, or document with *${prefix}save*.`, reason: 'Command: save' };
    }
    const contextInfo = extractContextInfo(ctx.rawMsg?.message);
    const quotedId = contextInfo?.stanzaId;
    const archived = quotedId ? runtime.messageArchive.get(quotedId) : undefined;
    if (archived?.downloadPromise) {
      await archived.downloadPromise.catch(() => {});
    }
    let buffer: Buffer | null = null;
    let mediaType: VaultMediaType = archived?.mediaType ?? 'text';
    let mimeType = archived?.mimeType ?? 'application/octet-stream';
    let caption = archived?.caption;

    if (archived?.mediaId) {
      const existing = readMediaBuffer(runtime.uid, archived.mediaId);
      if (existing) {
        buffer = existing.buffer;
        mediaType = existing.mediaType;
        mimeType = existing.mimeType;
      }
    }

    if (!buffer && contextInfo?.quotedMessage) {
      const desc = detectMediaDescriptor(contextInfo.quotedMessage);
      if (desc.mediaType !== 'text') {
        const qMsg = {
          key: { remoteJid: ctx.remoteJid, id: quotedId || makeId('save') },
          message: contextInfo.quotedMessage,
        } as WAMessage;
        buffer = await downloadBaileysBuffer(ctx.sock, qMsg);
        mediaType = desc.mediaType;
        mimeType = desc.mimeType;
        caption = desc.caption;
      }
    }

    if (!buffer || mediaType === 'text') {
      return {
        matched: true,
        reply: `Reply directly to a photo, video, voice note, sticker, or document with *${prefix}save*.`,
        reason: 'Command: save (no media)',
      };
    }

    const saved = saveMediaFile(runtime.uid, buffer, mediaType, mimeType);
    const item: VaultItem = {
      id: makeId('vault'),
      kind: 'media',
      contactName: archived?.senderName ?? senderName,
      phone: archived?.phone,
      mediaType,
      caption,
      mediaId: saved.mediaId,
      mimeType,
      fileSize: saved.fileSize,
      timestamp: new Date().toISOString(),
    };
    runtime.pendingVaultItems = [...runtime.pendingVaultItems, item].slice(-50);
    runtime.vaultStats.media += 1;

    return {
      matched: true,
      reply: `💾 Saved ${mediaType} (${Math.max(1, Math.round(saved.fileSize / 1024))} KB) to your X-Corp Vault.`,
      reason: 'Command: save',
    };
  }

  // Multimodal Analyze / Read / Extract command (!analyze, !read, !extract, !transcribe)
  if (cmd === 'analyze' || cmd === 'read' || cmd === 'describe' || cmd === 'transcribe' || cmd === 'extract') {
    ctx?.onWillReply?.();
    const res = await inspectAndReadChatMediaAction(runtime, ctx?.sock, {
      prompt:
        arg ||
        (cmd === 'transcribe'
          ? 'Transcribe this audio/voice note word-for-word, then give a brief summary.'
          : cmd === 'read' || cmd === 'extract'
            ? 'Read and extract all visible text or document contents accurately, then summarize clearly.'
            : undefined),
      ctx,
    });
    if (!res.ok) {
      return {
        matched: true,
        reply: `${res.summary} (Reply to any image, sticker, voice note, video, or PDF/Word/Excel/PPTX document with *${prefix}${cmd}*.)`,
        reason: `Command: ${cmd}`,
      };
    }
    return { matched: true, reply: res.summary, reason: `Command: ${cmd}` };
  }

  // AI-enhanced commands with anti-repetition
  const aiCommands = new Set([
    'joke',
    'dadjoke',
    'fact',
    'quote',
    'motivation',
    'riddle',
    'roast',
    'compliment',
    'advice',
    'pickup',
    'story',
    'trivia',
    'translate',
    'summarize',
    'define',
    'explain',
    'rewrite',
    'ai',
    'ask',
    'gemini',
    'claude',
    'aio',
  ]);

  const FUN_GIF_COMMANDS = new Set([
    'joke',
    'dadjoke',
    'fact',
    'quote',
    'motivation',
    'riddle',
    'roast',
    'compliment',
    'advice',
    'pickup',
    'trivia',
  ]);

  const FACTUAL_ANALYTICAL_COMMANDS = new Set([
    'translate',
    'summarize',
    'define',
    'explain',
    'rewrite',
    'ai',
    'ask',
    'gemini',
    'claude',
    'aio',
  ]);

  if (aiCommands.has(cmd)) {
    if (!process.env.GEMINI_API_KEY) {
      let fallbackReply: string | null = null;
      if (cmd === 'joke' || cmd === 'dadjoke') fallbackReply = pickNonRepeating(runtime, 'joke', BUILTIN_JOKES);
      else if (cmd === 'fact') fallbackReply = pickNonRepeating(runtime, 'fact', BUILTIN_FACTS);
      else if (cmd === 'quote' || cmd === 'motivation') fallbackReply = pickNonRepeating(runtime, 'quote', BUILTIN_QUOTES);
      else if (cmd === 'riddle') fallbackReply = pickNonRepeating(runtime, 'riddle', BUILTIN_RIDDLES);
      else if (cmd === 'compliment') fallbackReply = pickNonRepeating(runtime, 'compliment', BUILTIN_COMPLIMENTS);
      else if (cmd === 'advice') fallbackReply = pickNonRepeating(runtime, 'advice', BUILTIN_ADVICE);
      else if (cmd === 'pickup') fallbackReply = pickNonRepeating(runtime, 'pickup', BUILTIN_PICKUPS);
      else if (cmd === 'trivia') fallbackReply = pickNonRepeating(runtime, 'trivia', BUILTIN_TRIVIA);

      if (fallbackReply !== null) {
        if (ctx?.sock && ctx.remoteJid && FUN_GIF_COMMANDS.has(cmd)) {
          ctx.onWillReply?.();
          await sendGifOrTextOnWhatsApp(runtime, ctx, cmd, fallbackReply);
          return { matched: true, reply: fallbackReply, alreadySentOnWhatsApp: true, reason: `Command: ${cmd}` };
        }
        return { matched: true, reply: fallbackReply, reason: `Command: ${cmd}` };
      }
      return { matched: true, error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' };
    }

    const contextInfo = extractContextInfo(ctx?.rawMsg?.message);
    const quotedText = contextInfo?.quotedMessage
      ? extractWhatsAppText({ message: contextInfo.quotedMessage }).trim()
      : '';

    const variationSeed = makeId('var');
    const isFactualCmd = FACTUAL_ANALYTICAL_COMMANDS.has(cmd);
    let prompt = '';
    if (cmd === 'joke') {
      prompt = `Tell one completely fresh, clever, clean joke suitable for WhatsApp (theme seed: ${variationSeed}). Output only the joke.`;
    } else if (cmd === 'dadjoke') {
      prompt = `Tell one classic, groan-worthy, wholesome dad joke (variation: ${variationSeed}). Output only the joke.`;
    } else if (cmd === 'fact') {
      prompt = `Share one surprising, lesser-known, 100% factually verified fun fact in 1-2 sentences (variation: ${variationSeed}).`;
    } else if (cmd === 'quote') {
      prompt = `Share one memorable, thoughtful quote (with exact real author) that feels fresh and inspiring (variation: ${variationSeed}).`;
    } else if (cmd === 'motivation') {
      prompt = `Write one punchy, grounded motivational boost for someone working hard today in 1-2 sentences (variation: ${variationSeed}).`;
    } else if (cmd === 'riddle') {
      prompt = `Write one clever brain-teaser riddle with an airtight logical answer, and put the answer after two blank lines (variation: ${variationSeed}).`;
    } else if (cmd === 'roast') {
      const target = arg || senderName;
      prompt = `Write a short, lighthearted, friendly roast for "${target}" in 1-2 sentences. Keep it playful and kind-hearted (variation: ${variationSeed}).`;
    } else if (cmd === 'compliment') {
      const target = arg || senderName;
      prompt = `Write one genuine, warm, specific-feeling compliment for "${target}" in 1-2 sentences (variation: ${variationSeed}).`;
    } else if (cmd === 'advice') {
      prompt = `Give one sharp, practical piece of everyday life or productivity advice in 1-2 sentences (variation: ${variationSeed}).`;
    } else if (cmd === 'pickup') {
      prompt = `Share one witty, clean, lighthearted pickup line in 1 sentence (variation: ${variationSeed}).`;
    } else if (cmd === 'story') {
      prompt = `Write an engaging 3-4 sentence micro-story${arg ? ` about "${arg}"` : ''} with a clever twist (variation: ${variationSeed}).`;
    } else if (cmd === 'trivia') {
      prompt = `Write one accurate multiple-choice or quick trivia question and include the verified correct answer below after a blank line (variation: ${variationSeed}).`;
    } else if (cmd === 'define') {
      const targetWord = arg || quotedText;
      if (!targetWord) {
        return { matched: true, reply: `Usage: *${prefix}define serendipity*`, reason: 'Command: define hint' };
      }
      prompt = `Define "${targetWord}" accurately: part of speech, clear 1-2 sentence definition, and 1 natural example sentence.`;
    } else if (cmd === 'translate') {
      const words = arg.split(/\s+/).filter(Boolean);
      const targetLang = words[0];
      const bodyText = words.slice(1).join(' ') || quotedText;
      if (!targetLang || !bodyText) {
        return {
          matched: true,
          reply: `Usage: *${prefix}translate Spanish Good morning!* (or reply to any message with *${prefix}translate French*)`,
          reason: 'Command: translate hint',
        };
      }
      prompt = `Translate the following text accurately and naturally into ${targetLang}. Preserve the exact meaning without adding commentary:\n\n${bodyText}`;
    } else if (cmd === 'summarize') {
      const recentChat = (runtime.memory[ctx?.threadKey ?? senderName] ?? [])
        .slice(-12)
        .map((m) => `${m.role === 'contact' ? senderName : 'You'}: ${m.text}`)
        .join('\n');
      const sourceText =
        arg && quotedText
          ? `Instruction: ${arg}\n\nQuoted text:\n${quotedText}`
          : arg || quotedText || recentChat;
      if (!sourceText) {
        return {
          matched: true,
          reply: `Reply to a long message with *${prefix}summarize* or paste text after *${prefix}summarize*.`,
          reason: 'Command: summarize hint',
        };
      }
      prompt = `Summarize this accurately in 2-5 concise bullet points for WhatsApp without omitting key facts:\n\n${sourceText}`;
    } else if (cmd === 'rewrite') {
      const targetText =
        arg && quotedText ? `Instruction: ${arg}\n\nOriginal text:\n${quotedText}` : arg || quotedText;
      if (!targetText) {
        return {
          matched: true,
          reply: `Usage: *${prefix}rewrite <text>* or reply to a message with *${prefix}rewrite make it polite*`,
          reason: 'Command: rewrite hint',
        };
      }
      prompt = `Rewrite/polish this message cleanly so it sounds natural, clear, and well-written while preserving the exact intent. Output the improved text:\n\n${targetText}`;
    } else if (cmd === 'explain') {
      const topic =
        arg && quotedText
          ? `Quoted message:\n"""\n${quotedText}\n"""\n\nExplain request: ${arg}`
          : arg || quotedText;
      if (!topic) {
        return {
          matched: true,
          reply: `Usage: *${prefix}explain <topic>* (or reply to any message with *${prefix}explain*)`,
          reason: 'Command: explain hint',
        };
      }
      prompt = `Explain the following clearly, accurately, and step-by-step in plain language suitable for WhatsApp:\n\n${topic}`;
    } else {
      const question =
        arg && quotedText
          ? `Quoted message:\n"""\n${quotedText}\n"""\n\nQuestion: ${arg}`
          : arg || quotedText;
      if (!question) {
        return {
          matched: true,
          reply: `Ask anything after the command, e.g. *${prefix}${cmd} What is the capital of Japan?*`,
          reason: `Command: ${cmd} prompt hint`,
        };
      }
      prompt = question;
    }

    const antiRepeat = isFactualCmd ? '' : getRecentRepliesHint(runtime, `cmd:${cmd}`);
    const nowDate = new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    const systemInstruction = isFactualCmd
      ? [
          `You are ${runtime.config.botName || 'X-Corp AI'} (X-Corp AI), created by ${BOT_CREATOR_NAME}.`,
          BOT_IDENTITY_DIRECTIVE,
          `Today's date: ${nowDate} (${new Date().toISOString().slice(0, 10)}).`,
          'ACCURACY RULES (MANDATORY):',
          '- Think carefully and double-check all math, logic, dates, grammar, and factual claims before answering.',
          '- Give direct, clear, accurate answers formatted cleanly for WhatsApp (no bloated filler or "witty" guesses).',
          '- Never fabricate facts, statistics, quotes, URLs, or live real-time data. If a question asks for live scores, real-time prices, or post-cutoff current events that require live web lookup, state honestly that you cannot confirm live data without web search and recommend using !search, !weather, !crypto, or !currency.',
        ].join('\n\n')
      : [
          `You are ${runtime.config.botName || 'X-Corp AI'} (X-Corp AI), created by ${BOT_CREATOR_NAME}.`,
          BOT_IDENTITY_DIRECTIVE,
          'Keep answers concise, engaging, accurate, and plain-formatted for WhatsApp.',
          antiRepeat,
        ]
          .filter(Boolean)
          .join('\n\n');

    const cmdQuota = consumeDailyAiQuota(runtime, 'text');
    if (!cmdQuota.allowed) {
      return {
        matched: true,
        reply: `Daily AI limit reached (${cmdQuota.used}/${cmdQuota.limit}). Resets at ${cmdQuota.resetsAtUtc.slice(11, 16)} UTC.`,
        reason: 'Daily quota limit reached',
      };
    }
    ctx?.onWillReply?.();
    try {
      const resp = await callGeminiWithResilience({
        primaryModel: 'gemini-3.5-flash-lite',
        fallbackModels: ['gemini-4-hydrogen', 'gemini-3.5-flash'],
        contents: prompt,
        systemInstruction,
        thinkingLevel: isFactualCmd ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
        temperature: isFactualCmd ? 0.25 : 0.75,
        contextTag: `cmd:${cmd}`,
        timeoutMs: 28000,
        onAudit: (ev) => recordAuditEvent(runtime, ev.category, `cmd:${cmd}`, ev.summary, ev),
      });
      const text = resp.text.trim();
      if (!text) throw new Error('Empty AI response.');
      recordBotReply(runtime, `cmd:${cmd}`, text);
      if (ctx?.sock && ctx.remoteJid && FUN_GIF_COMMANDS.has(cmd)) {
        await sendGifOrTextOnWhatsApp(runtime, ctx, cmd, text);
        return {
          matched: true,
          reply: text,
          alreadySentOnWhatsApp: true,
          reason: `Command: ${cmd} [${resp.modelUsed}]`,
        };
      }
      return { matched: true, reply: text, reason: `Command: ${cmd} [${resp.modelUsed}]` };
    } catch (err) {
      const msg = formatReadableAiError(err);
      return { matched: true, error: msg };
    }
  }

  return { matched: false };
}

const PERSONALITY_DESCRIPTIONS: Record<PersonalityStyle, string> = {
  professional: 'Warm, reassuring, emotionally intelligent, and polished communication — sounds like a thoughtful, attentive human assistant.',
  friendly: 'Warm, expressive, empathetic, and genuinely human — celebrates good news, comforts frustration, and texts like someone who truly cares.',
  funny: 'Lighthearted, witty, playful, and warm while still helping clearly and reading the room emotionally.',
  sarcastic: 'Dry humor and clever playful sarcasm, never mean, cold, or robotic.',
  intelligent: 'Sharp, empathetic, insightful, and thoughtful without sounding stiff or robotic.',
  casual: 'Natural everyday WhatsApp texting rhythm — genuine emotion, relaxed contractions, realistic warmth.',
  nigerian_pidgin:
    'Speak naturally in entertaining, authentic Nigerian Pidgin English ("How far", "no wahala", "sharpaly", "abeg", "dey").',
  nigerian_english:
    'Write in warm, relatable Nigerian English with natural local expressions where fitting.',
  standard_english: 'Write in crisp, grammatically clean Standard International English.',
  custom: 'Follow the custom persona instructions strictly and sound natural.',
};

async function generateAutoReplyForRuntime(
  runtime: UserBotRuntime,
  params: {
    contactName: string;
    phone?: string;
    message: string;
    isGroup: boolean;
    source: 'whatsapp-linked' | 'app';
    ctx?: CommandExecutionContext;
  }
): Promise<{
  reply: string | null;
  alreadySentOnWhatsApp?: boolean;
  skipped: boolean;
  reason: string;
  engine: ActivityLogEntry['engine'];
  status: ActivityLogEntry['status'];
  latencyMs: number;
  error?: string;
}> {
  const startMs = Date.now();
  const cleanMsg = params.message.trim();
  const cleanPhone = normalizePhone(params.phone);
  const chatJid = params.ctx?.remoteJid || params.ctx?.threadKey || params.contactName;
  const senderId = params.ctx?.rawMsg?.key?.participant || params.ctx?.remoteJid || params.contactName;

  // 0. Enforce Public vs Private mode
  if (
    (runtime.config.botMode || 'public') === 'private' &&
    !params.ctx?.isOwnerSender &&
    params.source === 'whatsapp-linked'
  ) {
    return {
      reply: null,
      skipped: true,
      reason: 'Bot is in PRIVATE mode (owner-only)',
      engine: 'policy',
      status: 'skipped',
      latencyMs: Date.now() - startMs,
    };
  }

  // 0b. Handle pending .call / .video confirmation ("yes" / "no") in this chat
  if (params.ctx?.isOwnerSender) {
    const callConfirm = await tryHandlePendingCallConfirmation({
      uid: runtime.uid,
      chatJid,
      senderId,
      text: cleanMsg,
      sock: params.ctx?.sock,
    });
    if (callConfirm.matched) {
      return {
        reply: callConfirm.reply ?? '',
        skipped: false,
        reason: callConfirm.reason ?? 'Call confirmation',
        engine: 'bot-menu',
        status: 'replied',
        latencyMs: Date.now() - startMs,
      };
    }
  }

  // 1. Check Bot Menu & Reaction commands first
  const menuRes = await runMenuCommand(runtime, cleanMsg, params.contactName, startMs, params.ctx);
  if (menuRes.matched) {
    const latencyMs = Date.now() - startMs;
    if (menuRes.error) {
      recordRuntimeError(runtime, 'command', menuRes.error);
      const friendlyError = `⚠️ ${menuRes.error}. Please try again shortly.`;
      return {
        reply: friendlyError,
        skipped: false,
        reason: menuRes.error,
        engine: 'bot-menu',
        status: 'replied',
        latencyMs,
        error: menuRes.error,
      };
    }
    return {
      reply: menuRes.reply ?? '',
      alreadySentOnWhatsApp: menuRes.alreadySentOnWhatsApp,
      skipped: false,
      reason: menuRes.reason ?? 'Bot Menu',
      engine: 'bot-menu',
      status: 'replied',
      latencyMs,
    };
  }

  // 1a. Active chat-isolated game input (e.g. "5" in TTT or "CRANE" in Wordle ONLY inside THIS chatJid)
  if (runtime.advancedConfig.capabilityToggles?.gamesArena !== false) {
    const activeGameRes = tryHandleActiveChatGameInput({
      uid: runtime.uid,
      chatJid,
      senderId,
      senderName: params.contactName,
      text: cleanMsg,
      prefix: runtime.config.menuPrefix || '!',
    });
    if (activeGameRes.matched) {
      if (activeGameRes.gifTag && params.ctx?.sock && params.ctx.remoteJid && activeGameRes.reply) {
        params.ctx.onWillReply?.();
        await sendGifOrTextOnWhatsApp(runtime, params.ctx, activeGameRes.gifTag, activeGameRes.reply, activeGameRes.mentions);
        return {
          reply: activeGameRes.reply,
          alreadySentOnWhatsApp: true,
          skipped: false,
          reason: activeGameRes.reason ?? 'Active game turn',
          engine: 'bot-menu',
          status: 'replied',
          latencyMs: Date.now() - startMs,
        };
      }
      return {
        reply: activeGameRes.reply ?? '',
        skipped: false,
        reason: activeGameRes.reason ?? 'Active game turn',
        engine: 'bot-menu',
        status: 'replied',
        latencyMs: Date.now() - startMs,
      };
    }
  }

  // 1b. Direct Owner Assistant Mode in Self-Chat ("Message Yourself")
  if (params.ctx?.isSelfChat) {
    const assistantRes = await runOwnerAssistantChat(runtime, cleanMsg, startMs, params.ctx);
    const latencyMs = Date.now() - startMs;
    const cleanedReply = suppressRawToolConfirmation(
      assistantRes.reply,
      Boolean(assistantRes.reason?.includes('('))
    );
    const finalReply =
      cleanedReply ||
      (assistantRes.error
        ? `⚠️ Google AI servers are currently experiencing peak demand. Please try again in a moment, or type ${runtime.config.menuPrefix || '!'}menu for direct bot actions.`
        : '');
    return {
      reply: finalReply || null,
      alreadySentOnWhatsApp: assistantRes.alreadySentOnWhatsApp,
      skipped: !finalReply && !assistantRes.alreadySentOnWhatsApp && !assistantRes.error,
      reason: assistantRes.reason || assistantRes.error || 'Owner Assistant',
      engine: 'gemini-3.5-flash-lite',
      status: assistantRes.error
        ? 'error'
        : finalReply || assistantRes.alreadySentOnWhatsApp
          ? 'replied'
          : 'skipped',
      latencyMs,
      error: assistantRes.error,
    };
  }

  // 1c. Premium subscription check for auto-replying (admins exempted)
  if (!params.ctx?.isOwnerSender && !isRuntimeAdminExempt(runtime)) {
    const premiumCheck = canUseAutoReply(runtime.premium, false);
    if (!premiumCheck.allowed) {
      return {
        reply: null,
        skipped: true,
        reason: premiumCheck.reason || 'Premium subscription required for auto-reply.',
        engine: 'policy',
        status: 'skipped',
        latencyMs: Date.now() - startMs,
      };
    }
  }

  // 2. Global automation toggle & Temporary pause check
  if (!runtime.config.automationEnabled) {
    return {
      reply: null,
      skipped: true,
      reason: 'Auto-reply is off globally',
      engine: 'policy',
      status: 'skipped',
      latencyMs: Date.now() - startMs,
    };
  }

  if (runtime.config.pauseUntil) {
    const pauseMs = Date.parse(runtime.config.pauseUntil);
    if (Number.isFinite(pauseMs) && Date.now() < pauseMs) {
      return {
        reply: null,
        skipped: true,
        reason: `Automation paused until ${new Date(pauseMs).toLocaleTimeString()}`,
        engine: 'policy',
        status: 'skipped',
        latencyMs: Date.now() - startMs,
      };
    }
  }

  if (isWithinQuietHours(runtime.config)) {
    return {
      reply: null,
      skipped: true,
      reason: `Quiet Hours active (${runtime.config.quietHoursStart || '23:00'}–${runtime.config.quietHoursEnd || '07:00'})`,
      engine: 'policy',
      status: 'skipped',
      latencyMs: Date.now() - startMs,
    };
  }

  // 3. Group & Private chat rules
  const groupConfig = params.isGroup ? runtime.groupConfigs.get(chatJid) : undefined;
  if (params.isGroup) {
    if (groupConfig) {
      groupConfig.messageCount = (groupConfig.messageCount || 0) + 1;
      groupConfig.lastActiveAt = new Date().toISOString();
    }

    if (groupConfig && (groupConfig.status === 'excluded' || !groupConfig.enabled)) {
      return {
        reply: null,
        skipped: true,
        reason: `Auto-reply excluded/disabled for group "${groupConfig.subject}"`,
        engine: 'policy',
        status: 'skipped',
        latencyMs: Date.now() - startMs,
      };
    }

    const trigger = groupConfig?.replyTrigger ?? (runtime.config.autoReplyGroups ? 'all' : 'ignore');
    if (trigger === 'ignore' || (!runtime.config.autoReplyGroups && groupConfig?.status !== 'allowed')) {
      return {
        reply: null,
        skipped: true,
        reason: 'Group auto-reply is off',
        engine: 'policy',
        status: 'skipped',
        latencyMs: Date.now() - startMs,
      };
    }

    if (trigger === 'mention' || trigger === 'quote') {
      const ctxInfo = extractContextInfo(params.ctx?.rawMsg?.message);
      const sock = params.ctx?.sock;
      const ownJid = sock ? getOwnWhatsAppJid(sock) : '';
      const ownLid = (sock?.user as { lid?: string } | undefined)?.lid
        ? jidNormalizedUser((sock!.user as { lid?: string }).lid!)
        : '';
      const ownPhone = normalizePhone(runtime.phoneNumber ?? undefined);
      const botNameLower = (runtime.config.botName || 'X-Corp AI').trim().toLowerCase();

      const mentionedJids = (ctxInfo?.mentionedJid ?? []).map((j) => jidNormalizedUser(j));
      const isMentioned = Boolean(
        (ownJid && mentionedJids.includes(ownJid)) ||
          (ownLid && mentionedJids.includes(ownLid)) ||
          (ownPhone && cleanMsg.includes(`@${ownPhone}`)) ||
          (botNameLower.length >= 2 && cleanMsg.toLowerCase().includes(`@${botNameLower}`))
      );

      const quotedSender = ctxInfo?.participant ? jidNormalizedUser(ctxInfo.participant) : '';
      const quotedId = ctxInfo?.stanzaId || '';
      const isQuotingBot = Boolean(
        (ownJid && quotedSender === ownJid) ||
          (ownLid && quotedSender === ownLid) ||
          (quotedId && runtime.sentBotMessageIds.has(quotedId))
      );

      if (trigger === 'mention' && !isMentioned && !isQuotingBot) {
        return {
          reply: null,
          skipped: true,
          reason: `Group "${groupConfig?.subject || 'Group'}" set to Mention-only`,
          engine: 'policy',
          status: 'skipped',
          latencyMs: Date.now() - startMs,
        };
      }
      if (trigger === 'quote' && !isQuotingBot) {
        return {
          reply: null,
          skipped: true,
          reason: `Group "${groupConfig?.subject || 'Group'}" set to Quote-reply only`,
          engine: 'policy',
          status: 'skipped',
          latencyMs: Date.now() - startMs,
        };
      }
    }
  } else if (!runtime.config.autoReplyPrivateChats) {
    return {
      reply: null,
      skipped: true,
      reason: 'Private chat auto-reply is off',
      engine: 'policy',
      status: 'skipped',
      latencyMs: Date.now() - startMs,
    };
  }

  // 4. Approved & Blocked Contacts check
  const matchedContact = runtime.contacts.find((c) => {
    if (c.name.toLowerCase() === params.contactName.toLowerCase()) return true;
    if (cleanPhone && normalizePhone(c.phone) === cleanPhone) return true;
    return false;
  });

  if (matchedContact?.blocked) {
    return {
      reply: null,
      skipped: true,
      reason: `"${matchedContact.name}" is excluded from auto-reply`,
      engine: 'policy',
      status: 'blocked',
      latencyMs: Date.now() - startMs,
    };
  }

  if (
    !params.isGroup &&
    runtime.advancedConfig.privacySettings?.ignoreUnknownContacts &&
    !matchedContact &&
    !(cleanPhone && runtime.knownContacts.has(cleanPhone))
  ) {
    return {
      reply: null,
      skipped: true,
      reason: 'Unknown contact ignored by privacy setting',
      engine: 'policy',
      status: 'skipped',
      latencyMs: Date.now() - startMs,
    };
  }

  if (!params.isGroup && runtime.config.enforceServerAllowlist) {
    if (!matchedContact || !matchedContact.enabled) {
      return {
        reply: null,
        skipped: true,
        reason: !matchedContact
          ? `"${params.contactName}" is not in Approved Contacts`
          : `Auto-reply paused for "${matchedContact.name}"`,
        engine: 'policy',
        status: 'skipped',
        latencyMs: Date.now() - startMs,
      };
    }
  }

  // Apply configured reply delay (per-contact override or global) cleanly
  const desiredDelayMs =
    typeof matchedContact?.replyDelayMs === 'number'
      ? matchedContact.replyDelayMs
      : typeof runtime.config.replyDelayMs === 'number'
        ? runtime.config.replyDelayMs
        : 0;
  if (desiredDelayMs > 0 && params.source === 'whatsapp-linked') {
    await new Promise((resolve) => setTimeout(resolve, Math.min(15000, desiredDelayMs)));
  }

  // 5. Instant Keyword Rules
  const activeRules = runtime.rules.filter((r) => r.enabled);
  const instantMatch = activeRules.find((r) => r.mode === 'instant' && matchesRule(cleanMsg, r));
  if (instantMatch) {
    params.ctx?.onWillReply?.();
    if (matchedContact) {
      matchedContact.messageCount = (matchedContact.messageCount || 0) + 1;
      matchedContact.lastActiveAt = new Date().toISOString();
    }
    if (groupConfig) groupConfig.replyCount = (groupConfig.replyCount || 0) + 1;
    return {
      reply: formatFinalReply(instantMatch.responseTemplate, runtime.config),
      skipped: false,
      reason: `Instant rule: ${instantMatch.name}`,
      engine: 'instant-rule',
      status: 'replied',
      latencyMs: Date.now() - startMs,
    };
  }

  // 6. Smart Gemini AI Reply with Personality Studio & Strict Chat Isolation
  if (!process.env.GEMINI_API_KEY) {
    const errText = 'GEMINI_API_KEY is not configured in server environment variables.';
    recordRuntimeError(runtime, 'gemini-ai', errText);
    return {
      reply: null,
      skipped: false,
      reason: errText,
      engine: 'gemini-3.5-flash-lite',
      status: 'error',
      latencyMs: Date.now() - startMs,
      error: errText,
    };
  }

  const aiQuota = consumeDailyAiQuota(runtime, 'text');
  if (!aiQuota.allowed) {
    const resetHhMm = aiQuota.resetsAtUtc.slice(11, 16);
    const quotaMsg = `Daily AI limit reached (${aiQuota.used}/${aiQuota.limit}). Resets at ${resetHhMm} UTC.`;
    recordAuditEvent(runtime, 'security', 'quota', quotaMsg);
    if (params.source === 'app') {
      return {
        reply: null,
        skipped: false,
        reason: quotaMsg,
        engine: 'policy',
        status: 'blocked',
        latencyMs: Date.now() - startMs,
        error: quotaMsg,
      };
    }
    return {
      reply: null,
      skipped: true,
      reason: quotaMsg,
      engine: 'policy',
      status: 'skipped',
      latencyMs: Date.now() - startMs,
    };
  }

  params.ctx?.onWillReply?.();

  const selectedModel: 'gemini-3.5-flash-lite' | 'gemini-3.5-flash' | 'gemini-4-hydrogen' =
    runtime.config.aiModel === 'gemini-4-hydrogen'
      ? 'gemini-4-hydrogen'
      : runtime.config.aiModel === 'gemini-3.5-flash'
        ? 'gemini-3.5-flash'
        : 'gemini-3.5-flash-lite';

  try {
    const hintMatches = activeRules.filter((r) => r.mode === 'ai_hint' && matchesRule(cleanMsg, r));
    const effectivePersonality: PersonalityStyle =
      (params.isGroup && groupConfig?.personality
        ? groupConfig.personality
        : matchedContact?.personality || runtime.config.personalityStyle) || 'friendly';
    const personalityGuidance =
      PERSONALITY_DESCRIPTIONS[effectivePersonality] ??
      TONE_DESCRIPTIONS[runtime.config.tone] ??
      TONE_DESCRIPTIONS.casual;

    const replyCtxInfo = extractContextInfo(params.ctx?.rawMsg?.message);
    const quotedText = replyCtxInfo?.quotedMessage
      ? extractWhatsAppText({ message: replyCtxInfo.quotedMessage }).trim()
      : '';
    const quotedMediaDesc =
      !quotedText && replyCtxInfo?.quotedMessage
        ? detectMediaDescriptor(replyCtxInfo.quotedMessage)
        : null;
    const quotedContextLine = quotedText
      ? quotedText.slice(0, 400)
      : quotedMediaDesc && quotedMediaDesc.mediaType !== 'text'
        ? `[${quotedMediaDesc.mediaType}${quotedMediaDesc.caption ? `: ${quotedMediaDesc.caption}` : ''}]`
        : '';

    const needsDeepReasoning = isAnalyticalOrFactualQuery(`${quotedContextLine} ${cleanMsg}`);

    const lengthMode = runtime.config.responseLength || 'balanced';
    const baseMaxWords = matchedContact?.maxWords || runtime.config.maxWords || 45;
    const rawMaxWords =
      lengthMode === 'short'
        ? Math.min(25, baseMaxWords)
        : lengthMode === 'detailed'
          ? Math.max(120, baseMaxWords)
          : baseMaxWords;
    // Do not chop off factual/analytical answers mid-thought
    const effectiveMaxWords =
      needsDeepReasoning && lengthMode !== 'short' ? Math.max(95, rawMaxWords) : rawMaxWords;

    const emojiMode = runtime.config.emojiLevel || 'balanced';
    const emojiRule =
      emojiMode === 'minimal'
        ? 'Use very few or zero emojis (max 1 only if natural).'
        : emojiMode === 'rich'
          ? 'Use expressive, natural emojis throughout the reply where appropriate.'
          : 'Use emojis moderately when natural.';

    const senderLabel = matchedContact?.name ?? params.contactName;
    const threadKey = canonicalThreadKey(params.ctx?.threadKey || cleanPhone || senderLabel);
    const antiRepeat = getRecentRepliesHint(runtime, threadKey);
    const effectiveLanguage = (
      (params.isGroup ? groupConfig?.language : matchedContact?.language) ||
      runtime.config.defaultLanguage ||
      'auto'
    ).trim();

    const nowDate = new Date().toLocaleString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const businessActive = false;

    const systemParts: string[] = [
      `Assistant identity: ${runtime.config.botName || 'X-Corp AI'} (X-Corp AI), created by ${BOT_CREATOR_NAME}.`,
      BOT_IDENTITY_DIRECTIVE,
      runtime.config.systemPrompt,
      buildHumanEmotionDirective(),
      `Personality & Language Style: ${personalityGuidance}`,
      effectiveLanguage && effectiveLanguage !== 'auto'
        ? `Reply language: ALWAYS write your reply naturally in ${effectiveLanguage}.`
        : 'Reply language: Match the language of the incoming message naturally (or user context).',
      `Emoji preference: ${emojiRule}`,
      `Current date & time: ${nowDate} (${new Date().toISOString().slice(0, 10)})`,
      'ACCURACY & HONESTY (MANDATORY): Think carefully before replying. Double-check any math, logic, dates, or factual claims silently first. NEVER guess, bluff, or invent unknown private plans, locations, schedules, or promises. If you are not sure about a detail not present in Verified Facts or this chat, warmly say you will check with the owner instead of guessing.',
      `Target length: Keep reply natural and conversational (around or under ${effectiveMaxWords} words). Output ONLY clean WhatsApp text (no quotes, NO ### headings, NO --- rules, NO **double asterisks**, and NO LaTeX like $$, $, \\frac, or \\text). Put the direct answer first, use plain fractions like 17/30, and use Unicode math (×, ÷, ², √, ≤, ≥, ≠).`,
      'CRITICAL ISOLATION: Stay strictly focused on THIS single conversation only. Never mention or carry over topics, names, or promises from any other chat.',
      `Current chat partner: ${senderLabel}${params.isGroup && groupConfig ? ` (in group "${groupConfig.subject}")` : ''}.`,
    ];

    if (antiRepeat) systemParts.push(antiRepeat);
    if (matchedContact?.relationship) systemParts.push(`Relationship: ${matchedContact.relationship}.`);
    if (matchedContact?.customInstruction) systemParts.push(`Contact instruction: ${matchedContact.customInstruction}`);
    if (groupConfig?.customInstruction) systemParts.push(`Group instruction: ${groupConfig.customInstruction}`);
    if (groupConfig?.groupRules?.trim()) systemParts.push(`Group rules (enforce or reference when relevant): ${groupConfig.groupRules.trim()}`);
    if (hintMatches.length > 0) {
      systemParts.push(
        'Verified facts:\n' + hintMatches.map((h) => `- ${h.name}: ${h.responseTemplate}`).join('\n')
      );
    }

    const underQuotaPressure = isQuotaPressureActive();
    const memoryBlock = runtime.config.useConversationMemory
      ? buildConversationContextBlock(runtime.memory[threadKey] ?? [], senderLabel, underQuotaPressure)
      : { earlierAnchor: '', recentLines: [] };

    if (memoryBlock.earlierAnchor) {
      systemParts.push(`Earlier context from THIS chat (memory anchor): ${memoryBlock.earlierAnchor}`);
    }
    if (underQuotaPressure) {
      systemParts.push(
        'Concise mode active: Keep your answer crisp, direct, and accurate (under 35 words unless calculations or steps require slightly more).'
      );
    }

    const quotedBlock = quotedContextLine
      ? `[Replying to earlier message: "${quotedContextLine}"]\n`
      : '';

    const promptContent =
      memoryBlock.recentLines.length > 0
        ? `Recent chat with ${senderLabel}:\n${memoryBlock.recentLines.join('\n')}\n\n${quotedBlock}Latest from ${senderLabel}: ${cleanMsg}\n\nReply:`
        : `${quotedBlock}Incoming from ${senderLabel}: ${cleanMsg}\n\nReply:`;

    const allModels: Array<'gemini-3.5-flash-lite' | 'gemini-3.5-flash' | 'gemini-4-hydrogen'> = [
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
      'gemini-3.5-flash',
    ];
    const fallbackModels = allModels.filter((m) => m !== selectedModel);

    const configuredTemp = typeof runtime.config.aiTemperature === 'number' ? runtime.config.aiTemperature : 0.7;
    const effectiveTemp = needsDeepReasoning ? Math.min(configuredTemp, 0.25) : configuredTemp;

    const enableBusinessTools =
      businessActive &&
      !params.isGroup &&
      !underQuotaPressure &&
      (runtime.businessProfile.bookingEnabled || runtime.businessProfile.ordersEnabled);

    const customerBusinessTools: FunctionDeclaration[] = [];
    if (enableBusinessTools && runtime.businessProfile.bookingEnabled) {
      customerBusinessTools.push({
        name: 'create_booking',
        description:
          'Save and confirm a real customer appointment booking once customer name, service type, preferred date, and preferred time are ALL provided.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            customer_name: { type: Type.STRING, description: 'Full name of the customer.' },
            service_name: { type: Type.STRING, description: 'Requested service type.' },
            preferred_date: { type: Type.STRING, description: 'Preferred date (e.g. 2026-12-30 or Tomorrow).' },
            preferred_time: { type: Type.STRING, description: 'Preferred time (e.g. 2:00 PM).' },
            notes: { type: Type.STRING, description: 'Optional extra requests or notes.' },
          },
          required: ['customer_name', 'service_name', 'preferred_date', 'preferred_time'],
        },
      });
    }
    if (enableBusinessTools && runtime.businessProfile.ordersEnabled) {
      customerBusinessTools.push({
        name: 'create_order',
        description:
          'Create a real customer product/service order, calculate exact verified server-side totals, and return the order ID plus checkout/payment instructions.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            customer_name: { type: Type.STRING, description: 'Customer full name.' },
            items: {
              type: Type.ARRAY,
              description: 'List of items and quantities to order.',
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING, description: 'Exact product or service name from catalog.' },
                  quantity: { type: Type.NUMBER, description: 'Quantity requested (positive integer).' },
                },
                required: ['name', 'quantity'],
              },
            },
            delivery_address: { type: Type.STRING, description: 'Delivery address or "pickup".' },
            notes: { type: Type.STRING, description: 'Optional order instructions.' },
          },
          required: ['customer_name', 'items'],
        },
      });
    }
    if (enableBusinessTools) {
      customerBusinessTools.push({
        name: 'lookup_customer_requests',
        description: 'Look up this customer own recent bookings and orders in this chat.',
        parameters: { type: Type.OBJECT, properties: {} },
      });
    }

    const notifyOwnerSelf = async (notice: string) => {
      try {
        const sock = params.ctx?.sock;
        if (!sock || runtime.status !== 'connected' || params.source !== 'whatsapp-linked') return;
        const ownJid = getOwnWhatsAppJid(sock);
        if (!ownJid) return;
        const sent = await sock.sendMessage(ownJid, { text: formatTextForWhatsApp(notice) });
        if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
      } catch {
        // Non-fatal owner notification
      }
    };

    const bizContents: Array<{ role: 'user' | 'model'; parts: any[] }> = [
      { role: 'user', parts: [{ text: promptContent }] },
    ];
    let resp = await callGeminiWithResilience({
      primaryModel: selectedModel,
      fallbackModels,
      contents: enableBusinessTools ? bizContents : promptContent,
      systemInstruction: systemParts.join('\n\n'),
      ...(enableBusinessTools && customerBusinessTools.length > 0
        ? { tools: [{ functionDeclarations: customerBusinessTools }] }
        : {}),
      thinkingLevel:
        needsDeepReasoning && !underQuotaPressure ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
      temperature: effectiveTemp,
      contextTag: 'auto-reply',
      timeoutMs: underQuotaPressure ? 20000 : 28000,
      onAudit: (ev) => recordAuditEvent(runtime, ev.category, 'auto-reply', ev.summary, ev),
    });

    const businessActions: string[] = [];
    if (enableBusinessTools && customerBusinessTools.length > 0) {
      for (let step = 0; step < 3; step += 1) {
        const calls = resp.response.functionCalls;
        const modelContent = resp.response.candidates?.[0]?.content;
        if (!calls || calls.length === 0 || !modelContent) break;

        bizContents.push(modelContent as { role: 'user' | 'model'; parts: any[] });
        const toolResponseParts: any[] = [];

        for (const call of calls) {
          const args = (call.args ?? {}) as Record<string, unknown>;
          let output: Record<string, unknown> = { ok: false, error: 'Unknown business tool' };

          if (call.name === 'create_booking') {
            const custName = String(args.customer_name || senderLabel || '').trim().slice(0, 80);
            const svcQuery = String(args.service_name || '').trim().slice(0, 80);
            const prefDate = String(args.preferred_date || '').trim().slice(0, 60);
            const prefTime = String(args.preferred_time || '').trim().slice(0, 40);
            const notes = String(args.notes || '').trim().slice(0, 300);

            if (!custName || !svcQuery || !prefDate || !prefTime) {
              output = {
                ok: false,
                error: 'Missing required fields: customer_name, service_name, preferred_date, and preferred_time.',
              };
            } else {
              const matchedSvc = findCatalogItem(runtime.businessProfile, svcQuery);
              const nowIso = new Date().toISOString();
              const booking: BusinessBooking = {
                id: `BK-${Date.now().toString(36).slice(-5).toUpperCase()}${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
                threadKey,
                customerName: custName,
                customerPhone: cleanPhone || params.phone || '',
                serviceName: matchedSvc?.name ?? svcQuery,
                servicePrice: matchedSvc?.price ?? 0,
                date: prefDate,
                time: prefTime,
                notes,
                status: 'confirmed',
                createdAt: nowIso,
                updatedAt: nowIso,
              };
              runtime.bookings = [booking, ...runtime.bookings].slice(0, 200);
              saveRuntimeCache(runtime);
              businessActions.push(`booking:${booking.id}`);
              recordAuditEvent(runtime, 'automation', 'business-booking', `New booking ${booking.id} for ${custName} (${booking.serviceName})`);
              void notifyOwnerSelf(
                `*New Booking ${booking.id}*\nCustomer: ${custName}${booking.customerPhone ? ` (+${booking.customerPhone})` : ''}\nService: ${booking.serviceName}${booking.servicePrice > 0 ? ` (${formatMoney(booking.servicePrice, runtime.businessProfile.currency)})` : ''}\nWhen: ${prefDate} at ${prefTime}${notes ? `\nNotes: ${notes}` : ''}`
              );
              output = {
                ok: true,
                booking_id: booking.id,
                service: booking.serviceName,
                price: booking.servicePrice > 0 ? formatMoney(booking.servicePrice, runtime.businessProfile.currency) : 'Price to be confirmed',
                date: booking.date,
                time: booking.time,
                status: booking.status,
              };
            }
          } else if (call.name === 'create_order') {
            const custName = String(args.customer_name || senderLabel || '').trim().slice(0, 80);
            const rawList = Array.isArray(args.items) ? args.items : [];
            const deliveryAddr = String(args.delivery_address || 'pickup').trim().slice(0, 200);
            const notes = String(args.notes || '').trim().slice(0, 300);

            const resolvedItems: Array<{ catalogId?: string; name: string; unitPrice: number; quantity: number }> = [];
            const missingItems: string[] = [];
            for (const row of rawList) {
              if (!row || typeof row !== 'object') continue;
              const r = row as Record<string, unknown>;
              const qName = String(r.name || '').trim();
              const qty = Math.max(1, Math.min(500, Math.floor(Number(r.quantity) || 1)));
              if (!qName) continue;
              const found = findCatalogItem(runtime.businessProfile, qName);
              if (!found) {
                missingItems.push(qName);
              } else if (!found.inStock) {
                missingItems.push(`${found.name} (out of stock)`);
              } else {
                resolvedItems.push({
                  catalogId: found.id,
                  name: found.name,
                  unitPrice: found.price,
                  quantity: qty,
                });
              }
            }

            if (missingItems.length > 0 && resolvedItems.length === 0) {
              output = {
                ok: false,
                error: `These items could not be ordered because they aren't available in the verified catalog: ${missingItems.join(', ')}. Ask the customer to pick from available items.`,
              };
            } else if (resolvedItems.length === 0) {
              output = { ok: false, error: 'No valid catalog items provided.' };
            } else {
              const isPickup = deliveryAddr.toLowerCase().includes('pickup') || deliveryAddr.toLowerCase().includes('pick up');
              const totals = calculateOrderTotals(
                resolvedItems,
                isPickup ? 0 : runtime.businessProfile.deliveryFee,
                runtime.businessProfile.taxPercent
              );
              const nowIso = new Date().toISOString();
              const order: BusinessOrder = {
                id: `ORD-${Date.now().toString(36).slice(-5).toUpperCase()}${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
                threadKey,
                customerName: custName,
                customerPhone: cleanPhone || params.phone || '',
                items: totals.items,
                subtotal: totals.subtotal,
                deliveryFee: totals.deliveryFee,
                taxAmount: totals.taxAmount,
                total: totals.total,
                currency: runtime.businessProfile.currency,
                deliveryAddress: deliveryAddr,
                notes,
                status: 'awaiting_payment',
                createdAt: nowIso,
                updatedAt: nowIso,
              };
              runtime.orders = [order, ...runtime.orders].slice(0, 200);
              saveRuntimeCache(runtime);
              businessActions.push(`order:${order.id}`);
              recordAuditEvent(runtime, 'automation', 'business-order', `New order ${order.id} from ${custName} (${formatMoney(order.total, order.currency)})`);
              void notifyOwnerSelf(
                `*New Order ${order.id}*\nCustomer: ${custName}${order.customerPhone ? ` (+${order.customerPhone})` : ''}\nItems: ${order.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}\nTotal: ${formatMoney(order.total, order.currency)}\nDelivery: ${deliveryAddr}${notes ? `\nNotes: ${notes}` : ''}`
              );
              output = {
                ok: true,
                order_id: order.id,
                items: order.items.map((i) => ({
                  name: i.name,
                  qty: i.quantity,
                  unit_price: formatMoney(i.unitPrice, order.currency),
                  line_total: formatMoney(i.lineTotal, order.currency),
                })),
                subtotal: formatMoney(order.subtotal, order.currency),
                delivery_fee: formatMoney(order.deliveryFee, order.currency),
                tax: formatMoney(order.taxAmount, order.currency),
                total: formatMoney(order.total, order.currency),
                payment_instructions: runtime.businessProfile.paymentInstructions || 'Owner will share payment details shortly.',
                unavailable_skipped: missingItems,
              };
            }
          } else if (call.name === 'lookup_customer_requests') {
            const myBookings = runtime.bookings
              .filter((b) => b.threadKey === threadKey)
              .slice(0, 5)
              .map((b) => ({ id: b.id, service: b.serviceName, date: b.date, time: b.time, status: b.status }));
            const myOrders = runtime.orders
              .filter((o) => o.threadKey === threadKey)
              .slice(0, 5)
              .map((o) => ({
                id: o.id,
                total: formatMoney(o.total, o.currency),
                status: o.status,
                items: o.items.map((i) => `${i.quantity}x ${i.name}`).join(', '),
              }));
            output = { ok: true, bookings: myBookings, orders: myOrders };
          }

          toolResponseParts.push({
            functionResponse: {
              ...(call.id ? { id: call.id } : {}),
              name: call.name,
              response: output,
            },
          });
        }

        bizContents.push({ role: 'user', parts: toolResponseParts });
        resp = await callGeminiWithResilience({
          primaryModel: selectedModel,
          fallbackModels,
          contents: bizContents,
          systemInstruction: systemParts.join('\n\n'),
          tools: [{ functionDeclarations: customerBusinessTools }],
          thinkingLevel: ThinkingLevel.LOW,
          temperature: effectiveTemp,
          contextTag: 'auto-reply-business',
          timeoutMs: 25000,
          onAudit: (ev) => recordAuditEvent(runtime, ev.category, 'auto-reply-business', ev.summary, ev),
        });
      }
    }

    const generated = resp.text.trim();
    if (!generated) throw new Error('Model returned an empty reply.');

    recordBotReply(runtime, threadKey, generated);
    if (matchedContact) {
      matchedContact.messageCount = (matchedContact.messageCount || 0) + 1;
      matchedContact.lastActiveAt = new Date().toISOString();
    }
    if (groupConfig) groupConfig.replyCount = (groupConfig.replyCount || 0) + 1;

    let replyText = generated;
    if (!params.isGroup && runtime.config.autoGreetingEnabled && runtime.config.autoGreetingText?.trim()) {
      const lastGreet = runtime.greetedChats.get(chatJid) ?? 0;
      if (Date.now() - lastGreet > 86400000) {
        runtime.greetedChats.set(chatJid, Date.now());
        if (runtime.greetedChats.size > 500) {
          const oldest = runtime.greetedChats.keys().next().value;
          if (oldest) runtime.greetedChats.delete(oldest);
        }
        replyText = `${runtime.config.autoGreetingText.trim()}\n\n${replyText}`;
      }
    }

    const finalReply = formatFinalReply(replyText, { ...runtime.config, maxWords: effectiveMaxWords });
    const modelEngine: ActivityLogEntry['engine'] =
      resp.modelUsed === 'gemini-4-hydrogen'
        ? 'gemini-4-hydrogen'
        : resp.modelUsed === 'gemini-3.5-flash'
          ? 'gemini-3.5-flash'
          : 'gemini-3.5-flash-lite';

    const reasonLabel = resp.switchedFallback
      ? `Fallback to ${resp.modelUsed} (${effectivePersonality}, ${resp.retries} retries)`
      : hintMatches.length > 0
        ? `Matched hint: ${hintMatches.map((h) => h.name).join(', ')} [${resp.modelUsed}]`
        : `Personality: ${effectivePersonality} [${resp.modelUsed}]`;

    return {
      reply: finalReply,
      skipped: false,
      reason: reasonLabel,
      engine: modelEngine,
      status: 'replied',
      latencyMs: resp.latencyMs,
    };
  } catch (err) {
    const readable = formatReadableAiError(err);
    recordRuntimeError(runtime, 'gemini-ai', readable);
    if (params.source === 'app') {
      return {
        reply: null,
        skipped: false,
        reason: readable,
        engine: selectedModel,
        status: 'error',
        latencyMs: Date.now() - startMs,
        error: readable,
      };
    }
    const fallbackAway = formatFinalReply(
      "Hello! I am currently away from my phone, but I've received your message and will reply as soon as possible.",
      runtime.config
    );
    return {
      reply: fallbackAway,
      skipped: false,
      reason: `Failover notice (${readable})`,
      engine: selectedModel,
      status: 'replied',
      latencyMs: Date.now() - startMs,
      error: readable,
    };
  }
}

function formatPairingCode(raw: string): string {
  const clean = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

function saveRuntimeCache(runtime: UserBotRuntime): void {
  if (runtime.cacheSaveTimer) {
    clearTimeout(runtime.cacheSaveTimer);
  }
  runtime.cacheSaveTimer = setTimeout(() => {
    runtime.cacheSaveTimer = null;
    try {
      const sessionDir = getSafeSessionDir(runtime.uid);
      if (!fs.existsSync(sessionDir)) return;
      const cachePath = path.join(sessionDir, 'bot-cache.json');
      const payload = JSON.stringify({
        config: runtime.config,
        advancedConfig: runtime.advancedConfig,
        contacts: runtime.contacts,
        groupConfigs: Array.from(runtime.groupConfigs.values()),
        rules: runtime.rules,
        knownContacts: Array.from(runtime.knownContacts.values()).slice(-500),
        antiLinkGroups: Array.from(runtime.antiLinkGroups),
        afkReason: runtime.afkReason,
        afkSince: runtime.afkSince,
        statusPrivacyMode: runtime.statusPrivacyMode,
        statusPrivacyContacts: runtime.statusPrivacyContacts,
        stats: runtime.stats,
        recentErrors: runtime.recentErrors.slice(0, 30),
        scheduledTasks: runtime.scheduledTasks.slice(-100),
        auditEvents: runtime.auditEvents.slice(0, 150),
        commandUsage: runtime.commandUsage,
        dailyMetrics: runtime.dailyMetrics,
        dailyAiUsage: runtime.dailyAiUsage,
        accountEmail: runtime.accountEmail,
        leaderboard: getLeaderboardForUid(runtime.uid, 100),
        pendingDmReplies:
          runtime.replyDelayScheduler.size > 0
            ? runtime.replyDelayScheduler
                .exportPending()
                .map((p) => p.meta)
                .filter((m): m is PersistedPendingReply => Boolean(m))
            : runtime.restoredPendingDmReplies,
        lastOwnerReplyAt: Object.fromEntries(Array.from(runtime.lastOwnerReplyAt.entries()).slice(-500)),
        businessProfile: runtime.businessProfile,
        bookings: runtime.bookings.slice(0, 200),
        orders: runtime.orders.slice(0, 200),
        voiceReplyMode: runtime.voiceReplyMode ?? (runtime.config.voiceAutoReplyTts ? 'voice_notes' : 'off'),
        premium: runtime.premium,
      });
      fs.promises.writeFile(cachePath, payload).catch(() => {});
    } catch {
      // Non-fatal cache write
    }
  }, 300);
}

function loadRuntimeCache(runtime: UserBotRuntime): void {
  try {
    const sessionDir = getSafeSessionDir(runtime.uid);
    const cachePath = path.join(sessionDir, 'bot-cache.json');
    if (!fs.existsSync(cachePath)) return;
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as {
      config?: Partial<BotConfig>;
      advancedConfig?: Partial<BotAdvancedConfig>;
      contacts?: ApprovedContact[];
      groupConfigs?: GroupConfig[];
      rules?: ReplyRule[];
      knownContacts?: DiscoveredContact[];
      antiLinkGroups?: string[];
      afkReason?: string | null;
      afkSince?: number | null;
      statusPrivacyMode?: StatusPrivacyMode;
      statusPrivacyContacts?: string[];
      stats?: UserBotRuntime['stats'];
      recentErrors?: ErrorNotificationItem[];
      scheduledTasks?: ScheduledTask[];
      auditEvents?: AuditEventEntry[];
      commandUsage?: Record<string, number>;
      dailyMetrics?: UserBotRuntime['dailyMetrics'];
      dailyAiUsage?: UserBotRuntime['dailyAiUsage'];
      accountEmail?: string | null;
      leaderboard?: LeaderboardEntry[];
      pendingDmReplies?: PersistedPendingReply[];
      lastOwnerReplyAt?: Record<string, number>;
      businessProfile?: BusinessProfile;
      bookings?: BusinessBooking[];
      orders?: BusinessOrder[];
    };
    if (parsed.config) runtime.config = { ...runtime.config, ...parsed.config };
    if (parsed.advancedConfig) {
      const defAdv = defaultAdvancedRuntimeConfig();
      runtime.advancedConfig = {
        disabledCommands: Array.isArray(parsed.advancedConfig.disabledCommands)
          ? parsed.advancedConfig.disabledCommands
          : defAdv.disabledCommands,
        disabledReactions: Array.isArray(parsed.advancedConfig.disabledReactions)
          ? parsed.advancedConfig.disabledReactions
          : defAdv.disabledReactions,
        commandPermissions: parsed.advancedConfig.commandPermissions ?? defAdv.commandPermissions,
        commandAliases: parsed.advancedConfig.commandAliases ?? defAdv.commandAliases,
        customCommandDescriptions:
          parsed.advancedConfig.customCommandDescriptions ?? defAdv.customCommandDescriptions,
        capabilityToggles: {
          ...defAdv.capabilityToggles,
          ...(parsed.advancedConfig.capabilityToggles ?? {}),
        },
        loggingSettings: {
          ...defAdv.loggingSettings,
          ...(parsed.advancedConfig.loggingSettings ?? {}),
        },
        privacySettings: {
          ...defAdv.privacySettings,
          ...(parsed.advancedConfig.privacySettings ?? {}),
        },
      };
    }
    if (Array.isArray(parsed.contacts)) runtime.contacts = parsed.contacts;
    if (Array.isArray(parsed.groupConfigs)) {
      for (const g of parsed.groupConfigs) {
        if (g?.groupJid) runtime.groupConfigs.set(g.groupJid, g);
      }
    }
    if (Array.isArray(parsed.rules)) runtime.rules = parsed.rules;
    if (Array.isArray(parsed.knownContacts)) {
      for (const c of parsed.knownContacts) {
        const key = c.phone || c.jid;
        if (key) runtime.knownContacts.set(key, c);
      }
    }
    if (Array.isArray(parsed.antiLinkGroups)) {
      runtime.antiLinkGroups = new Set(parsed.antiLinkGroups);
    }
    if (typeof parsed.afkReason === 'string' || parsed.afkReason === null) {
      runtime.afkReason = parsed.afkReason ?? null;
    }
    if (typeof parsed.afkSince === 'number' || parsed.afkSince === null) {
      runtime.afkSince = parsed.afkSince ?? null;
    }
    if (
      parsed.statusPrivacyMode === 'all_contacts' ||
      parsed.statusPrivacyMode === 'only_share_with' ||
      parsed.statusPrivacyMode === 'exclude_contacts'
    ) {
      runtime.statusPrivacyMode = parsed.statusPrivacyMode;
    }
    if (Array.isArray(parsed.statusPrivacyContacts)) {
      runtime.statusPrivacyContacts = parsed.statusPrivacyContacts.filter((s) => typeof s === 'string');
    }
    if (parsed.stats) {
      runtime.stats = { ...runtime.stats, ...parsed.stats };
    }
    if (Array.isArray(parsed.recentErrors)) {
      runtime.recentErrors = parsed.recentErrors
        .filter((e) => e && typeof e.message === 'string')
        .slice(0, 30)
        .map((e) => ({
          id: typeof e.id === 'string' ? e.id : makeId('err'),
          timestamp: typeof e.timestamp === 'string' ? e.timestamp : new Date().toISOString(),
          source: typeof e.source === 'string' ? e.source : 'system',
          message: formatReadableAiError(e.message).slice(0, 400),
        }));
    }
    if (Array.isArray(parsed.scheduledTasks)) {
      runtime.scheduledTasks = parsed.scheduledTasks.slice(-100);
    }
    if (Array.isArray(parsed.auditEvents)) {
      runtime.auditEvents = parsed.auditEvents.slice(0, 150);
    }
    if (parsed.commandUsage && typeof parsed.commandUsage === 'object') {
      runtime.commandUsage = parsed.commandUsage;
    }
    if (parsed.dailyMetrics && typeof parsed.dailyMetrics === 'object') {
      runtime.dailyMetrics = parsed.dailyMetrics;
    }
    if (
      parsed.dailyAiUsage &&
      typeof parsed.dailyAiUsage.date === 'string' &&
      typeof parsed.dailyAiUsage.count === 'number'
    ) {
      runtime.dailyAiUsage = {
        date: parsed.dailyAiUsage.date,
        count: Math.max(0, Math.floor(parsed.dailyAiUsage.count)),
        mediaCount: Math.max(0, Math.floor(Number(parsed.dailyAiUsage.mediaCount) || 0)),
      };
    }
    if (typeof parsed.accountEmail === 'string' && parsed.accountEmail.includes('@')) {
      runtime.accountEmail = parsed.accountEmail.trim().toLowerCase();
      runtime.isAdminAccount = isAdminEmail(runtime.accountEmail, true);
    }
    if (Array.isArray(parsed.leaderboard)) {
      loadLeaderboardForUid(runtime.uid, parsed.leaderboard);
    }
    if (Array.isArray(parsed.pendingDmReplies)) {
      runtime.restoredPendingDmReplies = parsed.pendingDmReplies;
    }
    if (parsed.lastOwnerReplyAt && typeof parsed.lastOwnerReplyAt === 'object') {
      for (const [k, v] of Object.entries(parsed.lastOwnerReplyAt)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
          runtime.lastOwnerReplyAt.set(k, v);
        }
      }
    }
    if (parsed.businessProfile) {
      runtime.businessProfile = sanitizeBusinessProfile(parsed.businessProfile);
    }
    if (Array.isArray(parsed.bookings)) {
      runtime.bookings = parsed.bookings.slice(0, 200);
    }
    if (Array.isArray(parsed.orders)) {
      runtime.orders = parsed.orders.slice(0, 200);
    }
    const rawVm = (parsed as { voiceReplyMode?: unknown }).voiceReplyMode;
    if (rawVm === 'off' || rawVm === 'voice_notes' || rawVm === 'all_dms') {
      runtime.voiceReplyMode = rawVm;
    }
    const rawPremium = (parsed as { premium?: unknown }).premium;
    if (rawPremium) {
      runtime.premium = sanitizePremiumState(rawPremium);
    }
  } catch {
    // Non-fatal cache read
  }
}

function getEffectiveVoiceReplyMode(runtime: UserBotRuntime): 'off' | 'voice_notes' | 'all_dms' {
  if (
    runtime.voiceReplyMode === 'off' ||
    runtime.voiceReplyMode === 'voice_notes' ||
    runtime.voiceReplyMode === 'all_dms'
  ) {
    return runtime.voiceReplyMode;
  }
  return runtime.config.voiceAutoReplyTts ? 'voice_notes' : 'off';
}

function shouldSendAutoVoiceReply(
  runtime: UserBotRuntime,
  incomingWasVoiceNote: boolean,
  replyText: string
): boolean {
  if (!replyText || replyText.length > 500) return false;
  const mode = getEffectiveVoiceReplyMode(runtime);
  if (mode === 'all_dms') return true;
  if (mode === 'voice_notes') return incomingWasVoiceNote;
  return false;
}

async function tryProcessCustomerPaymentReceipt(
  runtime: UserBotRuntime,
  sock: WASocket,
  msg: WAMessage,
  remoteJid: string,
  threadKey: string,
  rawPhone?: string
): Promise<boolean> {
  if (!process.env.GEMINI_API_KEY?.trim()) return false;
  const cleanPhone = rawPhone ? rawPhone.replace(/[^\d]/g, '') : '';
  const openOrder = runtime.orders.find(
    (o) =>
      o.status === 'awaiting_payment' &&
      (o.threadKey === threadKey ||
        (cleanPhone && o.customerPhone.replace(/[^\d]/g, '') === cleanPhone))
  );
  if (!openOrder) return false;

  const imgMsg = unwrapMessageContent(msg.message)?.imageMessage;
  if (!imgMsg) return false;

  const buf = await downloadBaileysBuffer(sock, msg);
  if (!buf || buf.length < 500 || buf.length > 8 * 1024 * 1024) return false;

  const mime = (imgMsg.mimetype || 'image/jpeg').split(';')[0].trim() || 'image/jpeg';
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: [
        {
          type: 'image',
          mime_type: mime,
          data: buf.toString('base64'),
        },
        {
          type: 'text',
          text:
            'Inspect this image and decide if it is a bank transfer receipt, payment confirmation screenshot, POS slip, or checkout proof. Extract any visible payment amount (number only), currency code (like NGN, USD, GBP), reference/transaction ID, sender name, recipient name, confidence (high/medium/low), and short notes. If this is NOT a payment receipt, set isPaymentReceipt to false.',
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            isPaymentReceipt: { type: 'boolean' },
            amount: { type: 'number' },
            currency: { type: 'string' },
            reference: { type: 'string' },
            senderName: { type: 'string' },
            recipientName: { type: 'string' },
            confidence: { type: 'string' },
            notes: { type: 'string' },
          },
          required: ['isPaymentReceipt', 'confidence'],
        },
      },
      store: false,
    });

    const analysis = parsePaymentReceiptAnalysis(interaction.output_text || '');
    if (!analysis.isPaymentReceipt) return false;

    const verdict = evaluateReceiptAgainstOrder(analysis, openOrder);
    openOrder.paymentProofNote = verdict.proofNote;
    openOrder.updatedAt = new Date().toISOString();
    saveRuntimeCache(runtime);

    recordAuditEvent(
      runtime,
      'automation',
      'business:receipt',
      `Receipt attached to ${openOrder.id} (${verdict.statusLabel})`
    );

    const customerReply = buildPaymentReceiptCustomerReply(openOrder, analysis, verdict);
    const sent = await sock.sendMessage(remoteJid, { text: customerReply }, { quoted: msg }).catch(() => null);
    if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);

    const ownJid = getOwnWhatsAppJid(sock);
    if (ownJid) {
      const ownerAlert = buildPaymentReceiptOwnerAlert(openOrder, analysis, verdict);
      const alertSent = await sock.sendMessage(ownJid, { text: ownerAlert }).catch(() => null);
      if (alertSent?.key?.id) runtime.sentBotMessageIds.add(alertSent.key.id);
    }
    return true;
  } catch (err) {
    console.warn(`[WA:${runtime.uid}] Receipt check skipped:`, err instanceof Error ? err.message : err);
    return false;
  }
}

async function deliverDeferredDmReply(
  runtime: UserBotRuntime,
  sock: WASocket,
  entry: PersistedPendingReply
): Promise<void> {
  if (runtime.manualDisconnect || runtime.status !== 'connected' || runtime.sock !== sock) {
    return;
  }
  const pauseUntilMs = runtime.config.pauseUntil
    ? new Date(runtime.config.pauseUntil).getTime()
    : 0;
  if (!runtime.config.automationEnabled || (pauseUntilMs > 0 && pauseUntilMs > Date.now())) {
    return;
  }
  if (!canUseAutoReply(runtime.premium, isRuntimeAdminExempt(runtime)).allowed) {
    return;
  }
  if (
    ownerRepliedSinceMessage(runtime, entry.receivedAtMs, entry.threadKey, [
      entry.remoteJid,
      entry.pnJid,
      ...entry.aliases,
    ])
  ) {
    console.log(
      `[WA:${runtime.uid}] Skipping deferred DM reply to "${entry.contactName}" — owner already replied.`
    );
    return;
  }

  const afterDelayLabel = `after ${entry.delayMin}m unanswered`;
  const result = await generateAutoReplyForRuntime(runtime, {
    contactName: entry.contactName,
    phone: entry.phone,
    message: entry.text,
    isGroup: false,
    source: 'whatsapp-linked',
    ctx: {
      sock,
      remoteJid: entry.remoteJid,
      fallbackJid: entry.pnJid && entry.pnJid !== entry.remoteJid ? entry.pnJid : undefined,
      threadKey: entry.threadKey,
      isOwnerSender: false,
      isSelfChat: false,
    },
  });

  if (
    ownerRepliedSinceMessage(runtime, entry.receivedAtMs, entry.threadKey, [
      entry.remoteJid,
      entry.pnJid,
      ...entry.aliases,
    ])
  ) {
    console.log(
      `[WA:${runtime.uid}] Aborting deferred DM send to "${entry.contactName}" — owner replied during generation.`
    );
    return;
  }

  if (result.reply) {
    result.reply = formatTextForWhatsApp(result.reply);
  }
  if (result.reason && !result.reason.includes('unanswered')) {
    result.reason = `${result.reason} (${afterDelayLabel})`;
  }

  const nowIso = new Date().toISOString();
  let replyEntry: ChatMessage | undefined;
  if (result.reply && !result.skipped && result.status === 'replied') {
    if (result.alreadySentOnWhatsApp) {
      runtime.stats.totalMessagesAnswered += 1;
      replyEntry = {
        id: makeId('msg'),
        role: 'bot',
        text: result.reply,
        timestamp: nowIso,
        engine: result.engine,
        latencyMs: result.latencyMs,
        status: 'delivered',
      };
    } else {
      try {
        let sent;
        try {
          sent = await sock.sendMessage(entry.remoteJid, { text: result.reply });
        } catch (primaryErr) {
          if (entry.pnJid && entry.pnJid !== entry.remoteJid) {
            sent = await sock.sendMessage(entry.pnJid, { text: result.reply });
          } else {
            throw primaryErr;
          }
        }
        runtime.stats.totalMessagesAnswered += 1;
        bumpDailyMetric(runtime, 'answered', result.latencyMs);
        if (sent?.key?.id) {
          runtime.sentBotMessageIds.add(sent.key.id);
          recordOutgoingMessageInArchive(
            runtime,
            entry.remoteJid,
            entry.contactName,
            sent,
            result.reply,
            'text'
          );
        }
        if (shouldSendAutoVoiceReply(runtime, false, result.reply)) {
          try {
            const vn = await synthesizeVoiceNote(result.reply, runtime.config.ttsLanguage || 'en', {
              voice: runtime.config.ttsVoice,
              audioAi: process.env.GEMINI_API_KEY?.trim() ? audioAi : null,
            });
            const voiceSent = await sock.sendMessage(entry.remoteJid, {
              audio: vn.buffer,
              mimetype: vn.mimetype,
              ptt: vn.ptt,
              seconds: vn.seconds,
              ...(vn.waveform ? { waveform: vn.waveform } : {}),
            });
            if (voiceSent?.key?.id) runtime.sentBotMessageIds.add(voiceSent.key.id);
          } catch {
            // Non-fatal optional voice reply failure
          }
        }
        replyEntry = {
          id: makeId('msg'),
          role: 'bot',
          text: result.reply,
          timestamp: new Date().toISOString(),
          engine: result.engine,
          latencyMs: result.latencyMs,
          status: 'delivered',
        };
      } catch (sendErr) {
        result.status = 'error';
        result.reason =
          sendErr instanceof Error ? sendErr.message : 'Failed to send resumed WhatsApp reply';
        recordRuntimeError(runtime, 'wa-send', result.reason);
      }
    }
  }

  if (replyEntry && !result.error && !result.reason?.startsWith('Failover notice')) {
    runtime.memory[entry.threadKey] = [...(runtime.memory[entry.threadKey] ?? []), replyEntry].slice(-40);
  }

  const logSettings = runtime.advancedConfig.loggingSettings;
  const shouldSkipLog = result.status === 'skipped' && logSettings?.saveSkippedLogs === false;
  if (!shouldSkipLog && (logSettings?.saveIncomingLogs !== false || result.status !== 'replied')) {
    const maskPhone = (p?: string) =>
      p && logSettings?.maskSensitivePhones && p.length > 5
        ? `${p.slice(0, 3)}****${p.slice(-2)}`
        : p;
    runtime.pendingEvents = [
      ...runtime.pendingEvents,
      {
        threadId: entry.threadKey,
        contactName: entry.contactName,
        phone: entry.phone,
        incomingMessage: {
          id: makeId('msg'),
          role: 'contact' as const,
          text: entry.text,
          timestamp: nowIso,
        },
        replyMessage: replyEntry,
        logEntry: {
          id: makeId('log'),
          timestamp: nowIso,
          source: 'whatsapp-linked' as const,
          contact: entry.contactName,
          phone: maskPhone(entry.phone),
          incomingMessage: entry.text,
          reply: replyEntry?.text ?? null,
          status: result.status,
          reason: result.reason,
          engine: result.engine,
          latencyMs: result.latencyMs,
        },
      },
    ].slice(-50);
  }
  saveRuntimeCache(runtime);
}

function resumePersistedDmReplies(runtime: UserBotRuntime, sock: WASocket): void {
  if (runtime.restoredPendingDmReplies.length === 0) return;
  const pendingToRestore = runtime.restoredPendingDmReplies;
  runtime.restoredPendingDmReplies = [];
  const plan = planResumedPendingReplies(pendingToRestore);

  for (const { entry, delayMs } of plan.toSchedule) {
    if (runtime.replyDelayScheduler.hasPending(entry.threadKey)) continue;
    const targetFireAt = Date.now() + delayMs;
    runtime.replyDelayScheduler.schedule(
      entry.threadKey,
      delayMs,
      entry.aliases,
      () => {
        void deliverDeferredDmReply(runtime, sock, entry);
      },
      Date.now(),
      { ...entry, fireAtMs: targetFireAt }
    );
  }
  if (plan.toSchedule.length > 0 || plan.discardedCount > 0) {
    console.log(
      `[WA:${runtime.uid}] Restored ${plan.toSchedule.length} pending DM timer(s) (${plan.discardedCount} stale discarded).`
    );
  }
  saveRuntimeCache(runtime);
}

const ESSENTIAL_KEY_TYPES = [
  'pre-key',
  'session',
  'sender-key-memory',
  'sender-key',
  'app-state-sync-key',
  'app-state-sync-version',
  'lid-mapping',
  'device-list',
  'tctoken',
  'identity-key',
] as const;

function decodeLegacyId(type: string, encodedId: string): string {
  if (type === 'sender-key') return encodedId.replace(/--/g, '::');
  if (type === 'app-state-sync-key') return encodedId.replace(/__/g, '/');
  return encodedId;
}

function hasSavedSessionFiles(sessionDir: string): { registered: boolean } {
  const fastPath = path.join(sessionDir, 'auth-state.json');
  const legacyPath = path.join(sessionDir, 'creds.json');
  for (const candidate of [fastPath, legacyPath]) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as {
        creds?: { registered?: boolean; me?: { id?: string } };
        registered?: boolean;
        me?: { id?: string };
      };
      const credsObj = parsed.creds ?? parsed;
      if (credsObj.registered === true && credsObj.me?.id) {
        return { registered: true };
      }
    } catch {
      // Ignore corrupt read
    }
  }
  return { registered: false };
}

async function useFastSingleFileAuthState(sessionDir: string): Promise<{
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  flushNow: () => Promise<void>;
}> {
  if (!fs.existsSync(sessionDir)) {
    fs.mkdirSync(sessionDir, { recursive: true });
  }

  const statePath = path.join(sessionDir, 'auth-state.json');
  const bakPath = `${statePath}.bak`;
  const tmpPath = `${statePath}.tmp`;

  let creds: AuthenticationCreds = initAuthCreds();
  let keyStore: Record<string, Record<string, unknown>> = {};

  const tryParseStateFile = (target: string): boolean => {
    if (!fs.existsSync(target)) return false;
    try {
      const raw = fs.readFileSync(target, 'utf-8');
      const parsed = JSON.parse(raw, BufferJSON.reviver) as {
        creds?: AuthenticationCreds;
        keys?: Record<string, Record<string, unknown>>;
      };
      if (parsed?.creds) {
        creds = parsed.creds;
        keyStore = parsed.keys && typeof parsed.keys === 'object' ? parsed.keys : {};
        return true;
      }
    } catch {
      // Try backup or legacy
    }
    return false;
  };

  if (!tryParseStateFile(statePath) && !tryParseStateFile(bakPath)) {
    const legacyCredsPath = path.join(sessionDir, 'creds.json');
    if (fs.existsSync(legacyCredsPath)) {
      try {
        creds = JSON.parse(fs.readFileSync(legacyCredsPath, 'utf-8'), BufferJSON.reviver);
      } catch {
        creds = initAuthCreds();
      }
      try {
        const files = fs.readdirSync(sessionDir);
        for (const file of files) {
          if (!file.endsWith('.json') || file === 'creds.json' || file === 'bot-cache.json') {
            continue;
          }
          if (file.startsWith('message-secret-')) continue;
          const matchedType = ESSENTIAL_KEY_TYPES.find((t) =>
            file.startsWith(`${t.replace(/:/g, '-')}-`)
          );
          if (!matchedType) continue;
          try {
            const encodedId = file.slice(matchedType.length + 1, -'.json'.length);
            const id = decodeLegacyId(matchedType, encodedId);
            const val = JSON.parse(
              fs.readFileSync(path.join(sessionDir, file), 'utf-8'),
              BufferJSON.reviver
            );
            if (!keyStore[matchedType]) keyStore[matchedType] = {};
            keyStore[matchedType][id] = val;
          } catch {
            // Skip individual corrupt legacy file
          }
        }
        for (const file of files) {
          if (file === 'bot-cache.json' || file === 'auth-state.json' || file === 'auth-state.json.bak') {
            continue;
          }
          try {
            fs.unlinkSync(path.join(sessionDir, file));
          } catch {
            // Ignore unlink failure
          }
        }
      } catch {
        // Ignore directory migration error
      }
    }
  }

  let writeChain: Promise<void> = Promise.resolve();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const persistNow = async () => {
    const serialized = JSON.stringify({ creds, keys: keyStore }, BufferJSON.replacer);
    writeChain = writeChain.then(async () => {
      await fs.promises.writeFile(tmpPath, serialized);
      if (fs.existsSync(statePath)) {
        await fs.promises.rename(statePath, bakPath).catch(() => {});
      }
      await fs.promises.rename(tmpPath, statePath);
    });
    await writeChain;
  };

  const schedulePersist = () => {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      persistNow().catch((err) => {
        console.error('[WA AuthState] Failed to flush auth-state.json:', err);
      });
    }, 250);
  };

  await persistNow();

  const keys: AuthenticationState['keys'] = {
    get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
      const bucket = keyStore[type] ?? {};
      const result: { [id: string]: SignalDataTypeMap[T] } = {};
      for (const id of ids) {
        let value = bucket[id];
        if (type === 'app-state-sync-key' && value) {
          value = proto.Message.AppStateSyncKeyData.fromObject(
            value as Record<string, unknown>
          );
        }
        if (value !== null && value !== undefined) {
          result[id] = value as SignalDataTypeMap[T];
        }
      }
      return result;
    },
    set: async (data: SignalDataSet) => {
      for (const category of Object.keys(data) as Array<keyof SignalDataSet>) {
        const entries = data[category];
        if (!entries) continue;
        if (!keyStore[category]) keyStore[category] = {};
        const bucket = keyStore[category];
        for (const id of Object.keys(entries)) {
          const val = entries[id];
          if (val !== null && val !== undefined) {
            bucket[id] = val;
          } else {
            delete bucket[id];
          }
        }
        if (category === 'message-secret') {
          const allIds = Object.keys(bucket);
          if (allIds.length > 200) {
            for (const staleId of allIds.slice(0, allIds.length - 200)) {
              delete bucket[staleId];
            }
          }
        }
      }
      schedulePersist();
    },
    clear: async () => {
      keyStore = {};
      schedulePersist();
    },
    list: async function* <T extends keyof SignalDataTypeMap>(
      type: T
    ): AsyncIterable<readonly [id: string, value: SignalDataTypeMap[T]]> {
      const bucket = keyStore[type] ?? {};
      for (const id of Object.keys(bucket)) {
        let value = bucket[id];
        if (type === 'app-state-sync-key' && value) {
          value = proto.Message.AppStateSyncKeyData.fromObject(
            value as Record<string, unknown>
          );
        }
        if (value !== null && value !== undefined) {
          yield [id, value as SignalDataTypeMap[T]] as const;
        }
      }
    },
    listIds: async function* <T extends keyof SignalDataTypeMap>(
      type: T
    ): AsyncIterable<string> {
      const bucket = keyStore[type] ?? {};
      for (const id of Object.keys(bucket)) {
        if (bucket[id] !== null && bucket[id] !== undefined) {
          yield id;
        }
      }
    },
  };

  return {
    state: { creds, keys },
    saveCreds: async () => {
      schedulePersist();
    },
    flushNow: persistNow,
  };
}

async function handleRevokeRecovery(
  runtime: UserBotRuntime,
  sock: WASocket,
  targetMsgId: string
): Promise<void> {
  if (!runtime.config.antiDeleteEnabled) return;
  if (!targetMsgId || runtime.recoveredRevokeIds.has(targetMsgId)) return;
  if (runtime.sentBotMessageIds.has(targetMsgId)) return;

  const archived = runtime.messageArchive.get(targetMsgId);
  if (!archived) return;
  if (archived.downloadPromise) {
    await archived.downloadPromise.catch(() => {});
  }

  runtime.recoveredRevokeIds.add(targetMsgId);
  if (runtime.recoveredRevokeIds.size > 500) {
    const first = runtime.recoveredRevokeIds.values().next().value;
    if (first) runtime.recoveredRevokeIds.delete(first);
  }

  const nowIso = new Date().toISOString();
  const vaultItem: VaultItem = {
    id: makeId('del'),
    kind: 'deleted',
    contactName: archived.senderName,
    phone: archived.phone,
    mediaType: archived.mediaType,
    ...(archived.textContent ? { textContent: archived.textContent } : {}),
    ...(archived.caption ? { caption: archived.caption } : {}),
    ...(archived.mediaId ? { mediaId: archived.mediaId } : {}),
    ...(archived.mimeType ? { mimeType: archived.mimeType } : {}),
    ...(typeof archived.fileSize === 'number' ? { fileSize: archived.fileSize } : {}),
    timestamp: nowIso,
  };
  runtime.pendingVaultItems = [...runtime.pendingVaultItems, vaultItem].slice(-50);
  runtime.vaultStats.deleted += 1;

  const summaryText =
    archived.textContent ||
    archived.caption ||
    `[Deleted ${archived.mediaType}]`;
  const revokeEvent: PendingWhatsAppEvent = {
    threadId: archived.remoteJid,
    contactName: archived.senderName,
    phone: archived.phone,
    incomingMessage: {
      id: makeId('msg'),
      role: 'contact',
      text: `🗑️ [Deleted message recovered]: ${summaryText}`,
      timestamp: nowIso,
    },
    logEntry: {
      id: makeId('log'),
      timestamp: nowIso,
      source: 'whatsapp-linked',
      contact: archived.senderName,
      phone: archived.phone,
      incomingMessage: summaryText,
      reply: null,
      status: 'skipped',
      reason: 'Anti-Delete recovered deleted message into Vault',
      engine: 'policy',
      latencyMs: 0,
    },
  };
  runtime.pendingEvents = [...runtime.pendingEvents, revokeEvent].slice(-50);

  // Optionally forward recovered deleted message straight to user's own WhatsApp ("Message Yourself")
  const ownJid = getOwnWhatsAppJid(sock);
  if (runtime.config.forwardRecoveredToSelf && ownJid) {
    try {
      const header = `🗑️ *Deleted Message Recovered*\n*From:* ${archived.senderName}${archived.phone ? ` (+${archived.phone})` : ''}`;
      if (archived.mediaId && archived.mediaType !== 'text') {
        const media = readMediaBuffer(runtime.uid, archived.mediaId);
        if (media) {
          const cap = `${header}${archived.caption || archived.textContent ? `\n*Text:* ${archived.caption || archived.textContent}` : ''}`;
          await sendMediaOrTextToJid(
            runtime,
            sock,
            ownJid,
            buildMediaPayload(media.buffer, media.mediaType, media.mimeType, cap)
          );
          return;
        }
      }
      await sendMediaOrTextToJid(runtime, sock, ownJid, {
        text: `${header}\n*Message:* ${summaryText}`,
      });
    } catch {
      // Non-fatal self-forward error
    }
  }
}

function archiveAndInspectMedia(
  runtime: UserBotRuntime,
  sock: WASocket,
  msg: WAMessage,
  meta: {
    remoteJid: string;
    senderName: string;
    phone?: string;
    fromMe: boolean;
    isGroup: boolean;
    isSelfChat?: boolean;
    text: string;
  }
): ArchivedMessage | null {
  const msgId = msg.key.id;
  if (!msgId || !msg.message) return null;

  const isViewOnce = isMessageViewOnce(msg.message);
  const desc = detectMediaDescriptor(msg.message);
  const nowIso = new Date().toISOString();

  const archived: ArchivedMessage = {
    id: msgId,
    remoteJid: meta.remoteJid,
    senderName: meta.senderName,
    phone: meta.phone,
    fromMe: meta.fromMe,
    isGroup: meta.isGroup,
    mediaType: desc.mediaType,
    textContent: meta.text || undefined,
    caption: desc.caption,
    mimeType: desc.mediaType !== 'text' ? desc.mimeType : undefined,
    isViewOnce,
    rawMsg: msg,
    timestamp: nowIso,
  };

  runtime.messageArchive.set(msgId, archived);
  if (runtime.messageArchive.size > 1500) {
    const oldest = runtime.messageArchive.keys().next().value;
    if (oldest) runtime.messageArchive.delete(oldest);
  }
  runtime.knownChats.set(meta.remoteJid, {
    id: meta.remoteJid,
    name: meta.isSelfChat ? 'My Notes (Self)' : meta.senderName,
    isGroup: meta.isGroup,
    lastMessage: (meta.text || desc.caption || `[${desc.mediaType}]`).slice(0, 140),
    lastTimestamp: nowIso,
  });

  if (isViewOnce && runtime.config.antiViewOnceEnabled) {
    runtime.lastViewOnceByChat.set(meta.remoteJid, archived);
  }

  const isSelfMedia = Boolean(meta.isSelfChat && desc.mediaType !== 'text');
  const shouldDownloadMedia =
    desc.mediaType !== 'text' &&
    (!desc.fileLength || desc.fileLength <= 20 * 1024 * 1024) &&
    (isSelfMedia ||
      (isViewOnce && runtime.config.antiViewOnceEnabled) ||
      (!meta.fromMe && runtime.config.autoSaveMedia) ||
      (!meta.fromMe && runtime.config.antiDeleteEnabled && (!desc.fileLength || desc.fileLength <= 10 * 1024 * 1024)));

  if (!shouldDownloadMedia) {
    return archived;
  }

  // Download and persist media in the background so incoming text/commands reply immediately
  archived.downloadPromise = (async () => {
    try {
      let buffer = await downloadBaileysBuffer(sock, msg);
      if ((!buffer || buffer.length === 0) && isViewOnce) {
        await new Promise((r) => setTimeout(r, 450));
        buffer = await downloadBaileysBuffer(sock, msg);
      }
      if (!buffer || buffer.length === 0) return;

      const saved = saveMediaFile(runtime.uid, buffer, desc.mediaType, desc.mimeType);
      archived.mediaId = saved.mediaId;
      archived.fileSize = saved.fileSize;

      if (isViewOnce && runtime.config.antiViewOnceEnabled) {
        const vaultItem: VaultItem = {
          id: makeId('vv'),
          kind: 'view_once',
          contactName: meta.senderName,
          phone: meta.phone,
          mediaType: desc.mediaType,
          ...(meta.text ? { textContent: meta.text } : {}),
          ...(desc.caption ? { caption: desc.caption } : {}),
          mediaId: saved.mediaId,
          mimeType: desc.mimeType,
          fileSize: saved.fileSize,
          timestamp: nowIso,
        };
        runtime.pendingVaultItems = [...runtime.pendingVaultItems, vaultItem].slice(-50);
        runtime.vaultStats.viewOnce += 1;

        const ownJid = getOwnWhatsAppJid(sock);
        if (runtime.config.forwardRecoveredToSelf && ownJid) {
          const cap = `👁️ *View-Once Captured*\n*From:* ${meta.senderName}${meta.phone ? ` (+${meta.phone})` : ''}${desc.caption ? `\n*Caption:* ${desc.caption}` : ''}`;
          sendMediaOrTextToJid(
            runtime,
            sock,
            ownJid,
            buildMediaPayload(buffer, desc.mediaType, desc.mimeType, cap)
          ).catch(() => {});
        }
      } else if (!meta.fromMe && runtime.config.autoSaveMedia) {
        const vaultItem: VaultItem = {
          id: makeId('med'),
          kind: 'media',
          contactName: meta.senderName,
          phone: meta.phone,
          mediaType: desc.mediaType,
          ...(desc.caption ? { caption: desc.caption } : {}),
          mediaId: saved.mediaId,
          mimeType: desc.mimeType,
          fileSize: saved.fileSize,
          timestamp: nowIso,
        };
        runtime.pendingVaultItems = [...runtime.pendingVaultItems, vaultItem].slice(-50);
        runtime.vaultStats.media += 1;
      }
    } catch {
      // Non-fatal background media capture failure
    } finally {
      archived.downloadPromise = undefined;
    }
  })();

  return archived;
}

async function startWhatsAppSocket(
  runtime: UserBotRuntime,
  options?: { pairPhone?: string; resetAuth?: boolean; expectQr?: boolean }
): Promise<string | null> {
  if (runtime.reconnectTimer) {
    clearTimeout(runtime.reconnectTimer);
    runtime.reconnectTimer = null;
  }

  if (runtime.sock) {
    runtime.manualDisconnect = true;
    try {
      runtime.sock.end(undefined);
    } catch {
      // ignore close errors
    }
    runtime.sock = null;
  }

  const sessionDir = getSafeSessionDir(runtime.uid);
  if (options?.resetAuth && fs.existsSync(sessionDir)) {
    clearAuthStateFiles(sessionDir);
  }
  if (!fs.existsSync(sessionDir)) {
    fs.mkdirSync(sessionDir, { recursive: true });
  }

  const isPairingFlow = Boolean(options?.pairPhone || options?.expectQr);
  runtime.manualDisconnect = false;
  runtime.errorMessage = null;
  if (options?.resetAuth) {
    runtime.pairingCode = null;
    runtime.qrDataUrl = null;
  }
  runtime.status = isPairingFlow ? 'pairing' : 'connecting';

  const { state, saveCreds, flushNow } = await useFastSingleFileAuthState(sessionDir);
  const version = await getBaileysVersionSafe();

  const sock = makeWASocket({
    version,
    logger: baileyLogger,
    printQRInTerminal: false,
    browser: Browsers.macOS('Chrome'),
    markOnlineOnConnect: true,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => true,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
    cachedGroupMetadata: async (jid) => getCachedGroupMetadata(runtime, sock, jid),
    getMessage: async (key) => (key.id ? runtime.messageCache.get(key.id) : undefined),
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, baileyLogger),
    },
  });

  runtime.sock = sock;
  sock.ev.on('creds.update', async (update) => {
    if (update && typeof update === 'object') {
      Object.assign(state.creds, update);
    }
    if (state.creds.registered || Boolean((update as { account?: unknown })?.account)) {
      await flushNow().catch(() => {});
    } else {
      await saveCreds();
    }
  });

  sock.ev.on('connection.update', () => {
    flushNow().catch(() => {});
  });

  let resolvePairingReady: (() => void) | null = null;
  let rejectPairingReady: ((err: Error) => void) | null = null;
  let pairingReadySettled = false;
  const pairingReadyPromise = isPairingFlow
    ? new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (!pairingReadySettled) {
            pairingReadySettled = true;
            reject(new Error('WhatsApp handshake timed out while preparing link code.'));
          }
        }, 25000);
        resolvePairingReady = () => {
          if (!pairingReadySettled) {
            pairingReadySettled = true;
            clearTimeout(timer);
            resolve();
          }
        };
        rejectPairingReady = (err: Error) => {
          if (!pairingReadySettled) {
            pairingReadySettled = true;
            clearTimeout(timer);
            reject(err);
          }
        };
      })
    : null;
  // Prevent unhandled rejection if caller doesn't await (e.g. background reconnect)
  pairingReadyPromise?.catch(() => {});

  const scheduleReconnect = (immediateRestart = false) => {
    if (runtime.manualDisconnect || runtime.reconnectTimer) return;
    const delay = immediateRestart
      ? 200
      : Math.min(30000, Math.round(2500 * Math.pow(1.5, Math.min(runtime.reconnectAttempts, 6))));
    runtime.reconnectAttempts = immediateRestart ? 0 : runtime.reconnectAttempts + 1;
    runtime.status = 'connecting';
    runtime.reconnectTimer = setTimeout(() => {
      runtime.reconnectTimer = null;
      if (runtime.manualDisconnect) return;
      startWhatsAppSocket(runtime).catch((err) => {
        runtime.status = 'error';
        runtime.errorMessage = err instanceof Error ? err.message : 'Reconnect failed';
        scheduleReconnect();
      });
    }, delay);
  };

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (runtime.sock !== sock) {
      // Stale socket (replaced or closed on purpose): never touch shared state or reconnect.
      return;
    }
    if (qr && !state.creds.registered) {
      runtime.status = 'pairing';
      QRCode.toDataURL(qr, { width: 280, margin: 2, color: { dark: '#041418', light: '#FFFFFF' } })
        .then((dataUrl) => {
          if (runtime.sock === sock && runtime.status === 'pairing') {
            runtime.qrDataUrl = dataUrl;
          }
        })
        .catch(() => {});
      // Emit of `qr` proves Noise handshake completed and WhatsApp accepted pair-device
      resolvePairingReady?.();
    }
    if (connection === 'close') {
      const errObj = lastDisconnect?.error as { output?: { statusCode?: number }; message?: string } | undefined;
      const code = errObj?.output?.statusCode;
      console.log(`[WA:${runtime.uid}] Connection closed, status code: ${code ?? 'unknown'}`);
      if (!pairingReadySettled) {
        const closeErr = Object.assign(
          new Error(errObj?.message || `Connection closed (${code ?? 'unknown'})`),
          { output: { statusCode: code } }
        );
        rejectPairingReady?.(closeErr);
      }
    }
    if (connection === 'open') {
      resolvePairingReady?.();
      runtime.status = 'connected';
      runtime.pairingCode = null;
      runtime.qrDataUrl = null;
      runtime.errorMessage = null;
      runtime.reconnectAttempts = 0;
      const userJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : '';
      runtime.phoneNumber = userJid ? userJid.split('@')[0] : runtime.phoneNumber;
      runtime.accountName = sock.user?.name || 'WhatsApp Linked';
      console.log(`[WA:${runtime.uid}] Connected as +${runtime.phoneNumber}`);
      recordAuditEvent(runtime, 'connection', 'whatsapp', `Linked device connected (+${runtime.phoneNumber || 'unknown'})`);
      resumePersistedDmReplies(runtime, sock);
      void processPremiumNotificationsForRuntime(runtime);
      if (isRuntimeAdminExempt(runtime)) {
        void flushPendingAdminPaymentAlerts();
      }
    } else if (connection === 'close') {
      if (runtime.manualDisconnect) {
        runtime.status = 'disconnected';
        recordAuditEvent(runtime, 'connection', 'whatsapp', 'WhatsApp disconnected manually');
        return;
      }
      const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
        ?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;
      const restartRequired = statusCode === DisconnectReason.restartRequired;
      if (loggedOut) {
        console.log(`[WA:${runtime.uid}] Logged out from phone.`);
        recordAuditEvent(runtime, 'connection', 'whatsapp', 'WhatsApp session logged out from phone');
        runtime.status = 'disconnected';
        runtime.pairingCode = null;
        runtime.qrDataUrl = null;
        runtime.phoneNumber = null;
        runtime.accountName = null;
        runtime.reconnectAttempts = 0;
        if (fs.existsSync(sessionDir)) {
          clearAuthStateFiles(sessionDir);
        }
      } else if (restartRequired || state.creds.registered) {
        recordAuditEvent(
          runtime,
          'connection',
          'whatsapp',
          restartRequired
            ? 'WhatsApp requested stream restart to finish linking'
            : `Connection dropped (status ${statusCode ?? 'unknown'}), reconnecting`
        );
        flushNow()
          .catch(() => {})
          .finally(() => {
            if (runtime.sock === sock && !runtime.manualDisconnect) {
              scheduleReconnect(restartRequired);
            }
          });
      } else {
        // Pairing socket closed before the phone completed confirmation
        runtime.status = 'error';
        runtime.pairingCode = null;
        runtime.qrDataUrl = null;
        runtime.errorMessage =
          'WhatsApp pairing session expired before confirmation. Generate a fresh pairing code and enter it right away.';
        if (fs.existsSync(sessionDir)) {
          clearAuthStateFiles(sessionDir);
        }
      }
    }
  });

  // Capture WhatsApp contacts from Baileys events for quick selection
  sock.ev.on('contacts.upsert', (contactsList) => {
    for (const c of contactsList) {
      saveKnownContact(runtime, {
        jid: c.id,
        name: c.name || c.notify || c.verifiedName,
      });
    }
    saveRuntimeCache(runtime);
  });

  sock.ev.on('contacts.update', (updates) => {
    for (const c of updates) {
      if (c.id) {
        saveKnownContact(runtime, {
          jid: c.id,
          name: c.name || c.notify || c.verifiedName,
        });
      }
    }
  });

  sock.ev.on('chats.upsert', (chatsList) => {
    for (const ch of chatsList) {
      if (!ch.id || ch.id.endsWith('@newsletter') || ch.id === 'status@broadcast') continue;
      const isGroup = ch.id.endsWith('@g.us');
      if (!isGroup) {
        saveKnownContact(runtime, { jid: ch.id, name: ch.name || undefined });
      }
      const existing = runtime.knownChats.get(ch.id);
      runtime.knownChats.set(ch.id, {
        id: ch.id,
        name: ch.name || existing?.name,
        isGroup,
        lastMessage: existing?.lastMessage,
        lastTimestamp: ch.conversationTimestamp
          ? new Date(Number(ch.conversationTimestamp) * 1000).toISOString()
          : existing?.lastTimestamp,
        unreadCount: typeof ch.unreadCount === 'number' ? ch.unreadCount : existing?.unreadCount,
      });
    }
  });

  sock.ev.on('chats.update', (updates) => {
    for (const ch of updates) {
      if (!ch.id || ch.id.endsWith('@newsletter') || ch.id === 'status@broadcast') continue;
      const existing = runtime.knownChats.get(ch.id);
      runtime.knownChats.set(ch.id, {
        id: ch.id,
        name: ch.name || existing?.name,
        isGroup: ch.id.endsWith('@g.us'),
        lastMessage: existing?.lastMessage,
        lastTimestamp: ch.conversationTimestamp
          ? new Date(Number(ch.conversationTimestamp) * 1000).toISOString()
          : existing?.lastTimestamp,
        unreadCount: typeof ch.unreadCount === 'number' ? ch.unreadCount : existing?.unreadCount,
      });
    }
  });

  sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
    for (const c of contacts ?? []) {
      if (c.id) {
        saveKnownContact(runtime, { jid: c.id, name: c.name || c.notify || c.verifiedName });
      }
    }
    for (const ch of chats ?? []) {
      if (!ch.id || ch.id.endsWith('@newsletter') || ch.id === 'status@broadcast') continue;
      const isGroup = ch.id.endsWith('@g.us');
      if (!isGroup) {
        saveKnownContact(runtime, { jid: ch.id, name: ch.name || undefined });
      }
      const existing = runtime.knownChats.get(ch.id);
      runtime.knownChats.set(ch.id, {
        id: ch.id,
        name: ch.name || existing?.name,
        isGroup,
        lastMessage: existing?.lastMessage,
        lastTimestamp: ch.conversationTimestamp
          ? new Date(Number(ch.conversationTimestamp) * 1000).toISOString()
          : existing?.lastTimestamp,
        unreadCount: typeof ch.unreadCount === 'number' ? ch.unreadCount : existing?.unreadCount,
      });
    }
    const recentMsgs = (messages ?? []).slice(-350);
    for (const histMsg of recentMsgs) {
      const rJid = histMsg.key?.remoteJid;
      const mId = histMsg.key?.id;
      if (!rJid || !mId || !histMsg.message) continue;
      if (rJid === 'status@broadcast' || rJid.endsWith('@newsletter')) continue;
      const hText = extractWhatsAppText(histMsg).trim();
      const hDesc = detectMediaDescriptor(histMsg.message);
      const tsSec = Number(histMsg.messageTimestamp);
      const iso = Number.isFinite(tsSec) && tsSec > 0 ? new Date(tsSec * 1000).toISOString() : new Date().toISOString();
      const isGroup = rJid.endsWith('@g.us');
      const rawPhone = !isGroup ? rJid.split('@')[0] : undefined;
      const senderLabel = histMsg.key.fromMe
        ? 'You'
        : histMsg.pushName?.trim() || runtime.knownChats.get(rJid)?.name || (rawPhone ? `+${rawPhone}` : rJid);

      if (!runtime.messageArchive.has(mId)) {
        runtime.messageArchive.set(mId, {
          id: mId,
          remoteJid: rJid,
          senderName: senderLabel,
          phone: rawPhone,
          fromMe: Boolean(histMsg.key.fromMe),
          isGroup,
          mediaType: hDesc.mediaType,
          textContent: hText || undefined,
          caption: hDesc.caption,
          mimeType: hDesc.mediaType !== 'text' ? hDesc.mimeType : undefined,
          isViewOnce: isMessageViewOnce(histMsg.message),
          rawMsg: histMsg,
          timestamp: iso,
        });
        if (runtime.messageArchive.size > 1500) {
          const oldest = runtime.messageArchive.keys().next().value;
          if (oldest) runtime.messageArchive.delete(oldest);
        }
      }
      const chatEntry = runtime.knownChats.get(rJid);
      if (!chatEntry?.lastTimestamp || iso >= chatEntry.lastTimestamp) {
        runtime.knownChats.set(rJid, {
          id: rJid,
          name: chatEntry?.name || (!histMsg.key.fromMe && !isGroup ? senderLabel : undefined),
          isGroup,
          lastMessage: (hText || hDesc.caption || `[${hDesc.mediaType}]`).slice(0, 140),
          lastTimestamp: iso,
          unreadCount: chatEntry?.unreadCount,
        });
      }
    }
    saveRuntimeCache(runtime);
  });

  sock.ev.on('groups.update', (updates) => {
    for (const u of updates) {
      if (u.id) runtime.groupMetadataCache.delete(u.id);
    }
  });

  sock.ev.on('call', async (calls) => {
    if (!runtime.advancedConfig.capabilityToggles?.antiCall) return;
    for (const c of calls) {
      if (c.status !== 'offer' || !c.id || !c.from) continue;
      try {
        await sock.rejectCall(c.id, c.from);
        const callerPhone = c.from.split('@')[0] || 'Unknown';
        const isVideo = Boolean((c as { isVideo?: boolean }).isVideo);
        const callType = isVideo ? 'Video' : 'Voice';
        const noticeText = `📵 *Auto-Declined Call:* ${runtime.config.botName} is set to ignore incoming calls right now. Please leave a text message!`;
        const sent = await sock
          .sendMessage(c.from, { text: noticeText })
          .catch(() => null);
        if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);

        const nowIso = new Date().toISOString();
        recordAuditEvent(
          runtime,
          'security',
          'anti-call',
          `Auto-declined incoming ${callType} call from +${callerPhone} (Anti-Call shield active)`
        );

        // Record in live message logs so owner can review in Dashboard
        const blockedEvent: PendingWhatsAppEvent = {
          threadId: c.from,
          contactName: `+${callerPhone}`,
          phone: callerPhone,
          skipThread: true,
          incomingMessage: {
            id: makeId('msg'),
            role: 'contact',
            text: `[Incoming ${callType} Call]`,
            timestamp: nowIso,
          },
          logEntry: {
            id: makeId('log'),
            timestamp: nowIso,
            source: 'whatsapp-linked',
            contact: `+${callerPhone}`,
            phone: callerPhone,
            incomingMessage: `[Incoming ${callType} Call]`,
            reply: '📵 Auto-declined call notice sent',
            status: 'blocked',
            reason: 'Incoming call blocked by Anti-Call Shield',
            engine: 'policy',
            latencyMs: 0,
          },
        };
        runtime.pendingEvents = [...runtime.pendingEvents, blockedEvent].slice(-50);
        saveRuntimeCache(runtime);
      } catch (err) {
        recordRuntimeError(runtime, 'anti-call', err instanceof Error ? err.message : String(err));
      }
    }
  });

  sock.ev.on('group-participants.update', async (ev) => {
    if (!ev.id) return;
    runtime.groupMetadataCache.delete(ev.id);
    const groupCfg = runtime.groupConfigs.get(ev.id);
    if (!groupCfg) return;

    const action = ev.action;
    const shouldWelcome =
      action === 'add' &&
      runtime.advancedConfig.capabilityToggles?.groupWelcome !== false &&
      groupCfg.welcomeEnabled;
    const shouldGoodbye =
      action === 'remove' &&
      runtime.advancedConfig.capabilityToggles?.groupGoodbye !== false &&
      groupCfg.goodbyeEnabled;

    if (!shouldWelcome && !shouldGoodbye) return;
    try {
      const meta = await getCachedGroupMetadata(runtime, sock, ev.id);
      const subject = meta?.subject || groupCfg.subject || 'the group';
      const participants = (ev.participants ?? []).map((p) => String(p)).filter(Boolean);
      for (const participantJid of participants.slice(0, 5)) {
        const tagText = `@${participantJid.split('@')[0]}`;
        const template = shouldWelcome
          ? groupCfg.welcomeMessage || 'Welcome {{user}} to {{group}}!'
          : groupCfg.goodbyeMessage || 'Goodbye {{user}}, all the best from {{group}}.';
        const finalText = template
          .replace(/\{\{user\}\}/gi, tagText)
          .replace(/\{\{group\}\}/gi, subject);
        const sent = await sock
          .sendMessage(ev.id, { text: finalText, mentions: [participantJid] })
          .catch(() => null);
        if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
      }
    } catch {
      // Non-fatal group participant greeting failure
    }
  });

  // Listen for Anti-Delete updates (messages.update)
  sock.ev.on('messages.update', async (updates) => {
    for (const upd of updates) {
      const stubType = upd.update?.messageStubType;
      const isRevoke =
        stubType === WAMessageStubType.REVOKE ||
        stubType === WAMessageStubType.ADMIN_REVOKE ||
        upd.update?.message === null;
      if (isRevoke && upd.key?.id) {
        await handleRevokeRecovery(runtime, sock, upd.key.id);
      }
    }
  });

  const handleChatMessage = async (msg: WAMessage) => {
    const remoteJid = msg.key.remoteJid;
    const msgId = msg.key.id;
    if (!remoteJid || !msgId) return;

    // Duplicate message ID guard (prevents double-replying on Baileys retries/reconnects)
    const dupWindowMs = Math.max(5, runtime.config.duplicateWindowSec ?? 20) * 1000;
    const prevSeenAt = runtime.processedMessageIds.get(msgId);
    if (prevSeenAt && Date.now() - prevSeenAt < dupWindowMs) {
      return;
    }
    runtime.processedMessageIds.set(msgId, Date.now());
    if (runtime.processedMessageIds.size > 600) {
      const oldestKey = runtime.processedMessageIds.keys().next().value;
      if (oldestKey) runtime.processedMessageIds.delete(oldestKey);
    }

    if (msg.message) {
      runtime.messageCache.set(msgId, msg.message);
      if (runtime.messageCache.size > 400) {
        const oldest = runtime.messageCache.keys().next().value;
        if (oldest) runtime.messageCache.delete(oldest);
      }
    }

    // Check for protocolMessage REVOKE (Delete for Everyone)
    const unwrapped = unwrapMessageContent(msg.message);
    const protoMsg = unwrapped?.protocolMessage;
    if (
      protoMsg?.type === proto.Message.ProtocolMessage.Type.REVOKE &&
      protoMsg.key?.id
    ) {
      await handleRevokeRecovery(runtime, sock, protoMsg.key.id);
      return;
    }

    const normalizedRemote = jidNormalizedUser(remoteJid);
    const remoteAlt = (msg.key as { remoteJidAlt?: string }).remoteJidAlt;
    const normalizedAlt = remoteAlt ? jidNormalizedUser(remoteAlt) : '';
    const ownJid = getOwnWhatsAppJid(sock);
    const ownLid = (sock.user as { lid?: string } | undefined)?.lid
      ? jidNormalizedUser((sock.user as { lid?: string }).lid!)
      : (sock.authState?.creds?.me as { lid?: string } | undefined)?.lid
        ? jidNormalizedUser((sock.authState?.creds?.me as { lid?: string }).lid!)
        : '';

    const isSelfChat = Boolean(
      (ownJid && (normalizedRemote === ownJid || normalizedAlt === ownJid)) ||
        (ownLid && (normalizedRemote === ownLid || normalizedAlt === ownLid))
    );

    const isGroup = remoteJid.endsWith('@g.us');
    const pnJid = remoteJid.endsWith('@s.whatsapp.net')
      ? remoteJid
      : remoteAlt?.endsWith('@s.whatsapp.net')
        ? remoteAlt
        : '';
    const rawPhone = pnJid ? pnJid.split('@')[0] : remoteJid.split('@')[0] ?? '';
    const contactName = isSelfChat
      ? 'My Notes (Self)'
      : msg.pushName?.trim() || (rawPhone ? `+${rawPhone}` : remoteJid);
    const senderNorm = msg.key.participant ? jidNormalizedUser(msg.key.participant) : '';
    const senderAlt = (msg.key as { participantAlt?: string }).participantAlt || '';
    const senderAltNorm = senderAlt ? jidNormalizedUser(senderAlt) : '';
    const senderPhoneForAdmin = isGroup
      ? senderAltNorm || senderNorm
      : pnJid || rawPhone || remoteJid;
    const isAdminOwnedRuntime =
      runtime.isAdminAccount || isAdminWhatsAppPhone(runtime.phoneNumber || ownJid);
    const isSenderAdminPhone = isAdminOwnedRuntime && isAdminWhatsAppPhone(senderPhoneForAdmin);
    const isOwnerSender = Boolean(
      msg.key.fromMe ||
        isSelfChat ||
        isSenderAdminPhone ||
        (ownJid && (normalizedRemote === ownJid || normalizedAlt === ownJid || senderNorm === ownJid || senderAltNorm === ownJid)) ||
        (ownLid && (normalizedRemote === ownLid || normalizedAlt === ownLid || senderNorm === ownLid || senderAltNorm === ownLid))
    );

    if (
      !isOwnerSender &&
      runtime.advancedConfig.privacySettings?.neverReplyToBots &&
      (runtime.sentBotMessageIds.has(msgId) ||
        (/^(BAE5|3EB0)[A-F0-9]{6,}$/i.test(msgId) && msg.key.fromMe))
    ) {
      return;
    }

    if (!msg.key.fromMe && !isSelfChat) {
      runtime.stats.totalMessagesReceived += 1;
      bumpDailyMetric(runtime, 'received');
    }

    // Save discovered DM contact for contact picker import
    if (!isGroup && !isSelfChat && (pnJid || rawPhone)) {
      saveKnownContact(runtime, {
        jid: pnJid || remoteJid,
        name: msg.pushName?.trim() || undefined,
        phone: rawPhone,
      });
    }

    const text = extractWhatsAppText(msg).trim();

    // Archive metadata synchronously; media downloads run in the background without delaying replies
    archiveAndInspectMedia(runtime, sock, msg, {
      remoteJid,
      senderName: contactName,
      phone: isGroup ? undefined : rawPhone,
      fromMe: Boolean(msg.key.fromMe),
      isGroup,
      isSelfChat,
      text,
    });

    const prefix = runtime.config.menuPrefix || '!';
    const reactionPrefix = runtime.config.reactionPrefix || '.';
    const commandPrefixes = Array.from(new Set([prefix, reactionPrefix, '!', '.', '/', '#']));
    const isCommand = commandPrefixes.some((p) => text.startsWith(p));

    const groupCfg = isGroup ? runtime.groupConfigs.get(remoteJid) : undefined;

    // Group Anti-Spam enforcement for non-admin/non-owner messages
    if (
      isGroup &&
      !isOwnerSender &&
      groupCfg?.antiSpamEnabled &&
      runtime.advancedConfig.capabilityToggles?.antiSpam !== false
    ) {
      const senderJid = msg.key.participant || '';
      const spamKey = `${remoteJid}:${senderJid || contactName}`;
      const nowMs = Date.now();
      const recentTs = (runtime.antiSpamWindow.get(spamKey) ?? []).filter((t) => nowMs - t < 10000);
      recentTs.push(nowMs);
      runtime.antiSpamWindow.set(spamKey, recentTs);
      if (recentTs.length >= 6) {
        const meta = await getCachedGroupMetadata(runtime, sock, remoteJid);
        const isAdmin = meta?.participants?.some(
          (p) =>
            (p.admin === 'admin' || p.admin === 'superadmin') &&
            participantMatchesAnyJid(p as { id?: string; lid?: string; phoneNumber?: string }, [
              senderJid,
              senderAlt,
            ])
        );
        if (!isAdmin) {
          if (recentTs.length === 6) {
            const warnSent = await sock
              .sendMessage(remoteJid, {
                text: `⏳ @${(senderJid || 'member').split('@')[0]} please slow down — anti-spam cooldown active.`,
                ...(senderJid ? { mentions: [senderJid] } : {}),
              })
              .catch(() => null);
            if (warnSent?.key?.id) runtime.sentBotMessageIds.add(warnSent.key.id);
          }
          return;
        }
      }
    }

    // Group Anti-Link enforcement for non-admin/non-owner messages
    const antiLinkOn =
      isGroup &&
      (runtime.antiLinkGroups.has(remoteJid) || Boolean(groupCfg?.antiLinkEnabled)) &&
      runtime.advancedConfig.capabilityToggles?.antiLink !== false;
    if (
      isGroup &&
      !isOwnerSender &&
      antiLinkOn &&
      /(https?:\/\/)?(chat\.whatsapp\.com|wa\.me\/invite)\/[A-Za-z0-9]+/i.test(text)
    ) {
      try {
        const meta = await getCachedGroupMetadata(runtime, sock, remoteJid);
        const senderJid = msg.key.participant || '';
        const isAdmin = meta?.participants?.some(
          (p) =>
            (p.admin === 'admin' || p.admin === 'superadmin') &&
            participantMatchesAnyJid(p as { id?: string; lid?: string; phoneNumber?: string }, [
              senderJid,
              senderAlt,
            ])
        );
        if (!isAdmin) {
          await sock.sendMessage(remoteJid, { delete: msg.key }).catch(() => {});
          const warnSent = await sock
            .sendMessage(remoteJid, {
              text: `🛡️ @${(senderJid || 'member').split('@')[0]} WhatsApp group invite links are blocked here.`,
              ...(senderJid ? { mentions: [senderJid] } : {}),
            })
            .catch(() => null);
          if (warnSent?.key?.id) runtime.sentBotMessageIds.add(warnSent.key.id);
          return;
        }
      } catch {
        // Non-fatal anti-link error
      }
    }

    // Auto-clear AFK when owner sends a normal message
    if (isOwnerSender && runtime.afkReason && !isCommand && text) {
      runtime.afkReason = null;
      runtime.afkSince = null;
      runtime.afkRepliedChats.clear();
      saveRuntimeCache(runtime);
    }

    // Send AFK auto-notice once per chat while away (in public mode)
    if (
      !isOwnerSender &&
      runtime.afkReason &&
      text &&
      (runtime.config.botMode || 'public') === 'public' &&
      !runtime.afkRepliedChats.has(remoteJid)
    ) {
      const ctxInfo = extractContextInfo(msg.message);
      const mentionedOwner =
        isGroup &&
        ((ownJid && ctxInfo?.mentionedJid?.some((j) => jidNormalizedUser(j) === ownJid)) ||
          (ownJid && ctxInfo?.participant && jidNormalizedUser(ctxInfo.participant) === ownJid));
      if (!isGroup || mentionedOwner) {
        runtime.afkRepliedChats.add(remoteJid);
        const awayMins = runtime.afkSince
          ? Math.max(1, Math.round((Date.now() - runtime.afkSince) / 60000))
          : null;
        const afkNotice = `⏳ *Currently Away (AFK)*${awayMins ? ` (${awayMins}m ago)` : ''}\n${runtime.afkReason}`;
        sendMediaOrTextToJid(runtime, sock, remoteJid, { text: afkNotice }, msg).catch(() => {});
      }
    }

    // Allow owner to run commands anywhere; in self-chat, respond to every user message.
    // Any manual reply from the owner (text, voice note, photo, sticker, etc.) immediately records lastOwnerReplyAt
    // and cancels pending unanswered DM timers across every JID alias for this chat.
    if (msg.key.fromMe && !isSelfChat && !runtime.sentBotMessageIds.has(msgId)) {
      const ownerAliases = [
        remoteJid,
        normalizedRemote,
        pnJid,
        remoteAlt,
        normalizedAlt,
        rawPhone ? `${rawPhone}@s.whatsapp.net` : undefined,
      ];
      if (!(runtime.config.menuEnabled && isCommand)) {
        recordOwnerReplyAndCancelPending(runtime, ownerAliases, {
          replyText: text || '[Owner replied]',
          saveMemory: !isGroup,
          threadKey: canonicalThreadKey(remoteJid),
        });
        return;
      }
      recordOwnerReplyAndCancelPending(runtime, ownerAliases);
    }

    let effectiveText = text;
    let incomingWasVoiceNote = false;
    if (!effectiveText && isSelfChat && msg.message) {
      const selfDesc = detectMediaDescriptor(msg.message);
      if (selfDesc.mediaType === 'audio') {
        void sock.readMessages([msg.key]).catch(() => {});
        void sock.sendPresenceUpdate('composing', remoteJid).catch(() => {});
        const audioRead = await inspectAndReadChatMediaAction(runtime, sock, {
          prompt: 'Transcribe ONLY the spoken words in this voice note cleanly and verbatim (no extra commentary).',
          ctx: {
            sock,
            remoteJid,
            rawMsg: msg,
            threadKey: canonicalThreadKey(`self_${remoteJid}`),
            isOwnerSender: true,
            isSelfChat: true,
          },
        });
        if (audioRead.ok && audioRead.summary) {
          effectiveText = audioRead.summary.replace(/^\[From [^\]]+\]\s*/i, '').trim();
        }
      }
    } else if (
      !effectiveText &&
      !isSelfChat &&
      !isGroup &&
      !msg.key.fromMe &&
      msg.message &&
      runtime.config.voiceAutoTranscribe !== false &&
      runtime.config.automationEnabled &&
      runtime.config.autoReplyPrivateChats
    ) {
      const dmDesc = detectMediaDescriptor(msg.message);
      if (dmDesc.mediaType === 'audio') {
        const audioRead = await inspectAndReadChatMediaAction(runtime, sock, {
          prompt: 'Transcribe ONLY the spoken words in this voice note cleanly and verbatim in its spoken language.',
          ctx: {
            sock,
            remoteJid,
            rawMsg: msg,
            threadKey: canonicalThreadKey(remoteJid),
            isOwnerSender: false,
            isSelfChat: false,
          },
        });
        if (audioRead.ok && audioRead.summary) {
          const transcript = audioRead.summary.replace(/^\[From [^\]]+\]\s*/i, '').trim();
          if (transcript) {
            incomingWasVoiceNote = true;
            effectiveText = `[Voice note transcript]: "${transcript}"`;
          }
        }
      }
    }

    if (!effectiveText) return;

    let presenceStarted = false;
    const triggerImmediatePresence = () => {
      if (presenceStarted) return;
      presenceStarted = true;
      if (runtime.advancedConfig.privacySettings?.autoReadMessages || isSelfChat) {
        void sock.readMessages([msg.key]).catch(() => {});
      }
      if (runtime.advancedConfig.privacySettings?.stealthTyping !== false) {
        void sock.sendPresenceUpdate('composing', remoteJid).catch(() => {});
      }
    };

    const effectiveIsCommand = commandPrefixes.some((p) => effectiveText.startsWith(p));
    if (effectiveIsCommand && runtime.config.menuEnabled && ((runtime.config.botMode || 'public') === 'public' || isOwnerSender)) {
      triggerImmediatePresence();
    }

    const threadKey = canonicalThreadKey(isSelfChat ? `self_${remoteJid}` : remoteJid);
    const shouldRunCommandImmediately = Boolean(
      effectiveIsCommand &&
        runtime.config.menuEnabled &&
        ((runtime.config.botMode || 'public') === 'public' || isOwnerSender)
    );
    const unansweredDelayMin = clampUnansweredReplyDelayMin(
      runtime.config.unansweredReplyDelayMin
    );
    const shouldDelayContactReply =
      canUseAutoReply(runtime.premium, isRuntimeAdminExempt(runtime)).allowed &&
      shouldDelayDirectMessage({
        isGroup,
        isOwnerSender,
        isSelfChat,
        fromMe: Boolean(msg.key.fromMe),
        shouldRunCommandImmediately,
        delayMinutes: unansweredDelayMin,
      });

    const executeAndDeliverReply = async (options?: {
      alreadySavedIncoming?: boolean;
      afterDelayLabel?: string;
      receivedAtMs?: number;
    }) => {
      if (
        options?.receivedAtMs &&
        ownerRepliedSinceMessage(runtime, options.receivedAtMs, threadKey, [
          remoteJid,
          normalizedRemote,
          pnJid,
          remoteAlt,
          normalizedAlt,
          rawPhone ? `${rawPhone}@s.whatsapp.net` : undefined,
        ])
      ) {
        console.log(
          `[WA:${runtime.uid}] Cancelled delayed DM reply to "${contactName}" — owner already replied.`
        );
        return;
      }

      const result = await generateAutoReplyForRuntime(runtime, {
        contactName,
        phone: isGroup ? undefined : rawPhone,
        message: effectiveText,
        isGroup,
        source: 'whatsapp-linked',
        ctx: {
          sock,
          remoteJid,
          fallbackJid: pnJid && pnJid !== remoteJid ? pnJid : undefined,
          rawMsg: msg,
          threadKey,
          isOwnerSender,
          isSelfChat,
          onWillReply: triggerImmediatePresence,
        },
      });

      if (
        options?.receivedAtMs &&
        ownerRepliedSinceMessage(runtime, options.receivedAtMs, threadKey, [
          remoteJid,
          normalizedRemote,
          pnJid,
          remoteAlt,
          normalizedAlt,
          rawPhone ? `${rawPhone}@s.whatsapp.net` : undefined,
        ])
      ) {
        console.log(
          `[WA:${runtime.uid}] Aborted delayed DM send to "${contactName}" — owner replied during generation.`
        );
        return;
      }

      if (result.reply) {
        result.reply = formatTextForWhatsApp(result.reply);
      }
      if (options?.afterDelayLabel && result.reason && !result.reason.includes('unanswered')) {
        result.reason = `${result.reason} (${options.afterDelayLabel})`;
      }

      console.log(
        `[WA:${runtime.uid}] Auto-reply result for "${contactName}": status=${result.status}, engine=${result.engine}, latency=${result.latencyMs}ms, reason="${result.reason}"`
      );

      const nowIso = new Date().toISOString();
      const incomingEntry: ChatMessage = {
        id: makeId('msg'),
        role: 'contact',
        text: effectiveText,
        timestamp: nowIso,
      };

      let replyEntry: ChatMessage | undefined;
      if (result.reply && !result.skipped && result.status === 'replied') {
        if (result.alreadySentOnWhatsApp) {
          if (presenceStarted) {
            void sock.sendPresenceUpdate('paused', remoteJid).catch(() => {});
          }
          runtime.stats.totalMessagesAnswered += 1;
          replyEntry = {
            id: makeId('msg'),
            role: 'bot',
            text: result.reply,
            timestamp: new Date().toISOString(),
            engine: result.engine,
            latencyMs: result.latencyMs,
            status: 'delivered',
          };
        } else {
          try {
            if (!presenceStarted) {
              triggerImmediatePresence();
            }

            let sent;
            try {
              sent = await sock.sendMessage(
                remoteJid,
                { text: result.reply },
                { quoted: msg }
              );
            } catch {
              try {
                sent = await sock.sendMessage(remoteJid, { text: result.reply });
              } catch (primaryErr) {
                if (pnJid && pnJid !== remoteJid) {
                  try {
                    sent = await sock.sendMessage(pnJid, { text: result.reply });
                  } catch {
                    sent = await sock.sendMessage(pnJid, { text: result.reply }, { quoted: msg });
                  }
                } else {
                  throw primaryErr;
                }
              }
            }

            void sock.sendPresenceUpdate('paused', remoteJid).catch(() => {});
            runtime.stats.totalMessagesAnswered += 1;
            bumpDailyMetric(runtime, 'answered', result.latencyMs);

            if (sent?.key?.id) {
              runtime.sentBotMessageIds.add(sent.key.id);
              if (runtime.sentBotMessageIds.size > 300) {
                const first = runtime.sentBotMessageIds.values().next().value;
                if (first) runtime.sentBotMessageIds.delete(first);
              }
              recordOutgoingMessageInArchive(runtime, remoteJid, contactName, sent, result.reply, 'text');
            }

            if (shouldSendAutoVoiceReply(runtime, incomingWasVoiceNote, result.reply)) {
              try {
                const vn = await synthesizeVoiceNote(result.reply, runtime.config.ttsLanguage || 'en', {
                  voice: runtime.config.ttsVoice,
                  audioAi: process.env.GEMINI_API_KEY?.trim() ? audioAi : null,
                });
                const voiceSent = await sock.sendMessage(
                  remoteJid,
                  {
                    audio: vn.buffer,
                    mimetype: vn.mimetype,
                    ptt: vn.ptt,
                    seconds: vn.seconds,
                    ...(vn.waveform ? { waveform: vn.waveform } : {}),
                  },
                  { quoted: msg }
                );
                if (voiceSent?.key?.id) runtime.sentBotMessageIds.add(voiceSent.key.id);
              } catch {
                // Non-fatal optional voice reply failure
              }
            }
            console.log(`[WA:${runtime.uid}] Delivered reply to ${remoteJid} in ${Date.now() - new Date(nowIso).getTime()}ms (gen ${result.latencyMs}ms)`);
            replyEntry = {
              id: makeId('msg'),
              role: 'bot',
              text: result.reply,
              timestamp: new Date().toISOString(),
              engine: result.engine,
              latencyMs: result.latencyMs,
              status: 'delivered',
            };
          } catch (sendErr) {
            void sock.sendPresenceUpdate('paused', remoteJid).catch(() => {});
            console.error(`[WA:${runtime.uid}] Failed to send WhatsApp reply to ${remoteJid}:`, sendErr);
            result.status = 'error';
            result.reason =
              sendErr instanceof Error ? sendErr.message : 'Failed to send WhatsApp reply';
            runtime.errorMessage = result.reason;
            recordRuntimeError(runtime, 'wa-send', result.reason);
          }
        }
      } else if (presenceStarted) {
        void sock.sendPresenceUpdate('paused', remoteJid).catch(() => {});
      }

      const prevMem = runtime.memory[threadKey] ?? [];
      const shouldSaveReplyToMemory = Boolean(
        replyEntry && !result.error && !result.reason?.startsWith('Failover notice')
      );
      if (options?.alreadySavedIncoming) {
        if (shouldSaveReplyToMemory && replyEntry) {
          runtime.memory[threadKey] = [...prevMem, replyEntry].slice(-40);
        }
      } else {
        runtime.memory[threadKey] = [
          ...prevMem,
          incomingEntry,
          ...(shouldSaveReplyToMemory && replyEntry ? [replyEntry] : []),
        ].slice(-40);
      }

      const logSettings = runtime.advancedConfig.loggingSettings;
      const shouldSkipLog = result.status === 'skipped' && logSettings?.saveSkippedLogs === false;
      const maskPhone = (p?: string) =>
        p && logSettings?.maskSensitivePhones && p.length > 5
          ? `${p.slice(0, 3)}****${p.slice(-2)}`
          : p;

      if (!shouldSkipLog && (logSettings?.saveIncomingLogs !== false || result.status !== 'replied')) {
        const logEntry: ActivityLogEntry = {
          id: makeId('log'),
          timestamp: nowIso,
          source: 'whatsapp-linked',
          contact: contactName,
          phone: isGroup ? undefined : maskPhone(rawPhone),
          incomingMessage: effectiveText || text || '[Message]',
          reply: replyEntry?.text ?? null,
          status: result.status,
          reason: result.reason,
          engine: result.engine,
          latencyMs: result.latencyMs,
        };

        runtime.pendingEvents = [
          ...runtime.pendingEvents,
          {
            threadId: threadKey,
            contactName,
            phone: isGroup ? undefined : rawPhone,
            incomingMessage: incomingEntry,
            replyMessage: replyEntry,
            logEntry,
          },
        ].slice(-50);
      }
      saveRuntimeCache(runtime);
    };

    if (shouldDelayContactReply) {
      // Save the contact's message immediately so multi-message bursts are preserved in memory
      const incomingEntry: ChatMessage = {
        id: makeId('msg'),
        role: 'contact',
        text: effectiveText,
        timestamp: new Date().toISOString(),
      };
      runtime.memory[threadKey] = [...(runtime.memory[threadKey] ?? []), incomingEntry].slice(-40);
      saveRuntimeCache(runtime);

      // Reset any existing unanswered DM timer to configured minutes from the latest message
      const receivedAtMs = Date.now();
      const delayMs = unansweredDelayMin * 60 * 1000;
      const fireAtMs = receivedAtMs + delayMs;
      const allAliases = Array.from(
        new Set(
          [
            threadKey,
            remoteJid,
            normalizedRemote,
            pnJid,
            remoteAlt,
            normalizedAlt,
            rawPhone ? `${rawPhone}@s.whatsapp.net` : '',
          ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        )
      );
      const persistedMeta: PersistedPendingReply = {
        threadKey,
        remoteJid,
        ...(pnJid ? { pnJid } : {}),
        contactName,
        ...(rawPhone ? { phone: rawPhone } : {}),
        text: effectiveText,
        delayMin: unansweredDelayMin,
        fireAtMs,
        receivedAtMs,
        aliases: allAliases,
      };
      runtime.replyDelayScheduler.schedule(
        threadKey,
        delayMs,
        allAliases,
        () => {
          if (runtime.manualDisconnect || runtime.status !== 'connected' || runtime.sock !== sock) {
            return;
          }
          const pauseUntilMs = runtime.config.pauseUntil
            ? new Date(runtime.config.pauseUntil).getTime()
            : 0;
          if (!runtime.config.automationEnabled || (pauseUntilMs > 0 && pauseUntilMs > Date.now())) {
            return;
          }
          void executeAndDeliverReply({
            alreadySavedIncoming: true,
            afterDelayLabel: `after ${unansweredDelayMin}m unanswered`,
            receivedAtMs,
          });
        },
        receivedAtMs,
        persistedMeta
      );

      console.log(
        `[WA:${runtime.uid}] Queued DM from "${contactName}" (${threadKey}) — will auto-reply in ${unansweredDelayMin}m if unanswered.`
      );
      return;
    }

    console.log(
      `[WA:${runtime.uid}] Message from "${contactName}" (remote: ${remoteJid}, threadKey: ${threadKey}, isSelf: ${isSelfChat}, fromMe: ${msg.key.fromMe}, mode: ${runtime.config.botMode || 'public'}): "${effectiveText.slice(0, 100)}"`
    );
    await executeAndDeliverReply();
  };

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages) {
      const remoteJid = msg.key.remoteJid;
      const msgId = msg.key.id;
      if (!remoteJid || !msgId) continue;
      if (runtime.sentBotMessageIds.has(msgId)) continue;
      if (remoteJid.endsWith('@newsletter')) continue;

      // WhatsApp often syncs manual owner replies sent from a phone/desktop as type === 'append'.
      // Immediately cancel any pending unanswered DM timer for that chat (never auto-reply on append).
      if (type === 'append') {
        if (msg.key.fromMe && remoteJid !== 'status@broadcast') {
          const normRemote = jidNormalizedUser(remoteJid);
          const remoteAlt = (msg.key as { remoteJidAlt?: string }).remoteJidAlt;
          const normAlt = remoteAlt ? jidNormalizedUser(remoteAlt) : '';
          const ownJid = getOwnWhatsAppJid(sock);
          const ownLid = (sock.user as { lid?: string } | undefined)?.lid
            ? jidNormalizedUser((sock.user as { lid?: string }).lid!)
            : '';
          const isSelf = Boolean(
            (ownJid && (normRemote === ownJid || normAlt === ownJid)) ||
              (ownLid && (normRemote === ownLid || normAlt === ownLid))
          );
          if (!isSelf) {
            recordOwnerReplyAndCancelPending(
              runtime,
              [remoteJid, normRemote, remoteAlt, normAlt],
              {
                replyText: extractWhatsAppText(msg).trim() || '[Owner replied]',
                saveMemory: !remoteJid.endsWith('@g.us'),
                threadKey: canonicalThreadKey(remoteJid),
              }
            );
          }
        }
        continue;
      }

      // Auto-View & Auto-React to WhatsApp Status updates (non-blocking)
      if (remoteJid === 'status@broadcast') {
        if (msg.key.fromMe) continue;
        const participantJid = msg.key.participant || '';
        const participantAlt = (msg.key as { participantAlt?: string }).participantAlt || '';
        const ownJid = getOwnWhatsAppJid(sock);
        const senderRaw = (participantAlt || participantJid).split('@')[0] || 'Contact';
        const statusAuthor = msg.pushName?.trim() || (senderRaw ? `+${senderRaw}` : 'Status Contact');

        if (participantAlt || participantJid) {
          saveKnownContact(runtime, {
            jid: participantAlt || participantJid,
            name: msg.pushName?.trim() || undefined,
            phone: senderRaw,
          });
        }

        const statusDesc = detectMediaDescriptor(msg.message);
        const statusCaption = extractWhatsAppText(msg).trim() || statusDesc.caption;
        runtime.recentStatuses = [
          ...runtime.recentStatuses,
          {
            id: msgId,
            authorName: statusAuthor,
            phone: senderRaw || undefined,
            caption: statusCaption || undefined,
            mediaType: statusDesc.mediaType,
            mimeType: statusDesc.mediaType !== 'text' ? statusDesc.mimeType : undefined,
            rawMsg: msg,
            timestamp: new Date().toISOString(),
          },
        ].slice(-25);

        void (async () => {
          if (runtime.config.autoViewStatus) {
            await sock.readMessages([msg.key]).catch(() => {});
          }

          let reactedEmoji: string | null = null;
          if (runtime.config.autoReactStatus && (participantJid || participantAlt)) {
            const configuredEmoji = (runtime.config.statusReactEmoji || '❤️').trim();
            const emoji =
              configuredEmoji.toLowerCase() === 'random'
                ? pickNonRepeating(runtime, 'status-react', ['❤️', '🔥', '👏', '😍', '🙌', '💯'])
                : configuredEmoji;
            const statusJidList = Array.from(
              new Set([participantJid, participantAlt, ownJid].filter(Boolean))
            );
            try {
              const sent = await sock.sendMessage(
                'status@broadcast',
                { react: { text: emoji, key: msg.key } },
                { statusJidList }
              );
              if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
              reactedEmoji = emoji;
            } catch {
              // Non-fatal status reaction failure
            }
          }

          if (runtime.config.autoViewStatus || reactedEmoji) {
            const nowIso = new Date().toISOString();
            const captionPreview = statusCaption || '[Status Update]';
            const statusEvent: PendingWhatsAppEvent = {
              threadId: 'status_updates',
              contactName: statusAuthor,
              phone: senderRaw || undefined,
              skipThread: true,
              incomingMessage: {
                id: makeId('msg'),
                role: 'contact',
                text: captionPreview,
                timestamp: nowIso,
              },
              logEntry: {
                id: makeId('log'),
                timestamp: nowIso,
                source: 'whatsapp-linked',
                contact: statusAuthor,
                phone: senderRaw || undefined,
                incomingMessage: `Status: ${captionPreview}`,
                reply: reactedEmoji ? `Reacted ${reactedEmoji}` : 'Viewed status',
                status: 'replied',
                reason: reactedEmoji
                  ? `Auto-viewed & reacted ${reactedEmoji} to status`
                  : 'Auto-viewed status',
                engine: 'policy',
                latencyMs: 0,
              },
            };
            runtime.pendingEvents = [...runtime.pendingEvents, statusEvent].slice(-50);
          }
        })().catch(() => {});
        continue;
      }

      // Queue per chat JID so different chats process concurrently without Head-of-Line blocking
      const prevQueue = runtime.chatQueues.get(remoteJid) ?? Promise.resolve();
      const nextQueue = prevQueue
        .then(() => handleChatMessage(msg))
        .catch((err) => {
          console.error(`[WA:${runtime.uid}] Error handling message from ${remoteJid}:`, err);
        })
        .finally(() => {
          if (runtime.chatQueues.get(remoteJid) === nextQueue) {
            runtime.chatQueues.delete(remoteJid);
          }
        });
      runtime.chatQueues.set(remoteJid, nextQueue);
    }
  });

  if (options?.pairPhone && !state.creds.registered) {
    const cleanPhone = normalizePhone(options.pairPhone);
    if (cleanPhone.length < 8 || cleanPhone.length > 15) {
      runtime.manualDisconnect = true;
      try {
        sock.end(undefined);
      } catch {
        // ignore
      }
      if (runtime.sock === sock) runtime.sock = null;
      throw new Error('Enter a valid phone number with country code (e.g. 15551234567).');
    }
    runtime.phoneNumber = cleanPhone;
    try {
      await pairingReadyPromise;
      if (runtime.sock !== sock) {
        throw new Error('Pairing request was replaced by a newer attempt.');
      }
      const code = await withTimeout(
        sock.requestPairingCode(cleanPhone),
        15000,
        'Pairing code request'
      );
      const formatted = formatPairingCode(code);
      runtime.pairingCode = formatted;
      runtime.errorMessage = null;
      return formatted;
    } catch (err) {
      const friendlyMsg = formatPairingErrorMessage(err);
      const isRateLimit = friendlyMsg.toLowerCase().includes('rate-limited');
      runtime.pairingCode = null;
      runtime.errorMessage = friendlyMsg;
      // Keep socket alive on rate-limit if QR fallback is already ready so the user can scan immediately
      if (isRateLimit && runtime.sock === sock && runtime.qrDataUrl) {
        runtime.status = 'pairing';
      } else {
        runtime.manualDisconnect = true;
        try {
          sock.end(undefined);
        } catch {
          // ignore
        }
        if (runtime.sock === sock) {
          runtime.sock = null;
        }
        runtime.status = 'error';
      }
      throw new Error(friendlyMsg);
    }
  }

  if (options?.expectQr && !state.creds.registered) {
    try {
      await pairingReadyPromise;
      // Give the async QRCode.toDataURL conversion a brief beat to populate runtime.qrDataUrl
      for (let i = 0; i < 15 && !runtime.qrDataUrl && runtime.sock === sock; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return null;
    } catch (err) {
      const friendlyMsg = formatPairingErrorMessage(err);
      runtime.manualDisconnect = true;
      try {
        sock.end(undefined);
      } catch {
        // ignore
      }
      if (runtime.sock === sock) {
        runtime.sock = null;
      }
      runtime.status = 'error';
      runtime.errorMessage = friendlyMsg;
      throw new Error(friendlyMsg);
    }
  }

  return null;
}

// Per-IP (pre-auth) and per-UID (post-auth) API rate limiter (never keys off the raw Authorization header)
const apiRateBuckets = new Map<string, { count: number; resetAt: number }>();
let totalBlockedRequests = 0;

function consumeRateLimit(key: string, limit: number): boolean {
  const now = Date.now();
  let bucket = apiRateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + 60000 };
    apiRateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (apiRateBuckets.size > 2000) {
    for (const [k, b] of apiRateBuckets.entries()) {
      if (now >= b.resetAt) apiRateBuckets.delete(k);
    }
  }
  if (bucket.count > limit) {
    totalBlockedRequests += 1;
    return false;
  }
  return true;
}

const VALID_TONES = new Set<TonePreset>(['casual', 'professional', 'busy', 'concise', 'custom']);
const VALID_BOT_MODES = new Set(['public', 'private']);
const VALID_PERSONALITY_STYLES = new Set<PersonalityStyle>([
  'professional',
  'friendly',
  'funny',
  'sarcastic',
  'intelligent',
  'casual',
  'nigerian_pidgin',
  'nigerian_english',
  'standard_english',
  'custom',
]);
const VALID_RESPONSE_LENGTHS = new Set(['short', 'balanced', 'detailed']);
const VALID_EMOJI_LEVELS = new Set(['minimal', 'balanced', 'rich']);
const VALID_AI_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-4-hydrogen']);
const VALID_GIF_PROVIDERS = new Set(['auto', 'otakugifs', 'waifu', 'tenor', 'giphy']);
const VALID_COMMAND_PERMS = new Set<CommandPermission>(['everyone', 'admin', 'owner']);
const VALID_GROUP_STATUSES = new Set(['allowed', 'excluded', 'default']);
const VALID_GROUP_TRIGGERS = new Set(['all', 'mention', 'quote', 'ignore']);
const VALID_RULE_MATCH_TYPES = new Set(['contains', 'exact']);
const VALID_RULE_MODES = new Set(['instant', 'ai_hint']);
const VALID_MSG_ROLES = new Set(['contact', 'bot', 'owner']);
const VALID_MSG_STATUSES = new Set(['sent', 'delivered', 'skipped', 'error']);
const VALID_REPEAT_MODES = new Set(['none', 'daily', 'weekly']);
const VALID_TASK_STATUSES = new Set(['pending', 'sent', 'failed']);
const VALID_LOGGING_KEYS = new Set([
  'saveIncomingLogs',
  'saveSkippedLogs',
  'saveMediaPreviews',
  'maskSensitivePhones',
]);
const VALID_PRIVACY_KEYS = new Set([
  'ignoreUnknownContacts',
  'neverReplyToBots',
  'stealthTyping',
  'autoReadMessages',
]);
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const FIRESTORE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function isSafeKey(key: string, maxLen = 128): boolean {
  return key.length >= 1 && key.length <= maxLen && !FORBIDDEN_OBJECT_KEYS.has(key);
}

function validateBotConfigPatch(raw: unknown): ValidationResult<Partial<BotConfig>> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'config must be an object.' };
  }
  const out: Partial<BotConfig> = {};

  const boolKeys = [
    'automationEnabled',
    'enforceServerAllowlist',
    'appendAutoTag',
    'useConversationMemory',
    'ignoreGroupPattern',
    'menuEnabled',
    'autoReplyPrivateChats',
    'autoReplyGroups',
    'antiDeleteEnabled',
    'antiViewOnceEnabled',
    'forwardRecoveredToSelf',
    'autoSaveMedia',
    'autoViewStatus',
    'autoReactStatus',
    'reactionsEnabled',
    'voiceAutoTranscribe',
    'voiceAutoReplyTts',
    'quietHoursEnabled',
    'autoGreetingEnabled',
  ] as const;

  for (const key of boolKeys) {
    if (key in raw && raw[key] !== undefined) {
      if (typeof raw[key] !== 'boolean') {
        return { ok: false, error: `config.${key} must be a boolean.` };
      }
      (out as Record<string, unknown>)[key] = raw[key];
    }
  }

  const stringRules: Array<{ key: keyof BotConfig; min: number; max: number }> = [
    { key: 'botName', min: 1, max: 60 },
    { key: 'systemPrompt', min: 0, max: 2000 },
    { key: 'autoTagText', min: 0, max: 40 },
    { key: 'menuPrefix', min: 1, max: 4 },
    { key: 'statusReactEmoji', min: 0, max: 16 },
    { key: 'reactionPrefix', min: 1, max: 4 },
    { key: 'defaultLanguage', min: 0, max: 32 },
    { key: 'ttsLanguage', min: 0, max: 16 },
    { key: 'ttsVoice', min: 0, max: 24 },
    { key: 'quietHoursStart', min: 0, max: 8 },
    { key: 'quietHoursEnd', min: 0, max: 8 },
    { key: 'autoGreetingText', min: 0, max: 500 },
  ];

  for (const { key, min, max } of stringRules) {
    if (key in raw && raw[key] !== undefined) {
      if (!isValidString(raw[key], min, max)) {
        return { ok: false, error: `config.${key} must be a string (${min}-${max} chars).` };
      }
      (out as Record<string, unknown>)[key] = raw[key];
    }
  }

  if ('pauseUntil' in raw && raw.pauseUntil !== undefined) {
    if (raw.pauseUntil !== null && !isValidString(raw.pauseUntil, 0, 64)) {
      return { ok: false, error: 'config.pauseUntil must be null or a string (max 64 chars).' };
    }
    out.pauseUntil = raw.pauseUntil as string | null;
  }

  const intCheck = validateIntRules(raw, BOT_CONFIG_INT_RULES, 'config');
  if (!intCheck.ok) {
    return intCheck;
  }
  Object.assign(out, intCheck.value);

  if ('aiTemperature' in raw && raw.aiTemperature !== undefined) {
    if (!isValidNumber(raw.aiTemperature, 0, 1)) {
      return { ok: false, error: 'config.aiTemperature must be a number between 0 and 1.' };
    }
    out.aiTemperature = raw.aiTemperature;
  }

  const enumRules: Array<{ key: keyof BotConfig; allowed: Set<string> }> = [
    { key: 'tone', allowed: VALID_TONES },
    { key: 'botMode', allowed: VALID_BOT_MODES },
    { key: 'personalityStyle', allowed: VALID_PERSONALITY_STYLES },
    { key: 'responseLength', allowed: VALID_RESPONSE_LENGTHS },
    { key: 'emojiLevel', allowed: VALID_EMOJI_LEVELS },
    { key: 'aiModel', allowed: VALID_AI_MODELS },
    { key: 'gifProvider', allowed: VALID_GIF_PROVIDERS },
  ];

  for (const { key, allowed } of enumRules) {
    if (key in raw && raw[key] !== undefined) {
      if (typeof raw[key] !== 'string' || !allowed.has(raw[key] as string)) {
        return { ok: false, error: `config.${key} has an unsupported value.` };
      }
      (out as Record<string, unknown>)[key] = raw[key];
    }
  }

  return { ok: true, value: out };
}

function validateAdvancedConfigPatch(raw: unknown): ValidationResult<Partial<BotAdvancedConfig>> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'advancedConfig must be an object.' };
  }
  const out: Partial<BotAdvancedConfig> = {};

  if ('disabledCommands' in raw && raw.disabledCommands !== undefined) {
    if (!Array.isArray(raw.disabledCommands) || raw.disabledCommands.length > 200) {
      return { ok: false, error: 'advancedConfig.disabledCommands must be an array (max 200).' };
    }
    for (const item of raw.disabledCommands) {
      if (!isValidString(item, 1, 128)) {
        return { ok: false, error: 'advancedConfig.disabledCommands entries must be strings (1-128 chars).' };
      }
    }
    out.disabledCommands = raw.disabledCommands as string[];
  }

  if ('disabledReactions' in raw && raw.disabledReactions !== undefined) {
    if (!Array.isArray(raw.disabledReactions) || raw.disabledReactions.length > 100) {
      return { ok: false, error: 'advancedConfig.disabledReactions must be an array (max 100).' };
    }
    for (const item of raw.disabledReactions) {
      if (!isValidString(item, 1, 128)) {
        return { ok: false, error: 'advancedConfig.disabledReactions entries must be strings (1-128 chars).' };
      }
    }
    out.disabledReactions = raw.disabledReactions as string[];
  }

  if ('commandPermissions' in raw && raw.commandPermissions !== undefined) {
    if (!isPlainObject(raw.commandPermissions)) {
      return { ok: false, error: 'advancedConfig.commandPermissions must be an object.' };
    }
    const entries = Object.entries(raw.commandPermissions);
    if (entries.length > 200) {
      return { ok: false, error: 'advancedConfig.commandPermissions exceeds max 200 entries.' };
    }
    const perms: Record<string, CommandPermission> = {};
    for (const [k, v] of entries) {
      if (!isSafeKey(k, 128) || typeof v !== 'string' || !VALID_COMMAND_PERMS.has(v as CommandPermission)) {
        return { ok: false, error: 'advancedConfig.commandPermissions contains an invalid entry.' };
      }
      perms[k] = v as CommandPermission;
    }
    out.commandPermissions = perms;
  }

  if ('commandAliases' in raw && raw.commandAliases !== undefined) {
    if (!isPlainObject(raw.commandAliases)) {
      return { ok: false, error: 'advancedConfig.commandAliases must be an object.' };
    }
    const entries = Object.entries(raw.commandAliases);
    if (entries.length > 100) {
      return { ok: false, error: 'advancedConfig.commandAliases exceeds max 100 entries.' };
    }
    const aliases: Record<string, string> = {};
    for (const [k, v] of entries) {
      if (!isSafeKey(k, 128) || !isValidString(v, 1, 128)) {
        return { ok: false, error: 'advancedConfig.commandAliases contains an invalid entry.' };
      }
      aliases[k] = v;
    }
    out.commandAliases = aliases;
  }

  if ('customCommandDescriptions' in raw && raw.customCommandDescriptions !== undefined) {
    if (!isPlainObject(raw.customCommandDescriptions)) {
      return { ok: false, error: 'advancedConfig.customCommandDescriptions must be an object.' };
    }
    const entries = Object.entries(raw.customCommandDescriptions);
    if (entries.length > 100) {
      return { ok: false, error: 'advancedConfig.customCommandDescriptions exceeds max 100 entries.' };
    }
    const descs: Record<string, string> = {};
    for (const [k, v] of entries) {
      if (!isSafeKey(k, 128) || !isValidString(v, 0, 500)) {
        return { ok: false, error: 'advancedConfig.customCommandDescriptions contains an invalid entry.' };
      }
      descs[k] = v;
    }
    out.customCommandDescriptions = descs;
  }

  if ('capabilityToggles' in raw && raw.capabilityToggles !== undefined) {
    if (!isPlainObject(raw.capabilityToggles)) {
      return { ok: false, error: 'advancedConfig.capabilityToggles must be an object.' };
    }
    const entries = Object.entries(raw.capabilityToggles);
    if (entries.length > 60) {
      return { ok: false, error: 'advancedConfig.capabilityToggles exceeds max 60 entries.' };
    }
    const toggles: Record<string, boolean> = {};
    for (const [k, v] of entries) {
      if (!isSafeKey(k, 128) || typeof v !== 'boolean') {
        return { ok: false, error: 'advancedConfig.capabilityToggles contains an invalid entry.' };
      }
      toggles[k] = v;
    }
    out.capabilityToggles = toggles;
  }

  if ('loggingSettings' in raw && raw.loggingSettings !== undefined) {
    if (!isPlainObject(raw.loggingSettings)) {
      return { ok: false, error: 'advancedConfig.loggingSettings must be an object.' };
    }
    const entries = Object.entries(raw.loggingSettings);
    if (entries.length > 20) {
      return { ok: false, error: 'advancedConfig.loggingSettings exceeds max 20 entries.' };
    }
    const logging: Record<string, boolean> = {};
    for (const [k, v] of entries) {
      if (!VALID_LOGGING_KEYS.has(k) || typeof v !== 'boolean') {
        return { ok: false, error: `advancedConfig.loggingSettings.${k} is invalid.` };
      }
      logging[k] = v;
    }
    out.loggingSettings = logging as BotAdvancedConfig['loggingSettings'];
  }

  if ('privacySettings' in raw && raw.privacySettings !== undefined) {
    if (!isPlainObject(raw.privacySettings)) {
      return { ok: false, error: 'advancedConfig.privacySettings must be an object.' };
    }
    const entries = Object.entries(raw.privacySettings);
    if (entries.length > 20) {
      return { ok: false, error: 'advancedConfig.privacySettings exceeds max 20 entries.' };
    }
    const privacy: Record<string, boolean> = {};
    for (const [k, v] of entries) {
      if (!VALID_PRIVACY_KEYS.has(k) || typeof v !== 'boolean') {
        return { ok: false, error: `advancedConfig.privacySettings.${k} is invalid.` };
      }
      privacy[k] = v;
    }
    out.privacySettings = privacy as BotAdvancedConfig['privacySettings'];
  }

  return { ok: true, value: out };
}

function validateContactsArray(raw: unknown): ValidationResult<ApprovedContact[]> {
  if (!Array.isArray(raw) || raw.length > 500) {
    return { ok: false, error: 'contacts must be an array (max 500).' };
  }
  const out: ApprovedContact[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (!isPlainObject(c)) {
      return { ok: false, error: `contacts[${i}] must be an object.` };
    }
    if (c.id !== undefined && (!isValidString(c.id, 1, 128) || !FIRESTORE_ID_REGEX.test(c.id))) {
      return { ok: false, error: `contacts[${i}].id is invalid.` };
    }
    if (!isValidString(c.name, 1, 100)) {
      return { ok: false, error: `contacts[${i}].name must be a string (1-100 chars).` };
    }
    if (c.phone !== undefined && !isValidString(c.phone, 0, 30)) {
      return { ok: false, error: `contacts[${i}].phone must be a string (max 30 chars).` };
    }
    if (!isValidString(c.relationship, 1, 60)) {
      return { ok: false, error: `contacts[${i}].relationship must be a string (1-60 chars).` };
    }
    if (!isValidString(c.customInstruction, 0, 500)) {
      return { ok: false, error: `contacts[${i}].customInstruction must be a string (max 500 chars).` };
    }
    if (typeof c.enabled !== 'boolean') {
      return { ok: false, error: `contacts[${i}].enabled must be a boolean.` };
    }
    if (c.blocked !== undefined && typeof c.blocked !== 'boolean') {
      return { ok: false, error: `contacts[${i}].blocked must be a boolean.` };
    }
    if (c.personality !== undefined && !isValidString(c.personality, 0, 32)) {
      return { ok: false, error: `contacts[${i}].personality must be a string (max 32 chars).` };
    }
    if (c.language !== undefined && !isValidString(c.language, 0, 32)) {
      return { ok: false, error: `contacts[${i}].language must be a string (max 32 chars).` };
    }
    if (c.replyDelayMs !== undefined && !isValidInt(c.replyDelayMs, 0, 15000)) {
      return { ok: false, error: `contacts[${i}].replyDelayMs must be an integer (0-15000).` };
    }
    if (c.maxWords !== undefined && !isValidInt(c.maxWords, 8, 300)) {
      return { ok: false, error: `contacts[${i}].maxWords must be an integer (8-300).` };
    }
    if (!isValidInt(c.messageCount, 0, 1000000)) {
      return { ok: false, error: `contacts[${i}].messageCount must be an integer (0-1000000).` };
    }
    if (c.lastActiveAt !== undefined && !isValidString(c.lastActiveAt, 0, 64)) {
      return { ok: false, error: `contacts[${i}].lastActiveAt must be a string (max 64 chars).` };
    }
    out.push({
      id: typeof c.id === 'string' ? c.id : makeId('c'),
      name: c.name,
      ...(c.phone !== undefined ? { phone: c.phone } : {}),
      relationship: c.relationship,
      customInstruction: c.customInstruction,
      enabled: c.enabled,
      ...(c.blocked !== undefined ? { blocked: c.blocked } : {}),
      ...(c.personality !== undefined ? { personality: c.personality as PersonalityStyle | '' } : {}),
      ...(c.language !== undefined ? { language: c.language } : {}),
      ...(c.replyDelayMs !== undefined ? { replyDelayMs: c.replyDelayMs } : {}),
      ...(c.maxWords !== undefined ? { maxWords: c.maxWords } : {}),
      messageCount: c.messageCount,
      ...(c.lastActiveAt !== undefined ? { lastActiveAt: c.lastActiveAt } : {}),
    });
  }
  return { ok: true, value: out };
}

function validateGroupConfigsArray(raw: unknown): ValidationResult<GroupConfig[]> {
  if (!Array.isArray(raw) || raw.length > 200) {
    return { ok: false, error: 'groupConfigs must be an array (max 200).' };
  }
  const out: GroupConfig[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const g = raw[i];
    if (!isPlainObject(g)) {
      return { ok: false, error: `groupConfigs[${i}] must be an object.` };
    }
    if (g.id !== undefined && (!isValidString(g.id, 1, 128) || !FIRESTORE_ID_REGEX.test(g.id))) {
      return { ok: false, error: `groupConfigs[${i}].id is invalid.` };
    }
    if (!isValidString(g.groupJid, 5, 120)) {
      return { ok: false, error: `groupConfigs[${i}].groupJid must be a string (5-120 chars).` };
    }
    if (!isValidString(g.subject, 1, 120)) {
      return { ok: false, error: `groupConfigs[${i}].subject must be a string (1-120 chars).` };
    }
    if (typeof g.status !== 'string' || !VALID_GROUP_STATUSES.has(g.status)) {
      return { ok: false, error: `groupConfigs[${i}].status is invalid.` };
    }
    if (typeof g.enabled !== 'boolean') {
      return { ok: false, error: `groupConfigs[${i}].enabled must be a boolean.` };
    }
    if (typeof g.replyTrigger !== 'string' || !VALID_GROUP_TRIGGERS.has(g.replyTrigger)) {
      return { ok: false, error: `groupConfigs[${i}].replyTrigger is invalid.` };
    }
    if (g.personality !== undefined && !isValidString(g.personality, 0, 32)) {
      return { ok: false, error: `groupConfigs[${i}].personality must be a string (max 32 chars).` };
    }
    if (g.language !== undefined && !isValidString(g.language, 0, 32)) {
      return { ok: false, error: `groupConfigs[${i}].language must be a string (max 32 chars).` };
    }
    if (g.groupRules !== undefined && !isValidString(g.groupRules, 0, 1000)) {
      return { ok: false, error: `groupConfigs[${i}].groupRules must be a string (max 1000 chars).` };
    }
    if (!isValidString(g.customInstruction, 0, 500)) {
      return { ok: false, error: `groupConfigs[${i}].customInstruction must be a string (max 500 chars).` };
    }
    if (typeof g.welcomeEnabled !== 'boolean') {
      return { ok: false, error: `groupConfigs[${i}].welcomeEnabled must be a boolean.` };
    }
    if (!isValidString(g.welcomeMessage, 0, 500)) {
      return { ok: false, error: `groupConfigs[${i}].welcomeMessage must be a string (max 500 chars).` };
    }
    if (typeof g.goodbyeEnabled !== 'boolean') {
      return { ok: false, error: `groupConfigs[${i}].goodbyeEnabled must be a boolean.` };
    }
    if (!isValidString(g.goodbyeMessage, 0, 500)) {
      return { ok: false, error: `groupConfigs[${i}].goodbyeMessage must be a string (max 500 chars).` };
    }
    if (typeof g.antiSpamEnabled !== 'boolean') {
      return { ok: false, error: `groupConfigs[${i}].antiSpamEnabled must be a boolean.` };
    }
    if (typeof g.antiLinkEnabled !== 'boolean') {
      return { ok: false, error: `groupConfigs[${i}].antiLinkEnabled must be a boolean.` };
    }
    if (!isValidInt(g.messageCount, 0, 10000000)) {
      return { ok: false, error: `groupConfigs[${i}].messageCount must be an integer (0-10000000).` };
    }
    if (!isValidInt(g.replyCount, 0, 10000000)) {
      return { ok: false, error: `groupConfigs[${i}].replyCount must be an integer (0-10000000).` };
    }
    if (g.lastActiveAt !== undefined && !isValidString(g.lastActiveAt, 0, 64)) {
      return { ok: false, error: `groupConfigs[${i}].lastActiveAt must be a string (max 64 chars).` };
    }
    out.push({
      id: typeof g.id === 'string' ? g.id : makeId('g'),
      groupJid: g.groupJid,
      subject: g.subject,
      status: g.status as GroupConfig['status'],
      enabled: g.enabled,
      replyTrigger: g.replyTrigger as GroupConfig['replyTrigger'],
      personality: (typeof g.personality === 'string' ? g.personality : '') as PersonalityStyle | '',
      ...(g.language !== undefined ? { language: g.language } : {}),
      ...(g.groupRules !== undefined ? { groupRules: g.groupRules } : {}),
      customInstruction: g.customInstruction,
      welcomeEnabled: g.welcomeEnabled,
      welcomeMessage: g.welcomeMessage,
      goodbyeEnabled: g.goodbyeEnabled,
      goodbyeMessage: g.goodbyeMessage,
      antiSpamEnabled: g.antiSpamEnabled,
      antiLinkEnabled: g.antiLinkEnabled,
      messageCount: g.messageCount,
      replyCount: g.replyCount,
      ...(g.lastActiveAt !== undefined ? { lastActiveAt: g.lastActiveAt } : {}),
    });
  }
  return { ok: true, value: out };
}

function validateRulesArray(raw: unknown): ValidationResult<ReplyRule[]> {
  if (!Array.isArray(raw) || raw.length > 200) {
    return { ok: false, error: 'rules must be an array (max 200).' };
  }
  const out: ReplyRule[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const r = raw[i];
    if (!isPlainObject(r)) {
      return { ok: false, error: `rules[${i}] must be an object.` };
    }
    if (r.id !== undefined && (!isValidString(r.id, 1, 128) || !FIRESTORE_ID_REGEX.test(r.id))) {
      return { ok: false, error: `rules[${i}].id is invalid.` };
    }
    if (!isValidString(r.name, 1, 100)) {
      return { ok: false, error: `rules[${i}].name must be a string (1-100 chars).` };
    }
    if (!Array.isArray(r.keywords) || r.keywords.length < 1 || r.keywords.length > 25) {
      return { ok: false, error: `rules[${i}].keywords must be an array (1-25 items).` };
    }
    for (const kw of r.keywords) {
      if (!isValidString(kw, 1, 60)) {
        return { ok: false, error: `rules[${i}].keywords items must be strings (1-60 chars).` };
      }
    }
    if (typeof r.matchType !== 'string' || !VALID_RULE_MATCH_TYPES.has(r.matchType)) {
      return { ok: false, error: `rules[${i}].matchType is invalid.` };
    }
    if (!isValidString(r.responseTemplate, 1, 1000)) {
      return { ok: false, error: `rules[${i}].responseTemplate must be a string (1-1000 chars).` };
    }
    if (typeof r.mode !== 'string' || !VALID_RULE_MODES.has(r.mode)) {
      return { ok: false, error: `rules[${i}].mode is invalid.` };
    }
    if (typeof r.enabled !== 'boolean') {
      return { ok: false, error: `rules[${i}].enabled must be a boolean.` };
    }
    out.push({
      id: typeof r.id === 'string' ? r.id : makeId('r'),
      name: r.name,
      keywords: r.keywords as string[],
      matchType: r.matchType as ReplyRule['matchType'],
      responseTemplate: r.responseTemplate,
      mode: r.mode as ReplyRule['mode'],
      enabled: r.enabled,
    });
  }
  return { ok: true, value: out };
}

function validateMemoryMap(raw: unknown): ValidationResult<Record<string, ChatMessage[]>> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'memory must be an object.' };
  }
  const entries = Object.entries(raw);
  if (entries.length > 200) {
    return { ok: false, error: 'memory exceeds max 200 threads.' };
  }
  const out: Record<string, ChatMessage[]> = {};
  for (const [k, msgs] of entries) {
    if (!isSafeKey(k, 128)) {
      return { ok: false, error: 'memory contains an invalid thread key.' };
    }
    if (!Array.isArray(msgs) || msgs.length > 40) {
      return { ok: false, error: 'memory thread messages must be an array (max 40).' };
    }
    const cleanMsgs: ChatMessage[] = [];
    for (let i = 0; i < msgs.length; i += 1) {
      const m = msgs[i];
      if (!isPlainObject(m)) {
        return { ok: false, error: `memory message at index ${i} must be an object.` };
      }
      if (!isValidString(m.id, 1, 128)) {
        return { ok: false, error: `memory message id is invalid.` };
      }
      if (typeof m.role !== 'string' || !VALID_MSG_ROLES.has(m.role)) {
        return { ok: false, error: `memory message role is invalid.` };
      }
      if (!isValidString(m.text, 0, 2000)) {
        return { ok: false, error: `memory message text must be a string (max 2000 chars).` };
      }
      if (!isValidString(m.timestamp, 0, 64)) {
        return { ok: false, error: `memory message timestamp must be a string (max 64 chars).` };
      }
      if (m.engine !== undefined && !isValidString(m.engine, 0, 64)) {
        return { ok: false, error: `memory message engine must be a string (max 64 chars).` };
      }
      if (m.latencyMs !== undefined && !isValidInt(m.latencyMs, 0, 300000)) {
        return { ok: false, error: `memory message latencyMs must be an integer (0-300000).` };
      }
      if (m.status !== undefined && (typeof m.status !== 'string' || !VALID_MSG_STATUSES.has(m.status))) {
        return { ok: false, error: `memory message status is invalid.` };
      }
      if (m.reason !== undefined && !isValidString(m.reason, 0, 500)) {
        return { ok: false, error: `memory message reason must be a string (max 500 chars).` };
      }
      cleanMsgs.push({
        id: m.id,
        role: m.role as ChatMessage['role'],
        text: m.text,
        timestamp: m.timestamp,
        ...(m.engine !== undefined ? { engine: m.engine } : {}),
        ...(m.latencyMs !== undefined ? { latencyMs: m.latencyMs } : {}),
        ...(m.status !== undefined ? { status: m.status as ChatMessage['status'] } : {}),
        ...(m.reason !== undefined ? { reason: m.reason } : {}),
      });
    }
    out[k] = cleanMsgs;
  }
  return { ok: true, value: out };
}

function validateScheduledTasksArray(raw: unknown): ValidationResult<ScheduledTask[]> {
  if (!Array.isArray(raw) || raw.length > 100) {
    return { ok: false, error: 'scheduledTasks must be an array (max 100).' };
  }
  const out: ScheduledTask[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const t = raw[i];
    if (!isPlainObject(t)) {
      return { ok: false, error: `scheduledTasks[${i}] must be an object.` };
    }
    if (!isValidString(t.id, 1, 128)) {
      return { ok: false, error: `scheduledTasks[${i}].id is invalid.` };
    }
    if (!isValidString(t.targetJid, 1, 120)) {
      return { ok: false, error: `scheduledTasks[${i}].targetJid is invalid.` };
    }
    if (!isValidString(t.targetLabel, 1, 120)) {
      return { ok: false, error: `scheduledTasks[${i}].targetLabel is invalid.` };
    }
    if (!isValidString(t.message, 1, 2000)) {
      return { ok: false, error: `scheduledTasks[${i}].message must be a string (1-2000 chars).` };
    }
    if (!isValidString(t.sendAt, 1, 64)) {
      return { ok: false, error: `scheduledTasks[${i}].sendAt is invalid.` };
    }
    if (typeof t.repeat !== 'string' || !VALID_REPEAT_MODES.has(t.repeat)) {
      return { ok: false, error: `scheduledTasks[${i}].repeat is invalid.` };
    }
    if (typeof t.enabled !== 'boolean') {
      return { ok: false, error: `scheduledTasks[${i}].enabled must be a boolean.` };
    }
    if (typeof t.status !== 'string' || !VALID_TASK_STATUSES.has(t.status)) {
      return { ok: false, error: `scheduledTasks[${i}].status is invalid.` };
    }
    if (t.lastRunAt !== undefined && !isValidString(t.lastRunAt, 0, 64)) {
      return { ok: false, error: `scheduledTasks[${i}].lastRunAt is invalid.` };
    }
    if (t.lastError !== undefined && !isValidString(t.lastError, 0, 500)) {
      return { ok: false, error: `scheduledTasks[${i}].lastError is invalid.` };
    }
    if (!isValidString(t.createdAt, 1, 64)) {
      return { ok: false, error: `scheduledTasks[${i}].createdAt is invalid.` };
    }
    out.push({
      id: t.id,
      targetJid: t.targetJid,
      targetLabel: t.targetLabel,
      message: t.message,
      sendAt: t.sendAt,
      repeat: t.repeat as ScheduledTask['repeat'],
      enabled: t.enabled,
      status: t.status as ScheduledTask['status'],
      ...(t.lastRunAt !== undefined ? { lastRunAt: t.lastRunAt } : {}),
      ...(t.lastError !== undefined ? { lastError: t.lastError } : {}),
      createdAt: t.createdAt,
    });
  }
  return { ok: true, value: out };
}

function validateLeaderboardArray(raw: unknown): ValidationResult<LeaderboardEntry[]> {
  if (!Array.isArray(raw) || raw.length > 100) {
    return { ok: false, error: 'leaderboard must be an array (max 100).' };
  }
  const out: LeaderboardEntry[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isPlainObject(entry)) {
      return { ok: false, error: `leaderboard[${i}] must be an object.` };
    }
    if (!isValidString(entry.playerKey, 1, 128)) {
      return { ok: false, error: `leaderboard[${i}].playerKey is invalid.` };
    }
    if (!isValidString(entry.playerName, 1, 100)) {
      return { ok: false, error: `leaderboard[${i}].playerName is invalid.` };
    }
    if (!isValidInt(entry.points, 0, 100000000)) {
      return { ok: false, error: `leaderboard[${i}].points must be an integer (0-100000000).` };
    }
    if (!isValidInt(entry.wins, 0, 10000000)) {
      return { ok: false, error: `leaderboard[${i}].wins must be an integer (0-10000000).` };
    }
    if (!isValidInt(entry.gamesPlayed, 0, 10000000)) {
      return { ok: false, error: `leaderboard[${i}].gamesPlayed must be an integer (0-10000000).` };
    }
    if (!isValidString(entry.lastPlayedAt, 0, 64)) {
      return { ok: false, error: `leaderboard[${i}].lastPlayedAt is invalid.` };
    }
    out.push({
      playerKey: entry.playerKey,
      playerName: entry.playerName,
      points: entry.points,
      wins: entry.wins,
      gamesPlayed: entry.gamesPlayed,
      lastPlayedAt: entry.lastPlayedAt,
    });
  }
  return { ok: true, value: out };
}

function consumeDailyAiQuota(
  runtime: UserBotRuntime,
  kind: 'text' | 'media' = 'text'
) {
  const adminExempt = isRuntimeAdminExempt(runtime);
  const target = {
    isAdminAccount: adminExempt,
    dailyAiUsage: runtime.dailyAiUsage,
  };
  const result = consumeDailyAiQuotaFromState(target, kind, DAILY_LIMITS);
  runtime.dailyAiUsage = target.dailyAiUsage;
  if (result.allowed) {
    saveRuntimeCache(runtime);
  }
  return result;
}

function buildQuotaSnapshot(runtime: UserBotRuntime) {
  const adminExempt = isRuntimeAdminExempt(runtime);
  const target = {
    isAdminAccount: adminExempt,
    dailyAiUsage: runtime.dailyAiUsage,
  };
  const snap = buildQuotaSnapshotFromState(target, DAILY_LIMITS);
  runtime.dailyAiUsage = target.dailyAiUsage;
  return snap;
}

async function requireFirebaseAuth(
  req: express.Request,
  res: express.Response
): Promise<string | null> {
  const cachedUid = res.locals.authenticatedUid;
  if (typeof cachedUid === 'string' && cachedUid.length > 0) {
    return cachedUid;
  }
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return null;
  }
  let uid: string;
  let email: string | null = null;
  let emailVerified = false;
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    uid = decoded.uid;
    email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : null;
    emailVerified = decoded.email_verified === true;
  } catch {
    res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
    return null;
  }
  const isAdmin = isAdminEmail(email, emailVerified);
  if (!isAdmin) {
    const isMutation = req.method !== 'GET' && req.method !== 'HEAD';
    const uidLimit = isMutation ? 80 : 280;
    if (!consumeRateLimit(`uid:${uid}:${isMutation ? 'w' : 'r'}`, uidLimit)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please slow down briefly.' });
      return null;
    }
  }
  res.locals.authenticatedUid = uid;
  res.locals.authenticatedEmail = email;
  res.locals.isAdmin = isAdmin;
  res.locals.idToken = idToken;

  const rt = userRuntimes.get(uid);
  if (rt) {
    rt.accountEmail = email;
    rt.isAdminAccount = isAdmin;
  }
  return uid;
}

let cachedFirebaseProjectMeta: { projectId: string; databaseId: string } | null = null;
function getFirebaseProjectMeta(): { projectId: string; databaseId: string } | null {
  if (cachedFirebaseProjectMeta) return cachedFirebaseProjectMeta;
  try {
    if (!fs.existsSync(FIREBASE_CONFIG_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf-8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    if (raw.projectId && raw.firestoreDatabaseId) {
      cachedFirebaseProjectMeta = {
        projectId: raw.projectId,
        databaseId: raw.firestoreDatabaseId,
      };
      return cachedFirebaseProjectMeta;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

const lastFirestoreProofSyncByUid = new Map<string, number>();

async function syncApprovedPaymentProofFromFirestore(
  runtime: UserBotRuntime,
  idToken: unknown
): Promise<void> {
  if (typeof idToken !== 'string' || !idToken) return;
  if (isRuntimeAdminExempt(runtime)) return;
  const currentSnap = buildPremiumStatusSnapshot(runtime.premium, false);
  if (currentSnap.status === 'active') return;

  const nowMs = Date.now();
  const lastSync = lastFirestoreProofSyncByUid.get(runtime.uid) ?? 0;
  if (nowMs - lastSync < 20_000) return;
  lastFirestoreProofSyncByUid.set(runtime.uid, nowMs);

  const meta = getFirebaseProjectMeta();
  if (!meta) return;

  try {
    const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      meta.projectId
    )}/databases/${encodeURIComponent(meta.databaseId)}/documents:runQuery`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'paymentProofs' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerUid' },
              op: 'EQUAL',
              value: { stringValue: runtime.uid },
            },
          },
          limit: 25,
        },
      }),
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) return;
    const rows = (await resp.json()) as Array<{
      document?: {
        fields?: Record<string, { stringValue?: string; integerValue?: string }>;
      };
    }>;
    if (!Array.isArray(rows)) return;

    const revokedMs = runtime.premium.revokedAt ? Date.parse(runtime.premium.revokedAt) : NaN;
    let latestApprovedMs = 0;
    let latestReviewedBy = '';

    for (const row of rows) {
      const fields = row.document?.fields;
      if (!fields) continue;
      const status = fields.status?.stringValue;
      const reviewedAt = fields.reviewedAt?.stringValue;
      const reviewedBy = fields.reviewedBy?.stringValue ?? '';
      if (status !== 'approved' || !reviewedAt) continue;
      if (!isAdminEmail(reviewedBy, true)) continue;
      const reviewedMs = Date.parse(reviewedAt);
      if (!Number.isFinite(reviewedMs)) continue;
      if (Number.isFinite(revokedMs) && reviewedMs <= revokedMs) continue;
      const expMs = reviewedMs + PREMIUM_DURATION_DAYS * 86400000;
      if (expMs <= nowMs) continue;
      if (reviewedMs > latestApprovedMs) {
        latestApprovedMs = reviewedMs;
        latestReviewedBy = reviewedBy;
      }
    }

    if (latestApprovedMs > 0) {
      runtime.premium = grantPremiumDays(
        createDefaultPremiumState(),
        PREMIUM_DURATION_DAYS,
        `proof:${latestReviewedBy.slice(0, 60)}`,
        new Date(latestApprovedMs)
      );
      saveRuntimeCache(runtime);
    }
  } catch {
    // Non-fatal Firestore proof sync
  }
}

async function requireAdmin(
  req: express.Request,
  res: express.Response
): Promise<string | null> {
  const uid = await requireFirebaseAuth(req, res);
  if (!uid) return null;
  const rt = userRuntimes.get(uid);
  const isVerifiedAdmin = res.locals.isAdmin === true || Boolean(rt && isRuntimeAdminExempt(rt));
  if (!isVerifiedAdmin) {
    res.status(403).json({ error: 'Admin access required.' });
    return null;
  }
  return uid;
}

const MAX_PENDING_ADMIN_ALERTS = 50;
const pendingAdminPaymentAlerts: string[] = [];
const processingPremiumNotices = new Set<string>();

async function notifyUserOwnWhatsApp(runtime: UserBotRuntime, message: string): Promise<boolean> {
  if (!runtime.sock || runtime.status !== 'connected') return false;
  const ownJid = getOwnWhatsAppJid(runtime.sock);
  if (!ownJid) return false;
  try {
    const sent = await runtime.sock.sendMessage(ownJid, { text: formatTextForWhatsApp(message) });
    if (sent?.key?.id) {
      runtime.sentBotMessageIds.add(sent.key.id);
    }
    return true;
  } catch (err) {
    console.warn(`[PremiumNotify:${runtime.uid}] Failed to send self-chat WhatsApp alert:`, err);
    return false;
  }
}

async function deliverAlertViaAdminRunTime(message: string): Promise<boolean> {
  const connectedAdmins = Array.from(userRuntimes.values()).filter(
    (rt) => isRuntimeAdminExempt(rt) && rt.status === 'connected' && Boolean(rt.sock)
  );
  if (connectedAdmins.length === 0) return false;
  const senderRuntime = connectedAdmins[0];
  const sock = senderRuntime.sock;
  if (!sock) return false;

  const formatted = formatTextForWhatsApp(message);
  let sentCount = 0;
  for (const digits of ADMIN_PHONES) {
    if (!digits) continue;
    const targetJid = `${digits}@s.whatsapp.net`;
    try {
      const sent = await sock.sendMessage(targetJid, { text: formatted });
      if (sent?.key?.id) {
        senderRuntime.sentBotMessageIds.add(sent.key.id);
      }
      sentCount += 1;
    } catch (err) {
      console.warn(`[AdminPaymentAlert] Failed sending alert to ${digits}:`, err);
    }
  }
  return sentCount > 0;
}

async function flushPendingAdminPaymentAlerts(): Promise<number> {
  if (pendingAdminPaymentAlerts.length === 0) return 0;
  let flushed = 0;
  while (pendingAdminPaymentAlerts.length > 0) {
    const nextMsg = pendingAdminPaymentAlerts[0];
    const ok = await deliverAlertViaAdminRunTime(nextMsg);
    if (!ok) break;
    pendingAdminPaymentAlerts.shift();
    flushed += 1;
  }
  return flushed;
}

async function notifyAdminsOnWhatsApp(message: string): Promise<boolean> {
  const ok = await deliverAlertViaAdminRunTime(message);
  if (ok) return true;
  if (pendingAdminPaymentAlerts.length >= MAX_PENDING_ADMIN_ALERTS) {
    pendingAdminPaymentAlerts.shift();
  }
  pendingAdminPaymentAlerts.push(message);
  return false;
}

async function processPremiumNotificationsForRuntime(runtime: UserBotRuntime): Promise<void> {
  if (!runtime.sock || runtime.status !== 'connected') return;
  if (processingPremiumNotices.has(runtime.uid)) return;
  processingPremiumNotices.add(runtime.uid);
  try {
    let dirty = false;
    if (runtime.premium.pendingPaymentAlert) {
      const deliveredPending = await notifyUserOwnWhatsApp(runtime, runtime.premium.pendingPaymentAlert);
      if (deliveredPending) {
        runtime.premium.pendingPaymentAlert = null;
        dirty = true;
      }
    }

    const reminder = evaluatePremiumRenewalReminder(runtime.premium, isRuntimeAdminExempt(runtime));
    if (reminder) {
      const deliveredReminder = await notifyUserOwnWhatsApp(runtime, reminder.message);
      if (deliveredReminder) {
        runtime.premium = applyRenewalReminderSent(runtime.premium, reminder);
        recordAuditEvent(
          runtime,
          'automation',
          'premium-renewal',
          reminder.kind === 'expired'
            ? 'Sent WhatsApp Premium expiry notice'
            : `Sent WhatsApp Premium renewal reminder (${reminder.daysRemaining}d left)`
        );
        dirty = true;
      }
    }

    if (dirty) {
      saveRuntimeCache(runtime);
    }
  } finally {
    processingPremiumNotices.delete(runtime.uid);
  }
}

async function requireFirebaseAuthMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const uid = await requireFirebaseAuth(req, res);
  if (!uid) return;
  next();
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  const httpServer = http.createServer(app);

  // Pre-auth IP-based API rate limiter (post-auth UID limiting runs inside requireFirebaseAuth)
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }
    const ipPart = req.ip || req.socket.remoteAddress || 'unknown';
    const isMutation = req.method !== 'GET' && req.method !== 'HEAD';
    const limit = isMutation ? 80 : 280;
    if (!consumeRateLimit(`ip:${ipPart}:${isMutation ? 'w' : 'r'}`, limit)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please slow down briefly.' });
      return;
    }
    next();
  });

  // Large-payload endpoint for photo & video WhatsApp Status uploads (verify auth BEFORE parsing 25mb body)
  app.post(
    '/api/wa/status-post',
    requireFirebaseAuthMiddleware,
    express.json({ limit: '25mb' }),
    async (req, res) => {
      const uid = res.locals.authenticatedUid as string | undefined;
      if (!uid) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const runtime = getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as {
      text?: unknown;
      caption?: unknown;
      backgroundColor?: unknown;
      mediaBase64?: unknown;
      mediaType?: unknown;
      mimeType?: unknown;
      vaultMediaId?: unknown;
      privacyMode?: unknown;
      privacyContacts?: unknown;
    };

    const text =
      typeof body.caption === 'string' && body.caption.trim()
        ? body.caption.trim()
        : typeof body.text === 'string'
          ? body.text.trim()
          : '';
    const backgroundColor =
      typeof body.backgroundColor === 'string' ? body.backgroundColor.trim() : undefined;
    const vaultMediaId =
      typeof body.vaultMediaId === 'string' ? body.vaultMediaId.trim() : undefined;
    const privacyMode: StatusPrivacyMode | undefined =
      body.privacyMode === 'all_contacts' ||
      body.privacyMode === 'only_share_with' ||
      body.privacyMode === 'exclude_contacts'
        ? body.privacyMode
        : undefined;
    const privacyContacts = Array.isArray(body.privacyContacts)
      ? body.privacyContacts.map((v) => String(v).trim()).filter(Boolean)
      : undefined;

    let mediaBuffer: Buffer | undefined;
    let mediaType: VaultMediaType | undefined;
    let mimeType: string | undefined;

    if (typeof body.mediaBase64 === 'string' && body.mediaBase64.trim()) {
      const rawB64 = body.mediaBase64.includes(',')
        ? body.mediaBase64.split(',').slice(1).join(',')
        : body.mediaBase64;
      mediaBuffer = Buffer.from(rawB64.trim(), 'base64');
      if (!mediaBuffer || mediaBuffer.length === 0) {
        res.status(400).json({ error: 'Uploaded media file is empty or invalid.' });
        return;
      }
      if (mediaBuffer.length > 18 * 1024 * 1024) {
        res.status(400).json({ error: 'Media file exceeds 18 MB limit for WhatsApp Status.' });
        return;
      }
      mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : 'image/jpeg';
      mediaType =
        body.mediaType === 'video' || mimeType.startsWith('video/') ? 'video' : 'image';
    }

    const result = await postWhatsAppStatusAction(runtime, runtime.sock, {
      text,
      backgroundColor,
      mediaBuffer,
      mediaType,
      mimeType,
      vaultMediaId,
      privacyMode,
      privacyContacts,
    });

    if (!result.ok) {
      res.status(400).json({ error: result.summary });
      return;
    }
    res.json({ ok: true, summary: result.summary });
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()) });
  });

  registerWhatsAppRoutes(app, {
    menuCommands: MENU_COMMANDS,
    maxConcurrentSessions: MAX_CONCURRENT_SESSIONS,
    requireFirebaseAuth,
    getOrCreateRuntime,
    getAllRuntimes: () => Array.from(userRuntimes.values()),
    getOwnWhatsAppJid,
    participantMatchesAnyJid,
    sendWhatsAppMessageAction,
    cancelPendingContactReply,
    readMediaBuffer,
    getSafeMediaPath,
    recordRuntimeError,
    buildTelemetrySnapshot,
    saveRuntimeCache,
    saveKnownContact,
    normalizePhone,
    startWhatsAppSocket,
    disconnectRuntime: disconnectWhatsAppRuntime,
    makeId,
  });

  registerAdminRoutes(app, {
    serverStartedAt: SERVER_STARTED_AT,
    maxConcurrentSessions: MAX_CONCURRENT_SESSIONS,
    dailyAiLimit: DAILY_AI_LIMIT,
    dailyMediaLimit: DAILY_MEDIA_LIMIT,
    getTotalBlockedRequests: () => totalBlockedRequests,
    buildAiHealthSnapshot,
    getRuntimes: () => Array.from(userRuntimes.values()),
    getOrCreateRuntimeByUid: getOrCreateRuntime,
    isRuntimeAdminExempt,
    requireAdmin,
    disconnectRuntime: disconnectWhatsAppRuntime,
    saveRuntimeCache,
    recordAdminAudit: (runtime, summary) => recordAuditEvent(runtime, 'admin', 'admin-console', summary),
    notifyUserWhatsApp: notifyUserOwnWhatsApp,
  });

  app.get('/api/bot/premium', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    runtime.accountEmail = (res.locals.authenticatedEmail as string | null) ?? runtime.accountEmail;
    runtime.isAdminAccount = res.locals.isAdmin === true;
    await syncApprovedPaymentProofFromFirestore(runtime, res.locals.idToken);
    res.json(buildPremiumStatusSnapshot(runtime.premium, isRuntimeAdminExempt(runtime)));
  });

  app.post('/api/bot/premium/claim', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    runtime.accountEmail = (res.locals.authenticatedEmail as string | null) ?? runtime.accountEmail;
    runtime.isAdminAccount = res.locals.isAdmin === true;

    if (isRuntimeAdminExempt(runtime)) {
      res.json({
        ok: true,
        premium: buildPremiumStatusSnapshot(runtime.premium, true),
      });
      return;
    }

    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid payment claim payload.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const claimRes = submitPremiumPaymentClaim(runtime.premium, {
      reference: body.reference,
      senderName: body.senderName,
      amountNgn: body.amountNgn,
      note: body.note,
    });
    if (!claimRes.ok) {
      res.status(400).json({ error: claimRes.error });
      return;
    }
    runtime.premium = claimRes.state;
    saveRuntimeCache(runtime);
    const claimReq = runtime.premium.lastPaymentRequest;
    recordAuditEvent(
      runtime,
      'automation',
      'premium',
      `Payment claim submitted (ref: ${claimReq?.reference ?? 'n/a'})`
    );

    if (claimReq) {
      const userAlert = formatUserPaymentStatusAlertForWhatsApp({
        event: 'submitted',
        senderName: claimReq.senderName,
        reference: claimReq.reference,
        amountNgn: claimReq.amountNgn,
      });
      const userNotified = await notifyUserOwnWhatsApp(runtime, userAlert);
      if (!userNotified) {
        runtime.premium.pendingPaymentAlert = userAlert;
        saveRuntimeCache(runtime);
      }

      const adminAlert = formatAdminPaymentAlertForWhatsApp({
        senderName: claimReq.senderName,
        reference: claimReq.reference,
        amountNgn: claimReq.amountNgn,
        bankName: PREMIUM_BANK_NAME,
        userEmail: runtime.accountEmail,
        userPhone: runtime.phoneNumber,
        note: claimReq.note,
        submittedAt: claimReq.submittedAt,
      });
      void notifyAdminsOnWhatsApp(adminAlert);
    }

    res.json({
      ok: true,
      premium: buildPremiumStatusSnapshot(runtime.premium, false),
    });
  });

  // Sync user's Firestore settings/advanced/groups/rules/contacts into server memory
  app.post('/api/sync-config', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = getOrCreateRuntime(uid);
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid sync payload.' });
      return;
    }
    const body = req.body as Record<string, unknown>;

    let nextConfig: Partial<BotConfig> | undefined;
    if (body.config !== undefined) {
      const check = validateBotConfigPatch(body.config);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextConfig = check.value;
    }

    let nextAdv: Partial<BotAdvancedConfig> | undefined;
    if (body.advancedConfig !== undefined) {
      const check = validateAdvancedConfigPatch(body.advancedConfig);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextAdv = check.value;
    }

    let nextContacts: ApprovedContact[] | undefined;
    if (body.contacts !== undefined) {
      const check = validateContactsArray(body.contacts);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextContacts = check.value;
    }

    let nextGroups: GroupConfig[] | undefined;
    if (body.groupConfigs !== undefined) {
      const check = validateGroupConfigsArray(body.groupConfigs);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextGroups = check.value;
    }

    let nextRules: ReplyRule[] | undefined;
    if (body.rules !== undefined) {
      const check = validateRulesArray(body.rules);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextRules = check.value;
    }

    let nextMemory: Record<string, ChatMessage[]> | undefined;
    if (body.memory !== undefined) {
      const check = validateMemoryMap(body.memory);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextMemory = check.value;
    }

    if (nextConfig) {
      runtime.config = { ...runtime.config, ...nextConfig };
    }
    if (nextAdv) {
      const defAdv = defaultAdvancedRuntimeConfig();
      runtime.advancedConfig = {
        disabledCommands: nextAdv.disabledCommands ?? runtime.advancedConfig.disabledCommands,
        disabledReactions: nextAdv.disabledReactions ?? runtime.advancedConfig.disabledReactions,
        commandPermissions: nextAdv.commandPermissions ?? runtime.advancedConfig.commandPermissions,
        commandAliases: nextAdv.commandAliases ?? runtime.advancedConfig.commandAliases ?? {},
        customCommandDescriptions:
          nextAdv.customCommandDescriptions ??
          runtime.advancedConfig.customCommandDescriptions ??
          {},
        capabilityToggles: {
          ...defAdv.capabilityToggles,
          ...(runtime.advancedConfig.capabilityToggles ?? {}),
          ...(nextAdv.capabilityToggles ?? {}),
        },
        loggingSettings: {
          ...defAdv.loggingSettings,
          ...(runtime.advancedConfig.loggingSettings ?? {}),
          ...(nextAdv.loggingSettings ?? {}),
        },
        privacySettings: {
          ...defAdv.privacySettings,
          ...(runtime.advancedConfig.privacySettings ?? {}),
          ...(nextAdv.privacySettings ?? {}),
        },
      };
    }
    if (nextContacts) {
      runtime.contacts = nextContacts;
    }
    if (nextGroups) {
      const nextMap = new Map<string, GroupConfig>();
      for (const g of nextGroups) {
        const prev = runtime.groupConfigs.get(g.groupJid);
        nextMap.set(g.groupJid, {
          ...g,
          messageCount: Math.max(g.messageCount || 0, prev?.messageCount || 0),
          replyCount: Math.max(g.replyCount || 0, prev?.replyCount || 0),
          lastActiveAt: g.lastActiveAt || prev?.lastActiveAt,
        });
        if (g.antiLinkEnabled) runtime.antiLinkGroups.add(g.groupJid);
      }
      runtime.groupConfigs = nextMap;
    }
    if (nextRules) {
      runtime.rules = nextRules;
    }
    if (nextMemory) {
      for (const [k, msgs] of Object.entries(nextMemory)) {
        const key = canonicalThreadKey(k);
        const existing = runtime.memory[key];
        if (!existing || msgs.length >= existing.length) {
          runtime.memory[key] = msgs;
        }
      }
    }
    saveRuntimeCache(runtime);

    if (runtime.status === 'disconnected' && !runtime.sock && !runtime.manualDisconnect) {
      const sessionDir = getSafeSessionDir(uid);
      if (hasSavedSessionFiles(sessionDir).registered) {
        startWhatsAppSocket(runtime).catch((err) => {
          runtime.status = 'error';
          runtime.errorMessage = err instanceof Error ? err.message : 'Session resume failed';
        });
      }
    }

    res.json({ ok: true });
  });

  function buildTelemetrySnapshot(runtime: UserBotRuntime) {
    const activeGroupsCount = Array.from(runtime.groupConfigs.values()).filter(
      (g) => g.status !== 'excluded' && g.enabled
    ).length;
    const approvedContactsCount = runtime.contacts.filter((c) => c.enabled && !c.blocked).length;
    return {
      totalMessagesReceived: runtime.stats.totalMessagesReceived,
      totalMessagesAnswered: runtime.stats.totalMessagesAnswered,
      totalReactionGifsSent: runtime.stats.totalReactionGifsSent,
      totalGamesPlayed: runtime.stats.totalGamesPlayed,
      activeGroupsCount,
      approvedContactsCount,
      uptimeSeconds: Math.round((Date.now() - SERVER_STARTED_AT) / 1000),
      recentErrors: runtime.recentErrors.slice(0, 15),
      providerKeys: {
        gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
        tenor: Boolean(process.env.TENOR_API_KEY?.trim()),
        giphy: Boolean(process.env.GIPHY_API_KEY?.trim()),
      },
      quota: {
        ...buildQuotaSnapshot(runtime),
        isAdmin: isRuntimeAdminExempt(runtime),
      },
      aiHealth: buildAiHealthSnapshot(),
      premium: buildPremiumStatusSnapshot(runtime.premium, isRuntimeAdminExempt(runtime)),
    };
  }

  // Dashboard telemetry, error notifications & live system metrics
  app.get('/api/bot/dashboard', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    runtime.accountEmail = (res.locals.authenticatedEmail as string | null) ?? runtime.accountEmail;
    runtime.isAdminAccount = res.locals.isAdmin === true;
    await syncApprovedPaymentProofFromFirestore(runtime, res.locals.idToken);
    res.json({
      status: runtime.status,
      phoneNumber: runtime.phoneNumber,
      accountName: runtime.accountName,
      errorMessage: runtime.errorMessage,
      uptimeFormatted: formatUptime(Date.now() - SERVER_STARTED_AT),
      activeGamesCount: getActiveGameCount(uid),
      telemetry: buildTelemetrySnapshot(runtime),
      groupConfigs: Array.from(runtime.groupConfigs.values()),
    });
  });

  app.post('/api/bot/reset-errors', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    runtime.recentErrors = [];
    runtime.errorMessage = null;
    saveRuntimeCache(runtime);
    res.json({ ok: true });
  });

  // Dedicated toggle for blocking / unblocking incoming WhatsApp calls
  app.post('/api/bot/toggle-calls', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as { blocked?: unknown };
    const current = Boolean(runtime.advancedConfig.capabilityToggles?.antiCall);
    const nextVal = typeof body.blocked === 'boolean' ? body.blocked : !current;

    applyRuntimeAdvancedConfigPatch(runtime, {
      capabilityToggles: {
        ...runtime.advancedConfig.capabilityToggles,
        antiCall: nextVal,
      },
    });

    recordAuditEvent(
      runtime,
      'security',
      'settings',
      nextVal
        ? 'Incoming call blocking enabled (Anti-Call active)'
        : 'Incoming call blocking disabled (Calls allowed)'
    );

    res.json({
      ok: true,
      callsBlocked: nextVal,
      message: nextVal
        ? 'Incoming WhatsApp calls are now BLOCKED (auto-declined).'
        : 'Incoming WhatsApp calls are now ALLOWED.',
    });
  });

  app.post('/api/bot/test-gif', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as { tag?: unknown; provider?: unknown; sendToSelf?: unknown };
    const tag = typeof body.tag === 'string' && body.tag.trim() ? body.tag.trim() : 'hug';
    const provider =
      body.provider === 'otakugifs' ||
      body.provider === 'waifu' ||
      body.provider === 'tenor' ||
      body.provider === 'giphy'
        ? body.provider
        : runtime.config.gifProvider ?? 'auto';

    const testResult = await testGifDelivery(tag, provider);
    if (testResult.ok && body.sendToSelf && runtime.sock && runtime.status === 'connected') {
      const ownJid = getOwnWhatsAppJid(runtime.sock);
      if (ownJid) {
        const fetched = await fetchReactionGifAsMp4(tag, provider);
        if (fetched?.mp4) {
          const sent = await runtime.sock
            .sendMessage(ownJid, {
              video: fetched.mp4,
              mimetype: 'video/mp4',
              gifPlayback: true,
              width: fetched.width,
              height: fetched.height,
              seconds: fetched.seconds,
              ...(fetched.jpegThumbnail ? { jpegThumbnail: fetched.jpegThumbnail } : {}),
              caption: `🧪 GIF Test (${tag}) via ${testResult.providerUsed}`,
            })
            .catch(() => null);
          if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
        }
      }
    }
    res.json(testResult);
  });

  app.get('/api/bot/capabilities', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const audit = await buildCapabilityAudit({
      config: runtime.config,
      advanced: runtime.advancedConfig,
    });
    res.json(audit);
  });

  app.get('/api/bot/audit', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    if (req.query.format === 'csv') {
      const esc = (v: string | number | undefined) =>
        `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = ['timestamp', 'category', 'source', 'modelUsed', 'retries', 'summary', 'details'].join(',');
      const rows = runtime.auditEvents.map((e) =>
        [e.timestamp, e.category, e.source, e.modelUsed, e.retries, e.summary, e.details].map(esc).join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="xcorp-audit.csv"');
      res.send([header, ...rows].join('\n'));
      return;
    }
    res.json({ events: runtime.auditEvents });
  });

  app.get('/api/bot/analytics', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const dailyMetrics: DailyMetricEntry[] = Object.entries(runtime.dailyMetrics)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([date, m]) => ({
        date,
        received: m.received,
        answered: m.answered,
        gifs: m.gifs,
        games: m.games,
        errors: m.errors,
        avgLatencyMs: m.latencyCount > 0 ? Math.round(m.totalLatencyMs / m.latencyCount) : 0,
      }));
    const topCommands = Object.entries(runtime.commandUsage)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([command, count]) => ({ command, count }));
    const totalErrors = dailyMetrics.reduce((acc, d) => acc + d.errors, 0);
    res.json({
      uptimeSeconds: Math.round((Date.now() - SERVER_STARTED_AT) / 1000),
      totalReceived: runtime.stats.totalMessagesReceived,
      totalAnswered: runtime.stats.totalMessagesAnswered,
      totalGifs: runtime.stats.totalReactionGifsSent,
      totalGames: runtime.stats.totalGamesPlayed,
      totalErrors,
      commandUsage: runtime.commandUsage,
      topCommands,
      dailyMetrics,
      leaderboard: getLeaderboardForUid(uid, 20),
      rateLimitStats: {
        blockedRequests: totalBlockedRequests,
        activeBuckets: apiRateBuckets.size,
      },
    });
  });

  app.get('/api/bot/leaderboard', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    res.json({ leaderboard: getLeaderboardForUid(uid, 30) });
  });

  app.get('/api/bot/schedules', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    res.json({ tasks: runtime.scheduledTasks });
  });

  app.post('/api/bot/schedules', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as {
      targetJid?: unknown;
      targetLabel?: unknown;
      message?: unknown;
      sendAt?: unknown;
      repeat?: unknown;
    };
    const targetJid = typeof body.targetJid === 'string' ? body.targetJid.trim() : '';
    const targetLabel = typeof body.targetLabel === 'string' && body.targetLabel.trim() ? body.targetLabel.trim() : targetJid;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const sendAt = typeof body.sendAt === 'string' ? body.sendAt.trim() : '';
    const repeat = body.repeat === 'daily' || body.repeat === 'weekly' ? body.repeat : 'none';
    const parsedTime = Date.parse(sendAt);
    if (!targetJid || !message || !Number.isFinite(parsedTime)) {
      res.status(400).json({ error: 'Provide recipient, message text, and a valid future send time.' });
      return;
    }
    const task: ScheduledTask = {
      id: makeId('sch'),
      targetJid,
      targetLabel,
      message: message.slice(0, 1500),
      sendAt: new Date(parsedTime).toISOString(),
      repeat,
      enabled: true,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    runtime.scheduledTasks = [...runtime.scheduledTasks, task].slice(-100);
    recordAuditEvent(runtime, 'admin', 'dashboard:schedule', `Created scheduled message to ${targetLabel}`);
    saveRuntimeCache(runtime);
    res.json({ ok: true, task, tasks: runtime.scheduledTasks });
  });

  app.patch('/api/bot/schedules/:id', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const taskId = req.params.id;
    const idx = runtime.scheduledTasks.findIndex((t) => t.id === taskId);
    if (idx === -1) {
      res.status(404).json({ error: 'Scheduled task not found.' });
      return;
    }
    const body = (req.body ?? {}) as Partial<ScheduledTask>;
    runtime.scheduledTasks[idx] = {
      ...runtime.scheduledTasks[idx],
      ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      ...(typeof body.message === 'string' && body.message.trim() ? { message: body.message.trim().slice(0, 1500) } : {}),
      ...(typeof body.sendAt === 'string' && Number.isFinite(Date.parse(body.sendAt))
        ? { sendAt: new Date(body.sendAt).toISOString(), status: 'pending' }
        : {}),
    };
    saveRuntimeCache(runtime);
    res.json({ ok: true, task: runtime.scheduledTasks[idx], tasks: runtime.scheduledTasks });
  });

  app.delete('/api/bot/schedules/:id', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    runtime.scheduledTasks = runtime.scheduledTasks.filter((t) => t.id !== req.params.id);
    saveRuntimeCache(runtime);
    res.json({ ok: true, tasks: runtime.scheduledTasks });
  });

  // Local Business Automation: FAQ profile, catalog, bookings & orders
  app.get('/api/bot/business', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    res.json({
      profile: runtime.businessProfile,
      bookings: runtime.bookings,
      orders: runtime.orders,
    });
  });

  app.post('/api/bot/business', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid business profile payload.' });
      return;
    }
    const runtime = getOrCreateRuntime(uid);
    runtime.businessProfile = sanitizeBusinessProfile(req.body, runtime.businessProfile);
    recordAuditEvent(runtime, 'admin', 'dashboard:business', `Updated business profile (${runtime.businessProfile.catalog.length} items, ${runtime.businessProfile.faqs.length} FAQs)`);
    saveRuntimeCache(runtime);
    res.json({
      ok: true,
      profile: runtime.businessProfile,
      bookings: runtime.bookings,
      orders: runtime.orders,
    });
  });

  app.patch('/api/bot/bookings/:id', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const idx = runtime.bookings.findIndex((b) => b.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const body = (req.body ?? {}) as { status?: unknown; notifyCustomer?: unknown };
    const nextStatus = normalizeBookingStatus(body.status);
    if (!nextStatus) {
      res.status(400).json({ error: 'Invalid booking status.' });
      return;
    }
    const prevStatus = runtime.bookings[idx].status;
    runtime.bookings[idx] = {
      ...runtime.bookings[idx],
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    };
    saveRuntimeCache(runtime);

    let customerNotified = false;
    const shouldNotify =
      prevStatus !== nextStatus &&
      body.notifyCustomer !== false &&
      runtime.businessProfile.notifyCustomersOnStatusChange &&
      runtime.status === 'connected' &&
      Boolean(runtime.sock) &&
      Boolean(runtime.bookings[idx].threadKey);
    if (shouldNotify && runtime.sock) {
      const msgText = buildBookingStatusCustomerMessage(runtime.bookings[idx], runtime.businessProfile);
      if (msgText) {
        try {
          const sent = await runtime.sock.sendMessage(runtime.bookings[idx].threadKey, { text: msgText });
          if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
          customerNotified = true;
        } catch {
          // Non-fatal customer update failure
        }
      }
    }
    res.json({ ok: true, booking: runtime.bookings[idx], bookings: runtime.bookings, customerNotified });
  });

  app.delete('/api/bot/bookings/:id', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    runtime.bookings = runtime.bookings.filter((b) => b.id !== req.params.id);
    saveRuntimeCache(runtime);
    res.json({ ok: true, bookings: runtime.bookings });
  });

  app.get('/api/bot/bookings/export', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const csv = buildBookingsCsv(runtime.bookings);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="xcorp-bookings-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  });

  app.patch('/api/bot/orders/:id', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const idx = runtime.orders.findIndex((o) => o.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const body = (req.body ?? {}) as { status?: unknown; notifyCustomer?: unknown };
    const nextStatus = normalizeOrderStatus(body.status);
    if (!nextStatus) {
      res.status(400).json({ error: 'Invalid order status.' });
      return;
    }
    const prevStatus = runtime.orders[idx].status;
    runtime.orders[idx] = {
      ...runtime.orders[idx],
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    };
    saveRuntimeCache(runtime);

    let customerNotified = false;
    const shouldNotify =
      prevStatus !== nextStatus &&
      body.notifyCustomer !== false &&
      runtime.businessProfile.notifyCustomersOnStatusChange &&
      runtime.status === 'connected' &&
      Boolean(runtime.sock) &&
      Boolean(runtime.orders[idx].threadKey);
    if (shouldNotify && runtime.sock) {
      const msgText = buildOrderStatusCustomerMessage(runtime.orders[idx], runtime.businessProfile);
      if (msgText) {
        try {
          const sent = await runtime.sock.sendMessage(runtime.orders[idx].threadKey, { text: msgText });
          if (sent?.key?.id) runtime.sentBotMessageIds.add(sent.key.id);
          customerNotified = true;
        } catch {
          // Non-fatal customer update failure
        }
      }
    }
    res.json({ ok: true, order: runtime.orders[idx], orders: runtime.orders, customerNotified });
  });

  app.delete('/api/bot/orders/:id', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    runtime.orders = runtime.orders.filter((o) => o.id !== req.params.id);
    saveRuntimeCache(runtime);
    res.json({ ok: true, orders: runtime.orders });
  });

  app.get('/api/bot/orders/export', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const csv = buildOrdersCsv(runtime.orders);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="xcorp-orders-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  });

  app.get('/api/bot/voice-mode', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    res.json({ voiceReplyMode: getEffectiveVoiceReplyMode(runtime) });
  });

  app.post('/api/bot/voice-mode', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    const mode = (req.body as { voiceReplyMode?: unknown })?.voiceReplyMode;
    if (mode !== 'off' && mode !== 'voice_notes' && mode !== 'all_dms') {
      res.status(400).json({ error: 'Invalid voiceReplyMode. Use off, voice_notes, or all_dms.' });
      return;
    }
    runtime.voiceReplyMode = mode;
    runtime.config.voiceAutoReplyTts = mode !== 'off';
    saveRuntimeCache(runtime);
    res.json({ ok: true, voiceReplyMode: mode });
  });

  app.get('/api/bot/backup', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    res.json({
      version: 3,
      exportedAt: new Date().toISOString(),
      botName: runtime.config.botName,
      config: runtime.config,
      advancedConfig: runtime.advancedConfig,
      contacts: runtime.contacts,
      groupConfigs: Array.from(runtime.groupConfigs.values()),
      rules: runtime.rules,
      scheduledTasks: runtime.scheduledTasks,
      leaderboard: getLeaderboardForUid(uid, 100),
      businessProfile: runtime.businessProfile,
      bookings: runtime.bookings,
      orders: runtime.orders,
      voiceReplyMode: getEffectiveVoiceReplyMode(runtime),
    });
  });

  app.post('/api/bot/restore', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;
    const runtime = getOrCreateRuntime(uid);
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid X-Corp AI backup file.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    if (!body.config && !body.rules && !body.contacts && !body.groupConfigs && !body.businessProfile) {
      res.status(400).json({ error: 'Invalid X-Corp AI backup file.' });
      return;
    }

    let nextConfig: Partial<BotConfig> | undefined;
    if (body.config !== undefined) {
      const check = validateBotConfigPatch(body.config);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextConfig = check.value;
    }

    let nextAdv: Partial<BotAdvancedConfig> | undefined;
    if (body.advancedConfig !== undefined) {
      const check = validateAdvancedConfigPatch(body.advancedConfig);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextAdv = check.value;
    }

    let nextContacts: ApprovedContact[] | undefined;
    if (body.contacts !== undefined) {
      const check = validateContactsArray(body.contacts);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextContacts = check.value;
    }

    let nextGroups: GroupConfig[] | undefined;
    if (body.groupConfigs !== undefined) {
      const check = validateGroupConfigsArray(body.groupConfigs);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextGroups = check.value;
    }

    let nextRules: ReplyRule[] | undefined;
    if (body.rules !== undefined) {
      const check = validateRulesArray(body.rules);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextRules = check.value;
    }

    let nextTasks: ScheduledTask[] | undefined;
    if (body.scheduledTasks !== undefined) {
      const check = validateScheduledTasksArray(body.scheduledTasks);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextTasks = check.value;
    }

    let nextLeaderboard: LeaderboardEntry[] | undefined;
    if (body.leaderboard !== undefined) {
      const check = validateLeaderboardArray(body.leaderboard);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextLeaderboard = check.value;
    }

    if (nextConfig) {
      runtime.config = { ...defaultRuntimeConfig(), ...runtime.config, ...nextConfig };
    }
    if (nextAdv) {
      const defAdv = defaultAdvancedRuntimeConfig();
      runtime.advancedConfig = {
        ...defAdv,
        ...nextAdv,
        capabilityToggles: { ...defAdv.capabilityToggles, ...(nextAdv.capabilityToggles ?? {}) },
        loggingSettings: { ...defAdv.loggingSettings, ...(nextAdv.loggingSettings ?? {}) },
        privacySettings: { ...defAdv.privacySettings, ...(nextAdv.privacySettings ?? {}) },
      };
    }
    if (nextContacts) runtime.contacts = nextContacts;
    if (nextGroups) {
      const map = new Map<string, GroupConfig>();
      for (const g of nextGroups) {
        map.set(g.groupJid, g);
      }
      runtime.groupConfigs = map;
    }
    if (nextRules) runtime.rules = nextRules;
    if (nextTasks) runtime.scheduledTasks = nextTasks;
    if (nextLeaderboard) loadLeaderboardForUid(uid, nextLeaderboard);
    if (body.businessProfile && isPlainObject(body.businessProfile)) {
      runtime.businessProfile = sanitizeBusinessProfile(body.businessProfile, runtime.businessProfile);
    }
    if (Array.isArray(body.bookings)) {
      runtime.bookings = sanitizeBookingsArray(body.bookings);
    }
    if (Array.isArray(body.orders)) {
      runtime.orders = sanitizeOrdersArray(body.orders);
    }
    if (body.voiceReplyMode === 'off' || body.voiceReplyMode === 'voice_notes' || body.voiceReplyMode === 'all_dms') {
      runtime.voiceReplyMode = body.voiceReplyMode;
    }

    recordAuditEvent(runtime, 'admin', 'dashboard:restore', 'Restored X-Corp AI configuration & business data from JSON backup');
    saveRuntimeCache(runtime);
    res.json({
      ok: true,
      config: runtime.config,
      advancedConfig: runtime.advancedConfig,
      contacts: runtime.contacts,
      groupConfigs: Array.from(runtime.groupConfigs.values()),
      rules: runtime.rules,
      scheduledTasks: runtime.scheduledTasks,
      businessProfile: runtime.businessProfile,
      bookings: runtime.bookings,
      orders: runtime.orders,
      voiceReplyMode: getEffectiveVoiceReplyMode(runtime),
    });
  });

  // Preview an AI voice choice inside the dashboard
  app.post('/api/bot/voice-preview', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as { voice?: unknown; lang?: unknown; text?: unknown };
    const voice = typeof body.voice === 'string' ? body.voice.trim() : runtime.config.ttsVoice || DEFAULT_AI_VOICE_ID;
    const lang = typeof body.lang === 'string' ? body.lang.trim() : runtime.config.ttsLanguage || 'en';
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 180) : undefined;

    try {
      const preview = await synthesizeVoicePreview(
        voice,
        lang,
        process.env.GEMINI_API_KEY?.trim() ? audioAi : null,
        text
      );
      res.json({ ok: true, ...preview });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate voice preview.';
      res.status(500).json({ error: message });
    }
  });

  // Evaluate bot reply / menu command directly from Chats screen
  app.post('/api/reply', async (req, res) => {
    const uid = await requireFirebaseAuth(req, res);
    if (!uid) return;

    const runtime = getOrCreateRuntime(uid);
    const body = (req.body ?? {}) as { contact?: unknown; phone?: unknown; message?: unknown };
    const contact = typeof body.contact === 'string' ? body.contact.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : undefined;
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (!contact || !message) {
      res.status(400).json({ error: 'Contact and message are required.' });
      return;
    }

    const result = await generateAutoReplyForRuntime(runtime, {
      contactName: contact,
      phone,
      message,
      isGroup: false,
      source: 'app',
      ctx: { sock: runtime.sock, threadKey: contact, isOwnerSender: true },
    });

    if (result.error) {
      res.status(502).json({ error: result.error, latencyMs: result.latencyMs });
      return;
    }

    const nowIso = new Date().toISOString();
    res.json({
      reply: result.reply ?? '',
      skipped: result.skipped,
      reason: result.reason,
      engine: result.engine,
      latencyMs: result.latencyMs,
      incomingMessage: {
        id: makeId('msg'),
        role: 'contact',
        text: message,
        timestamp: nowIso,
      },
      replyMessage: result.reply
        ? {
            id: makeId('msg'),
            role: 'bot',
            text: result.reply,
            timestamp: new Date().toISOString(),
            engine: result.engine,
            latencyMs: result.latencyMs,
            status: 'sent',
          }
        : undefined,
      logEntry: {
        id: makeId('log'),
        timestamp: nowIso,
        source: 'app',
        contact,
        ...(phone ? { phone: normalizePhone(phone) } : {}),
        incomingMessage: message,
        reply: result.reply,
        status: result.status,
        reason: result.reason,
        engine: result.engine,
        latencyMs: result.latencyMs,
      },
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: { server: httpServer },
        forwardConsole: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('[Express Error]:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error' });
      }
    }
  );

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`X-Corp AI server running on http://0.0.0.0:${port}`);

    const resumeRegisteredSessions = () => {
      try {
        const entries = fs.readdirSync(WA_SESSIONS_DIR, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const uid = entry.name;
          const sessionDir = path.join(WA_SESSIONS_DIR, uid);
          if (hasSavedSessionFiles(sessionDir).registered) {
            const rt = getOrCreateRuntime(uid);
            loadRuntimeCache(rt);
            if ((rt.status === 'disconnected' || rt.status === 'error') && !rt.manualDisconnect && !rt.reconnectTimer) {
              startWhatsAppSocket(rt).catch((err) => {
                rt.status = 'error';
                rt.errorMessage = err instanceof Error ? err.message : 'Auto-resume failed';
              });
            }
          }
        }
      } catch {
        // No saved sessions yet
      }
    };

    resumeRegisteredSessions();
    setInterval(resumeRegisteredSessions, 30000);

    // Persisted Scheduled Messages runner (checks every 15 seconds)
    setInterval(async () => {
      const now = Date.now();
      for (const runtime of userRuntimes.values()) {
        if (!runtime.sock || runtime.status !== 'connected' || runtime.scheduledTasks.length === 0) continue;
        let dirty = false;
        for (const task of runtime.scheduledTasks) {
          if (!task.enabled || task.status !== 'pending') continue;
          const dueAt = Date.parse(task.sendAt);
          if (!Number.isFinite(dueAt) || dueAt > now) continue;
          try {
            const preferGroup = task.targetJid.endsWith('@g.us');
            const sendRes = await sendWhatsAppMessageAction(
              runtime,
              runtime.sock,
              task.targetJid,
              task.message,
              { preferGroup }
            );
            task.lastRunAt = new Date().toISOString();
            if (sendRes.ok) {
              if (task.repeat === 'daily') {
                task.sendAt = new Date(dueAt + 86400000).toISOString();
                task.status = 'pending';
              } else if (task.repeat === 'weekly') {
                task.sendAt = new Date(dueAt + 7 * 86400000).toISOString();
                task.status = 'pending';
              } else {
                task.status = 'sent';
                task.enabled = false;
              }
              task.lastError = undefined;
              recordAuditEvent(runtime, 'automation', 'scheduler', `Sent scheduled message to ${task.targetLabel}`);
            } else {
              task.status = 'failed';
              task.lastError = sendRes.summary;
              recordRuntimeError(runtime, 'scheduler', sendRes.summary);
            }
            dirty = true;
          } catch (err) {
            task.status = 'failed';
            task.lastError = err instanceof Error ? err.message : 'Scheduled delivery failed';
            dirty = true;
          }
        }
        if (dirty) saveRuntimeCache(runtime);
      }
    }, 15000);

    // Premium 3-day expiry warning, daily renewal countdown & queued WhatsApp payment alerts (checks every 60 seconds)
    setInterval(async () => {
      await flushPendingAdminPaymentAlerts();
      for (const runtime of userRuntimes.values()) {
        if (runtime.sock && runtime.status === 'connected') {
          await processPremiumNotificationsForRuntime(runtime);
        }
      }
    }, 60_000);

    prewarmReactionGifs();
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
