import {
  collection,
  deleteDoc,
  doc,
  enableNetwork,
  getDoc,
  getDocFromCache,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type DocumentReference,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  ActivityLogEntry,
  AiModelChoice,
  ApprovedContact,
  BotAdvancedConfig,
  BotConfig,
  ChatMessage,
  CommandPermission,
  ConversationThread,
  EmojiLevel,
  GifProvider,
  GroupConfig,
  PendingWhatsAppEvent,
  PersonalityStyle,
  PaymentProofDoc,
  PaymentProofStatus,
  ReplyRule,
  ResponseLength,
  VaultItem,
} from '../types/bot';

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

const VALID_RESPONSE_LENGTHS = new Set<ResponseLength>(['short', 'balanced', 'detailed']);
const VALID_EMOJI_LEVELS = new Set<EmojiLevel>(['minimal', 'balanced', 'rich']);
const VALID_GIF_PROVIDERS = new Set<GifProvider>(['auto', 'otakugifs', 'waifu', 'tenor', 'giphy']);
const VALID_AI_MODELS = new Set<AiModelChoice>([
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-4-hydrogen',
]);
const VALID_LOG_ENGINES = new Set<ActivityLogEntry['engine']>([
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'instant-rule',
  'bot-menu',
  'policy',
  'manual',
]);

export function createDefaultBotConfig(): BotConfig {
  return {
    automationEnabled: true,
    enforceServerAllowlist: false,
    tone: 'casual',
    botName: 'X-Corp AI',
    systemPrompt:
      'You are X-Corp AI, created by Temidayo Ayomide Odunayo, replying to WhatsApp messages on behalf of the account owner. Be natural, helpful, and strictly accurate — double-check facts, math, and context, and never invent promises or facts you do not know.',
    maxWords: 45,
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
    unansweredReplyDelayMin: 5,
    aiModel: 'gemini-3.5-flash-lite',
    aiTemperature: 0.7,
    reactionsEnabled: true,
    reactionPrefix: '.',
    gifProvider: 'auto',
    defaultLanguage: 'auto',
    voiceAutoTranscribe: true,
    voiceAutoReplyTts: false,
    ttsLanguage: 'en',
    ttsVoice: 'Kore',
    quietHoursEnabled: false,
    quietHoursStart: '23:00',
    quietHoursEnd: '07:00',
    quietHoursTimezoneOffset: 1,
    autoGreetingEnabled: false,
    autoGreetingText:
      'Hi! Thanks for reaching out. Your message has been received and X-Corp AI is assisting right away.',
    duplicateWindowSec: 20,
  };
}

export function createDefaultAdvancedConfig(): BotAdvancedConfig {
  return {
    disabledCommands: [],
    disabledReactions: [],
    commandPermissions: {},
    commandAliases: {
      hi: 'menu',
      lb: 'leaderboard',
      scores: 'leaderboard',
      stopgame: 'cancelgame',
    },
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

export function truncateUtf8(str: string, maxBytes: number): string {
  if (!str) return '';
  const encoder = new TextEncoder();
  const bytes = encoder.encode(str);
  if (bytes.length <= maxBytes) return str;
  const decoder = new TextDecoder('utf-8');
  return decoder.decode(bytes.slice(0, maxBytes)).replace(/\uFFFD+$/, '');
}

export function makeDocId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function sanitizeThreadId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 100);
  return cleaned || `thread_${Date.now().toString(36)}`;
}

export function sanitizeGroupId(groupJid: string): string {
  const cleaned = groupJid.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 120);
  return cleaned || `grp_${Date.now().toString(36)}`;
}

const inFlightEnsure = new Map<string, Promise<void>>();

const ALLOWED_BOT_SETTINGS_KEYS = new Set([
  'ownerUid',
  'automationEnabled',
  'enforceServerAllowlist',
  'tone',
  'botName',
  'systemPrompt',
  'maxWords',
  'appendAutoTag',
  'autoTagText',
  'useConversationMemory',
  'ignoreGroupPattern',
  'menuEnabled',
  'menuPrefix',
  'autoReplyPrivateChats',
  'autoReplyGroups',
  'botMode',
  'antiDeleteEnabled',
  'antiViewOnceEnabled',
  'forwardRecoveredToSelf',
  'autoSaveMedia',
  'autoViewStatus',
  'autoReactStatus',
  'statusReactEmoji',
  'pauseUntil',
  'personalityStyle',
  'responseLength',
  'emojiLevel',
  'replyDelayMs',
  'unansweredReplyDelayMin',
  'aiModel',
  'aiTemperature',
  'reactionsEnabled',
  'reactionPrefix',
  'gifProvider',
  'defaultLanguage',
  'voiceAutoTranscribe',
  'voiceAutoReplyTts',
  'ttsLanguage',
  'ttsVoice',
  'quietHoursEnabled',
  'quietHoursStart',
  'quietHoursEnd',
  'quietHoursTimezoneOffset',
  'autoGreetingEnabled',
  'autoGreetingText',
  'duplicateWindowSec',
  'updatedAt',
]);

const ALLOWED_ADVANCED_SETTINGS_KEYS = new Set([
  'ownerUid',
  'disabledCommands',
  'disabledReactions',
  'commandPermissions',
  'commandAliases',
  'customCommandDescriptions',
  'capabilityToggles',
  'loggingSettings',
  'privacySettings',
  'updatedAt',
]);

const ALLOWED_CONTACT_KEYS = new Set([
  'ownerUid',
  'name',
  'phone',
  'relationship',
  'customInstruction',
  'enabled',
  'blocked',
  'personality',
  'language',
  'replyDelayMs',
  'maxWords',
  'messageCount',
  'lastActiveAt',
  'createdAt',
  'updatedAt',
]);

const ALLOWED_GROUP_KEYS = new Set([
  'ownerUid',
  'groupJid',
  'subject',
  'status',
  'enabled',
  'replyTrigger',
  'personality',
  'language',
  'groupRules',
  'customInstruction',
  'welcomeEnabled',
  'welcomeMessage',
  'goodbyeEnabled',
  'goodbyeMessage',
  'antiSpamEnabled',
  'antiLinkEnabled',
  'messageCount',
  'replyCount',
  'lastActiveAt',
  'createdAt',
  'updatedAt',
]);

const ALLOWED_RULE_KEYS = new Set([
  'ownerUid',
  'name',
  'keywords',
  'matchType',
  'responseTemplate',
  'mode',
  'enabled',
  'createdAt',
  'updatedAt',
]);

const ALLOWED_THREAD_KEYS = new Set([
  'ownerUid',
  'contactName',
  'phone',
  'lastMessage',
  'lastTimestamp',
  'messages',
  'updatedAt',
]);

const VALID_TONES = new Set(['casual', 'professional', 'busy', 'concise', 'custom']);
const VALID_GROUP_STATUSES = new Set(['allowed', 'excluded', 'default']);
const VALID_REPLY_TRIGGERS = new Set(['all', 'mention', 'quote', 'ignore']);
const VALID_VAULT_KINDS = new Set<VaultItem['kind']>(['deleted', 'view_once', 'media']);
const VALID_VAULT_MEDIA_TYPES = new Set<VaultItem['mediaType']>([
  'text',
  'image',
  'video',
  'audio',
  'sticker',
  'document',
]);
const VALID_CHAT_MSG_STATUSES = new Set(['sent', 'delivered', 'skipped', 'error']);
const DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function isValidDocId(id: string): boolean {
  return typeof id === 'string' && DOC_ID_RE.test(id);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isTimestampLike(v: unknown): boolean {
  return (
    v !== null &&
    typeof v === 'object' &&
    typeof (v as { toMillis?: unknown }).toMillis === 'function'
  );
}

function isIntInRange(v: unknown, min: number, max: number): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function isStrInRange(v: unknown, min: number, max: number): boolean {
  return typeof v === 'string' && v.length >= min && v.length <= max;
}

function isValidExistingBotDoc(data: Record<string, unknown>, uid: string): boolean {
  const keys = Object.keys(data);
  if (keys.some((k) => !ALLOWED_BOT_SETTINGS_KEYS.has(k))) return false;
  if (data.ownerUid !== uid) return false;
  const required = [
    'ownerUid',
    'automationEnabled',
    'enforceServerAllowlist',
    'tone',
    'botName',
    'systemPrompt',
    'maxWords',
    'appendAutoTag',
    'autoTagText',
    'useConversationMemory',
    'ignoreGroupPattern',
    'menuEnabled',
    'menuPrefix',
    'autoReplyPrivateChats',
    'autoReplyGroups',
    'updatedAt',
  ];
  if (!required.every((k) => k in data)) return false;
  if (typeof data.automationEnabled !== 'boolean') return false;
  if (typeof data.enforceServerAllowlist !== 'boolean') return false;
  if (typeof data.tone !== 'string' || !VALID_TONES.has(data.tone)) return false;
  if (!isStrInRange(data.botName, 1, 60)) return false;
  if (!isStrInRange(data.systemPrompt, 0, 2000)) return false;
  if (!isIntInRange(data.maxWords, 8, 300)) return false;
  if (typeof data.appendAutoTag !== 'boolean') return false;
  if (!isStrInRange(data.autoTagText, 0, 40)) return false;
  if (typeof data.useConversationMemory !== 'boolean') return false;
  if (typeof data.ignoreGroupPattern !== 'boolean') return false;
  if (typeof data.menuEnabled !== 'boolean') return false;
  if (!isStrInRange(data.menuPrefix, 1, 4)) return false;
  if (typeof data.autoReplyPrivateChats !== 'boolean') return false;
  if (typeof data.autoReplyGroups !== 'boolean') return false;
  if ('botMode' in data && data.botMode !== 'public' && data.botMode !== 'private') return false;
  if ('antiDeleteEnabled' in data && typeof data.antiDeleteEnabled !== 'boolean') return false;
  if ('antiViewOnceEnabled' in data && typeof data.antiViewOnceEnabled !== 'boolean') return false;
  if ('forwardRecoveredToSelf' in data && typeof data.forwardRecoveredToSelf !== 'boolean') return false;
  if ('autoSaveMedia' in data && typeof data.autoSaveMedia !== 'boolean') return false;
  if ('autoViewStatus' in data && typeof data.autoViewStatus !== 'boolean') return false;
  if ('autoReactStatus' in data && typeof data.autoReactStatus !== 'boolean') return false;
  if ('statusReactEmoji' in data && !isStrInRange(data.statusReactEmoji, 0, 16)) return false;
  if ('pauseUntil' in data && data.pauseUntil !== null && !isStrInRange(data.pauseUntil, 0, 64)) {
    return false;
  }
  if (
    'personalityStyle' in data &&
    !VALID_PERSONALITY_STYLES.has(data.personalityStyle as PersonalityStyle)
  ) {
    return false;
  }
  if (
    'responseLength' in data &&
    !VALID_RESPONSE_LENGTHS.has(data.responseLength as ResponseLength)
  ) {
    return false;
  }
  if ('emojiLevel' in data && !VALID_EMOJI_LEVELS.has(data.emojiLevel as EmojiLevel)) return false;
  if ('replyDelayMs' in data && !isIntInRange(data.replyDelayMs, 0, 15000)) return false;
  if ('unansweredReplyDelayMin' in data && !isIntInRange(data.unansweredReplyDelayMin, 0, 60)) {
    return false;
  }
  if ('aiModel' in data && !VALID_AI_MODELS.has(data.aiModel as AiModelChoice)) return false;
  if (
    'aiTemperature' in data &&
    (typeof data.aiTemperature !== 'number' ||
      !Number.isFinite(data.aiTemperature) ||
      data.aiTemperature < 0 ||
      data.aiTemperature > 1)
  ) {
    return false;
  }
  if ('reactionsEnabled' in data && typeof data.reactionsEnabled !== 'boolean') return false;
  if ('reactionPrefix' in data && !isStrInRange(data.reactionPrefix, 1, 4)) return false;
  if ('gifProvider' in data && !VALID_GIF_PROVIDERS.has(data.gifProvider as GifProvider)) {
    return false;
  }
  if ('defaultLanguage' in data && !isStrInRange(data.defaultLanguage, 0, 32)) return false;
  if ('voiceAutoTranscribe' in data && typeof data.voiceAutoTranscribe !== 'boolean') return false;
  if ('voiceAutoReplyTts' in data && typeof data.voiceAutoReplyTts !== 'boolean') return false;
  if ('ttsLanguage' in data && !isStrInRange(data.ttsLanguage, 0, 16)) return false;
  if ('ttsVoice' in data && !isStrInRange(data.ttsVoice, 0, 24)) return false;
  if ('quietHoursEnabled' in data && typeof data.quietHoursEnabled !== 'boolean') return false;
  if ('quietHoursStart' in data && !isStrInRange(data.quietHoursStart, 0, 8)) return false;
  if ('quietHoursEnd' in data && !isStrInRange(data.quietHoursEnd, 0, 8)) return false;
  if ('quietHoursTimezoneOffset' in data && !isIntInRange(data.quietHoursTimezoneOffset, -12, 14)) {
    return false;
  }
  if ('autoGreetingEnabled' in data && typeof data.autoGreetingEnabled !== 'boolean') return false;
  if ('autoGreetingText' in data && !isStrInRange(data.autoGreetingText, 0, 500)) return false;
  if ('duplicateWindowSec' in data && !isIntInRange(data.duplicateWindowSec, 0, 300)) return false;
  return isTimestampLike(data.updatedAt);
}

function isValidExistingAdvancedDoc(data: Record<string, unknown>, uid: string): boolean {
  if (Object.keys(data).some((k) => !ALLOWED_ADVANCED_SETTINGS_KEYS.has(k))) return false;
  if (data.ownerUid !== uid) return false;
  if (!Array.isArray(data.disabledCommands) || data.disabledCommands.length > 200) return false;
  if (!Array.isArray(data.disabledReactions) || data.disabledReactions.length > 100) return false;
  if (!isPlainObject(data.commandPermissions) || Object.keys(data.commandPermissions).length > 200) {
    return false;
  }
  if (
    'commandAliases' in data &&
    (!isPlainObject(data.commandAliases) || Object.keys(data.commandAliases).length > 100)
  ) {
    return false;
  }
  if (
    'customCommandDescriptions' in data &&
    (!isPlainObject(data.customCommandDescriptions) ||
      Object.keys(data.customCommandDescriptions).length > 100)
  ) {
    return false;
  }
  if (!isPlainObject(data.capabilityToggles) || Object.keys(data.capabilityToggles).length > 60) {
    return false;
  }
  if (!isPlainObject(data.loggingSettings) || Object.keys(data.loggingSettings).length > 20) {
    return false;
  }
  if (!isPlainObject(data.privacySettings) || Object.keys(data.privacySettings).length > 20) {
    return false;
  }
  return isTimestampLike(data.updatedAt);
}

function isValidExistingContactDoc(data: Record<string, unknown>, uid: string): boolean {
  if (Object.keys(data).some((k) => !ALLOWED_CONTACT_KEYS.has(k))) return false;
  if (data.ownerUid !== uid) return false;
  if (!isTimestampLike(data.createdAt) || !isTimestampLike(data.updatedAt)) return false;
  if (!isStrInRange(data.name, 1, 100)) return false;
  if ('phone' in data && !isStrInRange(data.phone, 0, 30)) return false;
  if (!isStrInRange(data.relationship, 1, 60)) return false;
  if (!isStrInRange(data.customInstruction, 0, 500)) return false;
  if (typeof data.enabled !== 'boolean') return false;
  if ('blocked' in data && typeof data.blocked !== 'boolean') return false;
  if ('personality' in data && !isStrInRange(data.personality, 0, 32)) return false;
  if ('language' in data && !isStrInRange(data.language, 0, 32)) return false;
  if ('replyDelayMs' in data && !isIntInRange(data.replyDelayMs, 0, 15000)) return false;
  if ('maxWords' in data && !isIntInRange(data.maxWords, 8, 300)) return false;
  if (!isIntInRange(data.messageCount, 0, 1000000)) return false;
  if ('lastActiveAt' in data && !isStrInRange(data.lastActiveAt, 0, 64)) return false;
  return true;
}

function isValidExistingGroupDoc(data: Record<string, unknown>, uid: string): boolean {
  if (Object.keys(data).some((k) => !ALLOWED_GROUP_KEYS.has(k))) return false;
  if (data.ownerUid !== uid) return false;
  if (!isTimestampLike(data.createdAt) || !isTimestampLike(data.updatedAt)) return false;
  if (!isStrInRange(data.groupJid, 5, 120)) return false;
  if (!isStrInRange(data.subject, 1, 120)) return false;
  if (typeof data.status !== 'string' || !VALID_GROUP_STATUSES.has(data.status)) return false;
  if (typeof data.enabled !== 'boolean') return false;
  if (typeof data.replyTrigger !== 'string' || !VALID_REPLY_TRIGGERS.has(data.replyTrigger)) {
    return false;
  }
  if ('personality' in data && !isStrInRange(data.personality, 0, 32)) return false;
  if ('language' in data && !isStrInRange(data.language, 0, 32)) return false;
  if ('groupRules' in data && !isStrInRange(data.groupRules, 0, 1000)) return false;
  if (!isStrInRange(data.customInstruction, 0, 500)) return false;
  if (typeof data.welcomeEnabled !== 'boolean') return false;
  if (!isStrInRange(data.welcomeMessage, 0, 500)) return false;
  if (typeof data.goodbyeEnabled !== 'boolean') return false;
  if (!isStrInRange(data.goodbyeMessage, 0, 500)) return false;
  if (typeof data.antiSpamEnabled !== 'boolean') return false;
  if (typeof data.antiLinkEnabled !== 'boolean') return false;
  if (!isIntInRange(data.messageCount, 0, 10000000)) return false;
  if (!isIntInRange(data.replyCount, 0, 10000000)) return false;
  if ('lastActiveAt' in data && !isStrInRange(data.lastActiveAt, 0, 64)) return false;
  return true;
}

function isValidExistingRuleDoc(data: Record<string, unknown>, uid: string): boolean {
  if (Object.keys(data).some((k) => !ALLOWED_RULE_KEYS.has(k))) return false;
  if (data.ownerUid !== uid) return false;
  if (!isTimestampLike(data.createdAt) || !isTimestampLike(data.updatedAt)) return false;
  if (!isStrInRange(data.name, 1, 100)) return false;
  if (!Array.isArray(data.keywords) || data.keywords.length < 1 || data.keywords.length > 25) {
    return false;
  }
  if (!isStrInRange(data.keywords[0], 1, 60)) return false;
  if (data.matchType !== 'contains' && data.matchType !== 'exact') return false;
  if (!isStrInRange(data.responseTemplate, 1, 1000)) return false;
  if (data.mode !== 'instant' && data.mode !== 'ai_hint') return false;
  return typeof data.enabled === 'boolean';
}

function isValidExistingThreadDoc(data: Record<string, unknown>, uid: string): boolean {
  if (Object.keys(data).some((k) => !ALLOWED_THREAD_KEYS.has(k))) return false;
  if (data.ownerUid !== uid) return false;
  if (!isTimestampLike(data.updatedAt)) return false;
  if (!isStrInRange(data.contactName, 1, 120)) return false;
  if ('phone' in data && !isStrInRange(data.phone, 0, 40)) return false;
  if (!isStrInRange(data.lastMessage, 0, 1000)) return false;
  if (!isStrInRange(data.lastTimestamp, 0, 64)) return false;
  if (!Array.isArray(data.messages) || data.messages.length > 40) return false;
  if (data.messages.length > 0 && !isPlainObject(data.messages[0])) return false;
  return true;
}

function sanitizeBotConfigPayload(uid: string, raw: Partial<BotConfig>): Record<string, unknown> {
  const tone = raw.tone && VALID_TONES.has(raw.tone) ? raw.tone : 'casual';
  const personalityStyle =
    raw.personalityStyle && VALID_PERSONALITY_STYLES.has(raw.personalityStyle)
      ? raw.personalityStyle
      : 'friendly';
  const responseLength =
    raw.responseLength && VALID_RESPONSE_LENGTHS.has(raw.responseLength)
      ? raw.responseLength
      : 'balanced';
  const emojiLevel =
    raw.emojiLevel && VALID_EMOJI_LEVELS.has(raw.emojiLevel) ? raw.emojiLevel : 'balanced';
  const gifProvider =
    raw.gifProvider && VALID_GIF_PROVIDERS.has(raw.gifProvider) ? raw.gifProvider : 'auto';
  const aiModel = raw.aiModel && VALID_AI_MODELS.has(raw.aiModel) ? raw.aiModel : 'gemini-3.5-flash-lite';
  const rawTemp = Number(raw.aiTemperature);
  const aiTemperature = Number.isFinite(rawTemp)
    ? Math.max(0, Math.min(1, Math.round(rawTemp * 100) / 100))
    : 0.7;
  const rawDelay = Number(raw.replyDelayMs);
  const replyDelayMs = Number.isFinite(rawDelay)
    ? Math.max(0, Math.min(15000, Math.round(rawDelay)))
    : 600;
  const rawUnansweredDelay = Number(raw.unansweredReplyDelayMin);
  const unansweredReplyDelayMin = Number.isFinite(rawUnansweredDelay)
    ? Math.max(0, Math.min(60, Math.round(rawUnansweredDelay)))
    : 5;
  const rawTz = Number(raw.quietHoursTimezoneOffset);
  const quietHoursTimezoneOffset = Number.isFinite(rawTz)
    ? Math.max(-12, Math.min(14, Math.round(rawTz)))
    : 1;
  const rawDupWin = Number(raw.duplicateWindowSec);
  const duplicateWindowSec = Number.isFinite(rawDupWin)
    ? Math.max(0, Math.min(300, Math.round(rawDupWin)))
    : 20;

  return {
    ownerUid: uid,
    automationEnabled: Boolean(raw.automationEnabled ?? true),
    enforceServerAllowlist: Boolean(raw.enforceServerAllowlist ?? false),
    tone,
    botName: truncateUtf8(raw.botName?.trim() || 'X-Corp AI', 60),
    systemPrompt: truncateUtf8(raw.systemPrompt ?? '', 2000),
    maxWords: Math.max(8, Math.min(300, Math.round(Number(raw.maxWords) || 45))),
    appendAutoTag: Boolean(raw.appendAutoTag ?? false),
    autoTagText: truncateUtf8(raw.autoTagText ?? '', 40),
    useConversationMemory: Boolean(raw.useConversationMemory ?? true),
    ignoreGroupPattern: Boolean(raw.ignoreGroupPattern ?? true),
    menuEnabled: Boolean(raw.menuEnabled ?? true),
    menuPrefix: truncateUtf8(raw.menuPrefix?.trim() || '!', 4),
    autoReplyPrivateChats: Boolean(raw.autoReplyPrivateChats ?? true),
    autoReplyGroups: Boolean(raw.autoReplyGroups ?? false),
    botMode: raw.botMode === 'private' ? 'private' : 'public',
    antiDeleteEnabled: Boolean(raw.antiDeleteEnabled ?? false),
    antiViewOnceEnabled: Boolean(raw.antiViewOnceEnabled ?? false),
    forwardRecoveredToSelf: Boolean(raw.forwardRecoveredToSelf ?? false),
    autoSaveMedia: Boolean(raw.autoSaveMedia ?? false),
    autoViewStatus: Boolean(raw.autoViewStatus ?? false),
    autoReactStatus: Boolean(raw.autoReactStatus ?? false),
    statusReactEmoji: truncateUtf8(raw.statusReactEmoji?.trim() || '❤️', 16),
    pauseUntil:
      typeof raw.pauseUntil === 'string' && raw.pauseUntil.trim()
        ? truncateUtf8(raw.pauseUntil.trim(), 64)
        : null,
    personalityStyle,
    responseLength,
    emojiLevel,
    replyDelayMs,
    unansweredReplyDelayMin,
    aiModel,
    aiTemperature,
    reactionsEnabled: Boolean(raw.reactionsEnabled ?? true),
    reactionPrefix: truncateUtf8(raw.reactionPrefix?.trim() || '.', 4),
    gifProvider,
    defaultLanguage: truncateUtf8(raw.defaultLanguage?.trim() || 'auto', 32),
    voiceAutoTranscribe: Boolean(raw.voiceAutoTranscribe ?? true),
    voiceAutoReplyTts: Boolean(raw.voiceAutoReplyTts ?? false),
    ttsLanguage: truncateUtf8(raw.ttsLanguage?.trim() || 'en', 16),
    ttsVoice: truncateUtf8(raw.ttsVoice?.trim() || 'Kore', 24),
    quietHoursEnabled: Boolean(raw.quietHoursEnabled ?? false),
    quietHoursStart: truncateUtf8(raw.quietHoursStart?.trim() || '23:00', 8),
    quietHoursEnd: truncateUtf8(raw.quietHoursEnd?.trim() || '07:00', 8),
    quietHoursTimezoneOffset,
    autoGreetingEnabled: Boolean(raw.autoGreetingEnabled ?? false),
    autoGreetingText: truncateUtf8(
      raw.autoGreetingText ??
        'Hi! Thanks for reaching out. Your message has been received and X-Corp AI is assisting right away.',
      500
    ),
    duplicateWindowSec,
    updatedAt: serverTimestamp(),
  };
}

function sanitizeAdvancedConfigPayload(
  uid: string,
  raw: Partial<BotAdvancedConfig>
): Record<string, unknown> {
  const defaults = createDefaultAdvancedConfig();
  const disabledCommands = Array.from(
    new Set(
      (Array.isArray(raw.disabledCommands) ? raw.disabledCommands : defaults.disabledCommands)
        .map((c) => String(c).trim().toLowerCase().slice(0, 40))
        .filter(Boolean)
    )
  ).slice(0, 200);

  const disabledReactions = Array.from(
    new Set(
      (Array.isArray(raw.disabledReactions) ? raw.disabledReactions : defaults.disabledReactions)
        .map((r) => String(r).trim().toLowerCase().slice(0, 32))
        .filter(Boolean)
    )
  ).slice(0, 100);

  const commandPermissions: Record<string, CommandPermission> = {};
  if (raw.commandPermissions && typeof raw.commandPermissions === 'object') {
    for (const [k, v] of Object.entries(raw.commandPermissions).slice(0, 200)) {
      const key = k.trim().toLowerCase().slice(0, 40);
      if (!key) continue;
      if (v === 'everyone' || v === 'admin' || v === 'owner') {
        commandPermissions[key] = v;
      }
    }
  }

  const commandAliases: Record<string, string> = {};
  const rawAliases =
    raw.commandAliases && typeof raw.commandAliases === 'object'
      ? raw.commandAliases
      : defaults.commandAliases || {};
  for (const [k, v] of Object.entries(rawAliases).slice(0, 100)) {
    const alias = k.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24);
    const target = String(v).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
    if (alias && target && alias !== target) {
      commandAliases[alias] = target;
    }
  }

  const customCommandDescriptions: Record<string, string> = {};
  const rawDescs =
    raw.customCommandDescriptions && typeof raw.customCommandDescriptions === 'object'
      ? raw.customCommandDescriptions
      : {};
  for (const [k, v] of Object.entries(rawDescs).slice(0, 100)) {
    const cmd = k.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
    const desc = truncateUtf8(String(v).trim(), 160);
    if (cmd && desc) {
      customCommandDescriptions[cmd] = desc;
    }
  }

  const capabilityToggles: Record<string, boolean> = { ...defaults.capabilityToggles };
  if (raw.capabilityToggles && typeof raw.capabilityToggles === 'object') {
    for (const [k, v] of Object.entries(raw.capabilityToggles).slice(0, 60)) {
      const key = k.trim().slice(0, 48);
      if (key) capabilityToggles[key] = Boolean(v);
    }
  }

  return {
    ownerUid: uid,
    disabledCommands,
    disabledReactions,
    commandPermissions,
    commandAliases,
    customCommandDescriptions,
    capabilityToggles,
    loggingSettings: {
      saveIncomingLogs: Boolean(raw.loggingSettings?.saveIncomingLogs ?? defaults.loggingSettings.saveIncomingLogs),
      saveSkippedLogs: Boolean(raw.loggingSettings?.saveSkippedLogs ?? defaults.loggingSettings.saveSkippedLogs),
      saveMediaPreviews: Boolean(raw.loggingSettings?.saveMediaPreviews ?? defaults.loggingSettings.saveMediaPreviews),
      maskSensitivePhones: Boolean(
        raw.loggingSettings?.maskSensitivePhones ?? defaults.loggingSettings.maskSensitivePhones
      ),
    },
    privacySettings: {
      ignoreUnknownContacts: Boolean(
        raw.privacySettings?.ignoreUnknownContacts ?? defaults.privacySettings.ignoreUnknownContacts
      ),
      neverReplyToBots: Boolean(
        raw.privacySettings?.neverReplyToBots ?? defaults.privacySettings.neverReplyToBots
      ),
      stealthTyping: Boolean(raw.privacySettings?.stealthTyping ?? defaults.privacySettings.stealthTyping),
      autoReadMessages: Boolean(
        raw.privacySettings?.autoReadMessages ?? defaults.privacySettings.autoReadMessages
      ),
    },
    updatedAt: serverTimestamp(),
  };
}

export function isTransientOfflineError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code).toLowerCase() : '';
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('document from cache') ||
    msg.includes('failed to get document because the client is offline')
  );
}

async function getDocResilient(ref: DocumentReference) {
  try {
    return await getDoc(ref);
  } catch (err) {
    if (!isTransientOfflineError(err)) throw err;
    await enableNetwork(db).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 650));
    try {
      return await getDoc(ref);
    } catch (retryErr) {
      if (!isTransientOfflineError(retryErr)) throw retryErr;
      return await getDocFromCache(ref);
    }
  }
}

export async function ensureUserDocuments(
  uid: string,
  email: string,
  displayName: string
): Promise<void> {
  const existingPromise = inFlightEnsure.get(uid);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async () => {
    const userPath = `users/${uid}`;
    const settingsPath = `users/${uid}/settings/bot`;
    const advancedPath = `users/${uid}/settings/advanced`;

    try {
      const userRef = doc(db, 'users', uid);
      const userSnap = await getDocResilient(userRef);
      const cleanEmail = truncateUtf8(email.trim() || `${uid}@user.local`, 254);
      const safeEmail = cleanEmail.length >= 3 ? cleanEmail : `${uid.slice(0, 12)}@user.local`;
      const safeName = truncateUtf8(displayName.trim() || 'User', 80) || 'User';
      if (!userSnap.exists()) {
        await setDoc(userRef, {
          uid,
          email: safeEmail,
          displayName: safeName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existingUser = userSnap.data() as Record<string, unknown>;
        const existingName = typeof existingUser.displayName === 'string' ? existingUser.displayName : '';
        const existingEmail = typeof existingUser.email === 'string' ? existingUser.email : '';
        const hasValidCore =
          existingUser.uid === uid &&
          Boolean(existingUser.createdAt) &&
          !Object.keys(existingUser).some(
            (k) => !['uid', 'email', 'displayName', 'createdAt', 'updatedAt'].includes(k)
          );
        if (hasValidCore && (!existingName.trim() || existingEmail.length < 3)) {
          await updateDoc(userRef, {
            email: existingEmail.length >= 3 ? existingEmail : safeEmail,
            displayName: existingName.trim() || safeName,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, userPath);
    }

    try {
      const settingsRef = doc(db, 'users', uid, 'settings', 'bot');
      const settingsSnap = await getDocResilient(settingsRef);
      if (!settingsSnap.exists()) {
        await setDoc(settingsRef, sanitizeBotConfigPayload(uid, createDefaultBotConfig()));
      } else {
        const existingData = settingsSnap.data() as Record<string, unknown>;
        if (!isValidExistingBotDoc(existingData, uid)) {
          await deleteDoc(settingsRef);
          await setDoc(
            settingsRef,
            sanitizeBotConfigPayload(uid, {
              ...createDefaultBotConfig(),
              ...(existingData as Partial<BotConfig>),
            })
          );
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, settingsPath);
    }

    try {
      const advRef = doc(db, 'users', uid, 'settings', 'advanced');
      const advSnap = await getDocResilient(advRef);
      if (!advSnap.exists()) {
        await setDoc(advRef, sanitizeAdvancedConfigPayload(uid, createDefaultAdvancedConfig()));
      } else {
        const existingAdv = advSnap.data() as Record<string, unknown>;
        if (!isValidExistingAdvancedDoc(existingAdv, uid)) {
          await deleteDoc(advRef);
          await setDoc(
            advRef,
            sanitizeAdvancedConfigPayload(uid, {
              ...createDefaultAdvancedConfig(),
              ...(existingAdv as Partial<BotAdvancedConfig>),
            })
          );
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, advancedPath);
    }
  })();

  inFlightEnsure.set(uid, run);
  try {
    await run;
  } finally {
    inFlightEnsure.delete(uid);
  }
}

export function subscribeUserBotData(
  uid: string,
  callbacks: {
    onConfig: (config: BotConfig) => void;
    onAdvancedConfig?: (advanced: BotAdvancedConfig) => void;
    onContacts: (contacts: ApprovedContact[]) => void;
    onGroups?: (groups: GroupConfig[]) => void;
    onRules: (rules: ReplyRule[]) => void;
    onThreads: (threads: Record<string, ConversationThread>) => void;
    onLogs: (logs: ActivityLogEntry[]) => void;
    onVault: (items: VaultItem[]) => void;
    onError: (err: Error) => void;
  }
): () => void {
  const unsubs: Unsubscribe[] = [];

  const settingsRef = doc(db, 'users', uid, 'settings', 'bot');
  unsubs.push(
    onSnapshot(
      settingsRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<BotConfig>;
          callbacks.onConfig({ ...createDefaultBotConfig(), ...data });
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `users/${uid}/settings/bot`);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  if (callbacks.onAdvancedConfig) {
    const onAdv = callbacks.onAdvancedConfig;
    const advRef = doc(db, 'users', uid, 'settings', 'advanced');
    unsubs.push(
      onSnapshot(
        advRef,
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as Partial<BotAdvancedConfig>;
            const defaults = createDefaultAdvancedConfig();
            onAdv({
              disabledCommands: Array.isArray(data.disabledCommands) ? data.disabledCommands : [],
              disabledReactions: Array.isArray(data.disabledReactions) ? data.disabledReactions : [],
              commandPermissions:
                data.commandPermissions && typeof data.commandPermissions === 'object'
                  ? data.commandPermissions
                  : {},
              commandAliases:
                data.commandAliases && typeof data.commandAliases === 'object'
                  ? data.commandAliases
                  : defaults.commandAliases,
              customCommandDescriptions:
                data.customCommandDescriptions && typeof data.customCommandDescriptions === 'object'
                  ? data.customCommandDescriptions
                  : {},
              capabilityToggles: {
                ...defaults.capabilityToggles,
                ...(data.capabilityToggles ?? {}),
              },
              loggingSettings: {
                ...defaults.loggingSettings,
                ...(data.loggingSettings ?? {}),
              },
              privacySettings: {
                ...defaults.privacySettings,
                ...(data.privacySettings ?? {}),
              },
            });
          } else {
            onAdv(createDefaultAdvancedConfig());
          }
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.GET, `users/${uid}/settings/advanced`);
          } catch (wrapped) {
            callbacks.onError(wrapped as Error);
          }
        }
      )
    );
  }

  const contactsQuery = query(
    collection(db, 'users', uid, 'contacts'),
    where('ownerUid', '==', uid),
    limit(150)
  );
  unsubs.push(
    onSnapshot(
      contactsQuery,
      (snap) => {
        const items: ApprovedContact[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            name: String(data.name ?? ''),
            phone: typeof data.phone === 'string' ? data.phone : undefined,
            relationship: String(data.relationship ?? 'Contact'),
            customInstruction: String(data.customInstruction ?? ''),
            enabled: Boolean(data.enabled),
            blocked: Boolean(data.blocked ?? false),
            personality:
              typeof data.personality === 'string'
                ? (data.personality as ApprovedContact['personality'])
                : '',
            language: typeof data.language === 'string' ? data.language : undefined,
            replyDelayMs: typeof data.replyDelayMs === 'number' ? data.replyDelayMs : undefined,
            maxWords: typeof data.maxWords === 'number' ? data.maxWords : undefined,
            messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
            lastActiveAt: typeof data.lastActiveAt === 'string' ? data.lastActiveAt : undefined,
          };
        });
        callbacks.onContacts(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `users/${uid}/contacts`);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  if (callbacks.onGroups) {
    const onGroupsCb = callbacks.onGroups;
    const groupsQuery = query(
      collection(db, 'users', uid, 'groups'),
      where('ownerUid', '==', uid),
      limit(150)
    );
    unsubs.push(
      onSnapshot(
        groupsQuery,
        (snap) => {
          const items: GroupConfig[] = snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            const status =
              data.status === 'allowed' || data.status === 'excluded' ? data.status : 'default';
            const replyTrigger =
              data.replyTrigger === 'all' ||
              data.replyTrigger === 'mention' ||
              data.replyTrigger === 'quote' ||
              data.replyTrigger === 'ignore'
                ? data.replyTrigger
                : 'mention';
            return {
              id: d.id,
              groupJid: String(data.groupJid ?? d.id),
              subject: String(data.subject ?? 'WhatsApp Group'),
              status,
              enabled: Boolean(data.enabled ?? true),
              replyTrigger,
              personality:
                typeof data.personality === 'string'
                  ? (data.personality as GroupConfig['personality'])
                  : '',
              language: typeof data.language === 'string' ? data.language : undefined,
              groupRules: typeof data.groupRules === 'string' ? data.groupRules : undefined,
              customInstruction: String(data.customInstruction ?? ''),
              welcomeEnabled: Boolean(data.welcomeEnabled ?? false),
              welcomeMessage: String(
                data.welcomeMessage ?? 'Welcome {{user}} to {{group}}!'
              ),
              goodbyeEnabled: Boolean(data.goodbyeEnabled ?? false),
              goodbyeMessage: String(
                data.goodbyeMessage ?? 'Goodbye {{user}}, we will miss you in {{group}}.'
              ),
              antiSpamEnabled: Boolean(data.antiSpamEnabled ?? false),
              antiLinkEnabled: Boolean(data.antiLinkEnabled ?? false),
              messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
              replyCount: typeof data.replyCount === 'number' ? data.replyCount : 0,
              lastActiveAt: typeof data.lastActiveAt === 'string' ? data.lastActiveAt : undefined,
            };
          });
          onGroupsCb(items);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/groups`);
          } catch (wrapped) {
            callbacks.onError(wrapped as Error);
          }
        }
      )
    );
  }

  const rulesQuery = query(
    collection(db, 'users', uid, 'rules'),
    where('ownerUid', '==', uid),
    limit(100)
  );
  unsubs.push(
    onSnapshot(
      rulesQuery,
      (snap) => {
        const items: ReplyRule[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            name: String(data.name ?? ''),
            keywords: Array.isArray(data.keywords) ? (data.keywords as string[]) : [],
            matchType: data.matchType === 'exact' ? 'exact' : 'contains',
            responseTemplate: String(data.responseTemplate ?? ''),
            mode: data.mode === 'instant' ? 'instant' : 'ai_hint',
            enabled: Boolean(data.enabled),
          };
        });
        callbacks.onRules(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `users/${uid}/rules`);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const threadsQuery = query(
    collection(db, 'users', uid, 'threads'),
    where('ownerUid', '==', uid),
    limit(60)
  );
  unsubs.push(
    onSnapshot(
      threadsQuery,
      (snap) => {
        const map: Record<string, ConversationThread> = {};
        snap.docs.forEach((d) => {
          const data = d.data() as Record<string, unknown>;
          const contactName = String(data.contactName ?? d.id);
          map[d.id] = {
            id: d.id,
            contactName,
            phone: typeof data.phone === 'string' ? data.phone : undefined,
            lastMessage: String(data.lastMessage ?? ''),
            lastTimestamp: String(data.lastTimestamp ?? ''),
            messages: Array.isArray(data.messages) ? (data.messages as ChatMessage[]) : [],
          };
        });
        callbacks.onThreads(map);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `users/${uid}/threads`);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const logsQuery = query(
    collection(db, 'users', uid, 'logs'),
    where('ownerUid', '==', uid),
    limit(150)
  );
  unsubs.push(
    onSnapshot(
      logsQuery,
      (snap) => {
        const items: ActivityLogEntry[] = snap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            const rawEngine = String(data.engine ?? 'gemini-3.5-flash-lite') as ActivityLogEntry['engine'];
            return {
              id: d.id,
              timestamp: String(data.timestamp ?? ''),
              source: (data.source as ActivityLogEntry['source']) ?? 'whatsapp-linked',
              contact: String(data.contact ?? ''),
              phone: typeof data.phone === 'string' ? data.phone : undefined,
              incomingMessage: String(data.incomingMessage ?? ''),
              reply: typeof data.reply === 'string' ? data.reply : null,
              status: (data.status as ActivityLogEntry['status']) ?? 'replied',
              reason: String(data.reason ?? ''),
              engine: VALID_LOG_ENGINES.has(rawEngine) ? rawEngine : 'gemini-3.5-flash-lite',
              latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : 0,
            };
          })
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
        callbacks.onLogs(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `users/${uid}/logs`);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const vaultQuery = query(
    collection(db, 'users', uid, 'vault'),
    where('ownerUid', '==', uid),
    limit(100)
  );
  unsubs.push(
    onSnapshot(
      vaultQuery,
      (snap) => {
        const items: VaultItem[] = snap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              kind: (data.kind as VaultItem['kind']) ?? 'deleted',
              contactName: String(data.contactName ?? 'Unknown'),
              phone: typeof data.phone === 'string' ? data.phone : undefined,
              mediaType: (data.mediaType as VaultItem['mediaType']) ?? 'text',
              textContent: typeof data.textContent === 'string' ? data.textContent : undefined,
              caption: typeof data.caption === 'string' ? data.caption : undefined,
              mediaId: typeof data.mediaId === 'string' ? data.mediaId : undefined,
              mimeType: typeof data.mimeType === 'string' ? data.mimeType : undefined,
              fileSize: typeof data.fileSize === 'number' ? data.fileSize : undefined,
              timestamp: String(data.timestamp ?? ''),
            };
          })
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
        callbacks.onVault(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `users/${uid}/vault`);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  return () => unsubs.forEach((fn) => fn());
}

export async function saveBotConfig(uid: string, nextConfig: BotConfig): Promise<void> {
  const path = `users/${uid}/settings/bot`;
  const pending = inFlightEnsure.get(uid);
  if (pending) await pending.catch(() => undefined);
  try {
    const ref = doc(db, 'users', uid, 'settings', 'bot');
    const snap = await getDoc(ref);
    const payload = sanitizeBotConfigPayload(uid, nextConfig);
    if (snap.exists()) {
      const existingData = snap.data() as Record<string, unknown>;
      if (!isValidExistingBotDoc(existingData, uid)) {
        await deleteDoc(ref);
        await setDoc(ref, payload);
        return;
      }
    }
    await setDoc(ref, payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveAdvancedConfig(
  uid: string,
  nextAdvanced: BotAdvancedConfig
): Promise<void> {
  const path = `users/${uid}/settings/advanced`;
  const pending = inFlightEnsure.get(uid);
  if (pending) await pending.catch(() => undefined);
  try {
    const ref = doc(db, 'users', uid, 'settings', 'advanced');
    const snap = await getDoc(ref);
    const payload = sanitizeAdvancedConfigPayload(uid, nextAdvanced);
    if (snap.exists()) {
      const existingData = snap.data() as Record<string, unknown>;
      if (!isValidExistingAdvancedDoc(existingData, uid)) {
        await deleteDoc(ref);
        await setDoc(ref, payload);
        return;
      }
    }
    await setDoc(ref, payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function addContactDoc(
  uid: string,
  data: {
    name: string;
    phone?: string;
    relationship: string;
    customInstruction: string;
    blocked?: boolean;
    personality?: PersonalityStyle | '';
    language?: string;
    replyDelayMs?: number;
    maxWords?: number;
  }
): Promise<void> {
  const id = makeDocId('c');
  const path = `users/${uid}/contacts/${id}`;
  const cleanPhone = truncateUtf8(data.phone?.replace(/[^\d]/g, '') || '', 30);
  const safeName = truncateUtf8(data.name.trim() || (cleanPhone ? `+${cleanPhone}` : 'Contact'), 100);
  const payload: Record<string, unknown> = {
    ownerUid: uid,
    name: safeName,
    ...(cleanPhone ? { phone: cleanPhone } : {}),
    relationship: truncateUtf8(data.relationship.trim() || 'Contact', 60),
    customInstruction: truncateUtf8(data.customInstruction.trim(), 500),
    enabled: data.blocked ? false : true,
    blocked: Boolean(data.blocked ?? false),
    messageCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (data.personality) {
    payload.personality = truncateUtf8(data.personality, 32);
  }
  if (data.language) {
    payload.language = truncateUtf8(data.language, 32);
  }
  if (typeof data.replyDelayMs === 'number' && Number.isFinite(data.replyDelayMs)) {
    payload.replyDelayMs = Math.max(0, Math.min(15000, Math.round(data.replyDelayMs)));
  }
  if (typeof data.maxWords === 'number' && Number.isFinite(data.maxWords)) {
    payload.maxWords = Math.max(8, Math.min(300, Math.round(data.maxWords)));
  }

  try {
    await setDoc(doc(db, 'users', uid, 'contacts', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateContactDoc(
  uid: string,
  id: string,
  patch: Partial<ApprovedContact>
): Promise<void> {
  const path = `users/${uid}/contacts/${id}`;
  try {
    const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.name !== undefined) cleanPatch.name = truncateUtf8(patch.name.trim() || 'Contact', 100);
    if (patch.phone !== undefined) cleanPatch.phone = truncateUtf8(patch.phone.replace(/[^\d]/g, ''), 30);
    if (patch.relationship !== undefined) {
      cleanPatch.relationship = truncateUtf8(patch.relationship.trim() || 'Contact', 60);
    }
    if (patch.customInstruction !== undefined) {
      cleanPatch.customInstruction = truncateUtf8(patch.customInstruction.trim(), 500);
    }
    if (patch.enabled !== undefined) cleanPatch.enabled = Boolean(patch.enabled);
    if (patch.blocked !== undefined) cleanPatch.blocked = Boolean(patch.blocked);
    if (patch.personality !== undefined) {
      cleanPatch.personality = truncateUtf8(String(patch.personality || ''), 32);
    }
    if (patch.language !== undefined) {
      cleanPatch.language = truncateUtf8(String(patch.language || ''), 32);
    }
    if (patch.replyDelayMs !== undefined && Number.isFinite(patch.replyDelayMs)) {
      cleanPatch.replyDelayMs = Math.max(0, Math.min(15000, Math.round(patch.replyDelayMs)));
    }
    if (patch.maxWords !== undefined && Number.isFinite(patch.maxWords)) {
      cleanPatch.maxWords = Math.max(8, Math.min(300, Math.round(patch.maxWords)));
    }
    if (patch.messageCount !== undefined && Number.isFinite(patch.messageCount)) {
      cleanPatch.messageCount = Math.max(0, Math.min(1000000, Math.round(patch.messageCount)));
    }
    if (patch.lastActiveAt !== undefined) cleanPatch.lastActiveAt = truncateUtf8(patch.lastActiveAt, 64);

    if (!isValidDocId(id)) {
      throw new Error('Invalid contact identifier.');
    }
    const ref = doc(db, 'users', uid, 'contacts', id);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existingData = snap.data() as Record<string, unknown>;
      if (isValidExistingContactDoc(existingData, uid)) {
        await updateDoc(ref, cleanPatch);
      } else {
        const cleanExistingPhone =
          typeof existingData.phone === 'string'
            ? truncateUtf8(existingData.phone.replace(/[^\d]/g, ''), 30)
            : '';
        await deleteDoc(ref);
        await setDoc(ref, {
          ownerUid: uid,
          name:
            typeof existingData.name === 'string' && existingData.name.trim()
              ? truncateUtf8(existingData.name.trim(), 100)
              : 'Contact',
          ...(cleanExistingPhone ? { phone: cleanExistingPhone } : {}),
          relationship:
            typeof existingData.relationship === 'string' && existingData.relationship.trim()
              ? truncateUtf8(existingData.relationship.trim(), 60)
              : 'Contact',
          customInstruction:
            typeof existingData.customInstruction === 'string'
              ? truncateUtf8(existingData.customInstruction, 500)
              : '',
          enabled: typeof existingData.enabled === 'boolean' ? existingData.enabled : true,
          blocked: Boolean(existingData.blocked ?? false),
          messageCount:
            typeof existingData.messageCount === 'number' && Number.isFinite(existingData.messageCount)
              ? Math.max(0, Math.min(1000000, Math.round(existingData.messageCount)))
              : 0,
          createdAt: serverTimestamp(),
          ...cleanPatch,
        });
      }
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        name: typeof cleanPatch.name === 'string' ? cleanPatch.name : 'Contact',
        relationship: typeof cleanPatch.relationship === 'string' ? cleanPatch.relationship : 'Contact',
        customInstruction: typeof cleanPatch.customInstruction === 'string' ? cleanPatch.customInstruction : '',
        enabled: typeof cleanPatch.enabled === 'boolean' ? cleanPatch.enabled : true,
        blocked: false,
        messageCount: 0,
        createdAt: serverTimestamp(),
        ...cleanPatch,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteContactDoc(uid: string, id: string): Promise<void> {
  if (!isValidDocId(id)) return;
  const path = `users/${uid}/contacts/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'contacts', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertGroupConfigDoc(
  uid: string,
  group: Omit<GroupConfig, 'id'> & { id?: string }
): Promise<void> {
  const id = sanitizeGroupId(group.id || group.groupJid);
  const path = `users/${uid}/groups/${id}`;
  const groupJid = truncateUtf8((group.groupJid || id).trim(), 120);
  if (groupJid.length < 5) {
    throw new Error('Invalid group JID.');
  }

  const basePayload: Record<string, unknown> = {
    groupJid,
    subject: truncateUtf8(group.subject.trim() || 'WhatsApp Group', 120),
    status: group.status === 'allowed' || group.status === 'excluded' ? group.status : 'default',
    enabled: Boolean(group.enabled),
    replyTrigger:
      group.replyTrigger === 'all' ||
      group.replyTrigger === 'mention' ||
      group.replyTrigger === 'quote' ||
      group.replyTrigger === 'ignore'
        ? group.replyTrigger
        : 'mention',
    personality: truncateUtf8(group.personality || '', 32),
    language: truncateUtf8(group.language || '', 32),
    groupRules: truncateUtf8(group.groupRules || '', 1000),
    customInstruction: truncateUtf8(group.customInstruction || '', 500),
    welcomeEnabled: Boolean(group.welcomeEnabled),
    welcomeMessage: truncateUtf8(group.welcomeMessage || 'Welcome {{user}} to {{group}}!', 500),
    goodbyeEnabled: Boolean(group.goodbyeEnabled),
    goodbyeMessage: truncateUtf8(
      group.goodbyeMessage || 'Goodbye {{user}}, we will miss you in {{group}}.',
      500
    ),
    antiSpamEnabled: Boolean(group.antiSpamEnabled),
    antiLinkEnabled: Boolean(group.antiLinkEnabled),
    messageCount: Math.max(0, Math.min(10000000, Math.round(Number(group.messageCount) || 0))),
    replyCount: Math.max(0, Math.min(10000000, Math.round(Number(group.replyCount) || 0))),
    ...(group.lastActiveAt ? { lastActiveAt: truncateUtf8(group.lastActiveAt, 64) } : {}),
    updatedAt: serverTimestamp(),
  };

  try {
    const ref = doc(db, 'users', uid, 'groups', id);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existingData = snap.data() as Record<string, unknown>;
      if (isValidExistingGroupDoc(existingData, uid)) {
        await updateDoc(ref, basePayload);
      } else {
        await deleteDoc(ref);
        await setDoc(ref, {
          ownerUid: uid,
          ...basePayload,
          createdAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateGroupConfigDoc(
  uid: string,
  id: string,
  patch: Partial<GroupConfig>
): Promise<void> {
  const safeId = sanitizeGroupId(id);
  const path = `users/${uid}/groups/${safeId}`;
  const reconstructedJid = truncateUtf8(
    (
      patch.groupJid ||
      (id.includes('@')
        ? id
        : safeId.endsWith('_g_us')
          ? safeId.replace(/_g_us$/, '@g.us')
          : `${safeId}@g.us`)
    ).trim(),
    120
  );
  try {
    const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.subject !== undefined) {
      cleanPatch.subject = truncateUtf8(patch.subject.trim() || 'WhatsApp Group', 120);
    }
    if (patch.status !== undefined) {
      cleanPatch.status =
        patch.status === 'allowed' || patch.status === 'excluded' ? patch.status : 'default';
    }
    if (patch.enabled !== undefined) cleanPatch.enabled = Boolean(patch.enabled);
    if (patch.replyTrigger !== undefined) {
      cleanPatch.replyTrigger =
        patch.replyTrigger === 'all' ||
        patch.replyTrigger === 'mention' ||
        patch.replyTrigger === 'quote' ||
        patch.replyTrigger === 'ignore'
          ? patch.replyTrigger
          : 'mention';
    }
    if (patch.personality !== undefined) {
      cleanPatch.personality = truncateUtf8(String(patch.personality || ''), 32);
    }
    if (patch.language !== undefined) {
      cleanPatch.language = truncateUtf8(String(patch.language || ''), 32);
    }
    if (patch.groupRules !== undefined) {
      cleanPatch.groupRules = truncateUtf8(String(patch.groupRules || ''), 1000);
    }
    if (patch.customInstruction !== undefined) {
      cleanPatch.customInstruction = truncateUtf8(patch.customInstruction.trim(), 500);
    }
    if (patch.welcomeEnabled !== undefined) cleanPatch.welcomeEnabled = Boolean(patch.welcomeEnabled);
    if (patch.welcomeMessage !== undefined) {
      cleanPatch.welcomeMessage = truncateUtf8(patch.welcomeMessage, 500);
    }
    if (patch.goodbyeEnabled !== undefined) cleanPatch.goodbyeEnabled = Boolean(patch.goodbyeEnabled);
    if (patch.goodbyeMessage !== undefined) {
      cleanPatch.goodbyeMessage = truncateUtf8(patch.goodbyeMessage, 500);
    }
    if (patch.antiSpamEnabled !== undefined) {
      cleanPatch.antiSpamEnabled = Boolean(patch.antiSpamEnabled);
    }
    if (patch.antiLinkEnabled !== undefined) {
      cleanPatch.antiLinkEnabled = Boolean(patch.antiLinkEnabled);
    }
    if (patch.messageCount !== undefined && Number.isFinite(patch.messageCount)) {
      cleanPatch.messageCount = Math.max(0, Math.min(10000000, Math.round(patch.messageCount)));
    }
    if (patch.replyCount !== undefined && Number.isFinite(patch.replyCount)) {
      cleanPatch.replyCount = Math.max(0, Math.min(10000000, Math.round(patch.replyCount)));
    }
    if (patch.lastActiveAt !== undefined) {
      cleanPatch.lastActiveAt = truncateUtf8(patch.lastActiveAt, 64);
    }

    const ref = doc(db, 'users', uid, 'groups', safeId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existingData = snap.data() as Record<string, unknown>;
      if (isValidExistingGroupDoc(existingData, uid)) {
        await updateDoc(ref, cleanPatch);
      } else {
        await deleteDoc(ref);
        await setDoc(ref, {
          ownerUid: uid,
          groupJid:
            typeof existingData.groupJid === 'string' && existingData.groupJid.length >= 5
              ? truncateUtf8(existingData.groupJid, 120)
              : reconstructedJid,
          subject:
            typeof existingData.subject === 'string' && existingData.subject.trim()
              ? truncateUtf8(existingData.subject.trim(), 120)
              : 'WhatsApp Group',
          status:
            existingData.status === 'allowed' || existingData.status === 'excluded'
              ? existingData.status
              : 'default',
          enabled: typeof existingData.enabled === 'boolean' ? existingData.enabled : true,
          replyTrigger:
            existingData.replyTrigger === 'all' ||
            existingData.replyTrigger === 'mention' ||
            existingData.replyTrigger === 'quote' ||
            existingData.replyTrigger === 'ignore'
              ? existingData.replyTrigger
              : 'mention',
          customInstruction:
            typeof existingData.customInstruction === 'string'
              ? truncateUtf8(existingData.customInstruction, 500)
              : '',
          welcomeEnabled: Boolean(existingData.welcomeEnabled ?? false),
          welcomeMessage:
            typeof existingData.welcomeMessage === 'string'
              ? truncateUtf8(existingData.welcomeMessage, 500)
              : 'Welcome {{user}} to {{group}}!',
          goodbyeEnabled: Boolean(existingData.goodbyeEnabled ?? false),
          goodbyeMessage:
            typeof existingData.goodbyeMessage === 'string'
              ? truncateUtf8(existingData.goodbyeMessage, 500)
              : 'Goodbye {{user}}, we will miss you in {{group}}.',
          antiSpamEnabled: Boolean(existingData.antiSpamEnabled ?? false),
          antiLinkEnabled: Boolean(existingData.antiLinkEnabled ?? false),
          messageCount:
            typeof existingData.messageCount === 'number' && Number.isFinite(existingData.messageCount)
              ? Math.max(0, Math.round(existingData.messageCount))
              : 0,
          replyCount:
            typeof existingData.replyCount === 'number' && Number.isFinite(existingData.replyCount)
              ? Math.max(0, Math.round(existingData.replyCount))
              : 0,
          createdAt: serverTimestamp(),
          ...cleanPatch,
        });
      }
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        groupJid: reconstructedJid,
        subject: typeof cleanPatch.subject === 'string' ? cleanPatch.subject : 'WhatsApp Group',
        status: typeof cleanPatch.status === 'string' ? cleanPatch.status : 'default',
        enabled: typeof cleanPatch.enabled === 'boolean' ? cleanPatch.enabled : true,
        replyTrigger: typeof cleanPatch.replyTrigger === 'string' ? cleanPatch.replyTrigger : 'mention',
        customInstruction: '',
        welcomeEnabled: false,
        welcomeMessage: 'Welcome {{user}} to {{group}}!',
        goodbyeEnabled: false,
        goodbyeMessage: 'Goodbye {{user}}, we will miss you in {{group}}.',
        antiSpamEnabled: false,
        antiLinkEnabled: false,
        messageCount: 0,
        replyCount: 0,
        createdAt: serverTimestamp(),
        ...cleanPatch,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteGroupConfigDoc(uid: string, id: string): Promise<void> {
  const safeId = sanitizeGroupId(id);
  const path = `users/${uid}/groups/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'groups', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function addRuleDoc(uid: string, rule: Omit<ReplyRule, 'id'>): Promise<void> {
  const id = makeDocId('r');
  const path = `users/${uid}/rules/${id}`;
  const cleanName = truncateUtf8(rule.name.trim(), 100);
  const cleanTemplate = truncateUtf8(rule.responseTemplate.trim(), 1000);
  const cleanKeywords = rule.keywords
    .map((k) => truncateUtf8(k.trim(), 60))
    .filter(Boolean)
    .slice(0, 25);

  if (!cleanName || !cleanTemplate || cleanKeywords.length === 0) {
    throw new Error('Rule name, keywords, and reply text are required.');
  }

  try {
    await setDoc(doc(db, 'users', uid, 'rules', id), {
      ownerUid: uid,
      name: cleanName,
      keywords: cleanKeywords,
      matchType: rule.matchType === 'exact' ? 'exact' : 'contains',
      responseTemplate: cleanTemplate,
      mode: rule.mode === 'instant' ? 'instant' : 'ai_hint',
      enabled: Boolean(rule.enabled),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function toggleRuleDoc(uid: string, id: string, enabled: boolean): Promise<void> {
  if (!isValidDocId(id)) return;
  const path = `users/${uid}/rules/${id}`;
  try {
    const ref = doc(db, 'users', uid, 'rules', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const existingData = snap.data() as Record<string, unknown>;
    if (isValidExistingRuleDoc(existingData, uid)) {
      await updateDoc(ref, {
        enabled: Boolean(enabled),
        updatedAt: serverTimestamp(),
      });
    } else {
      const cleanKeywords = Array.isArray(existingData.keywords)
        ? existingData.keywords.map((k) => truncateUtf8(String(k).trim(), 60)).filter(Boolean).slice(0, 25)
        : ['hello'];
      await deleteDoc(ref);
      await setDoc(ref, {
        ownerUid: uid,
        name:
          typeof existingData.name === 'string' && existingData.name.trim()
            ? truncateUtf8(existingData.name.trim(), 100)
            : 'Rule',
        keywords: cleanKeywords.length > 0 ? cleanKeywords : ['hello'],
        matchType: existingData.matchType === 'exact' ? 'exact' : 'contains',
        responseTemplate:
          typeof existingData.responseTemplate === 'string' && existingData.responseTemplate.trim()
            ? truncateUtf8(existingData.responseTemplate.trim(), 1000)
            : 'Auto-reply',
        mode: existingData.mode === 'instant' ? 'instant' : 'ai_hint',
        enabled: Boolean(enabled),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteRuleDoc(uid: string, id: string): Promise<void> {
  if (!isValidDocId(id)) return;
  const path = `users/${uid}/rules/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'rules', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function sanitizeChatMessage(m: ChatMessage): Record<string, unknown> {
  const safeLatency =
    typeof m.latencyMs === 'number' && Number.isFinite(m.latencyMs)
      ? Math.max(0, Math.min(300000, Math.round(m.latencyMs)))
      : undefined;
  const safeStatus =
    typeof m.status === 'string' && VALID_CHAT_MSG_STATUSES.has(m.status) ? m.status : undefined;
  return {
    id: truncateUtf8(String(m.id || makeDocId('msg')), 100),
    role: m.role === 'bot' || m.role === 'owner' ? m.role : 'contact',
    text: truncateUtf8(String(m.text ?? ''), 2000),
    timestamp: truncateUtf8(String(m.timestamp || new Date().toISOString()), 64),
    ...(m.engine ? { engine: truncateUtf8(String(m.engine), 40) } : {}),
    ...(safeLatency !== undefined ? { latencyMs: safeLatency } : {}),
    ...(safeStatus ? { status: safeStatus } : {}),
    ...(m.reason ? { reason: truncateUtf8(String(m.reason), 200) } : {}),
  };
}

export async function appendChatMessagesDoc(
  uid: string,
  params: {
    threadId?: string;
    contactName: string;
    phone?: string;
    newMessages: ChatMessage[];
    existingMessages: ChatMessage[];
  }
): Promise<void> {
  const safeContactName = truncateUtf8(params.contactName.trim() || 'Unknown', 120);
  const threadId = sanitizeThreadId(params.threadId || safeContactName);
  const path = `users/${uid}/threads/${threadId}`;
  const combined = [...params.existingMessages, ...params.newMessages]
    .slice(-40)
    .map(sanitizeChatMessage);
  const latest = combined[combined.length - 1];

  try {
    const ref = doc(db, 'users', uid, 'threads', threadId);
    const snap = await getDoc(ref);
    const updatePayload = {
      contactName: safeContactName,
      ...(params.phone ? { phone: truncateUtf8(params.phone, 40) } : {}),
      lastMessage: truncateUtf8(String(latest?.text ?? ''), 1000),
      lastTimestamp: truncateUtf8(String(latest?.timestamp ?? new Date().toISOString()), 64),
      messages: combined,
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      const existingData = snap.data() as Record<string, unknown>;
      if (isValidExistingThreadDoc(existingData, uid)) {
        await updateDoc(ref, updatePayload);
      } else {
        await deleteDoc(ref);
        await setDoc(ref, {
          ownerUid: uid,
          ...updatePayload,
        });
      }
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        ...updatePayload,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function clearThreadDoc(uid: string, threadIdOrName: string): Promise<void> {
  const threadId = sanitizeThreadId(threadIdOrName);
  const path = `users/${uid}/threads/${threadId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'threads', threadId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function persistWhatsAppEvents(
  uid: string,
  events: PendingWhatsAppEvent[],
  currentThreads: Record<string, ConversationThread>
): Promise<void> {
  const runningMessages: Record<string, ChatMessage[]> = {};
  for (const [k, v] of Object.entries(currentThreads)) {
    runningMessages[k] = [...v.messages];
  }

  for (const ev of events) {
    const safeContact = truncateUtf8(ev.contactName.trim() || 'Unknown', 120);
    const threadId = sanitizeThreadId(ev.threadId || safeContact);
    if (!ev.skipThread) {
      const existing = runningMessages[threadId] ?? [];
      const newMsgs: ChatMessage[] = [ev.incomingMessage];
      if (ev.replyMessage) newMsgs.push(ev.replyMessage);
      runningMessages[threadId] = [...existing, ...newMsgs].slice(-40);

      await appendChatMessagesDoc(uid, {
        threadId,
        contactName: safeContact,
        phone: ev.phone,
        newMessages: newMsgs,
        existingMessages: existing,
      });
    }

    const logId = (ev.logEntry.id || makeDocId('log')).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    const logPath = `users/${uid}/logs/${logId}`;
    const rawEngine = ev.logEntry.engine;
    const safeEngine: ActivityLogEntry['engine'] = VALID_LOG_ENGINES.has(rawEngine)
      ? rawEngine
      : 'gemini-3.5-flash-lite';

    try {
      const logRef = doc(db, 'users', uid, 'logs', logId);
      const existingLog = await getDoc(logRef);
      if (!existingLog.exists()) {
        const cleanReply =
          ev.logEntry.reply !== null && ev.logEntry.reply !== undefined
            ? truncateUtf8(ev.logEntry.reply, 2000)
            : undefined;
        const cleanSource =
          ev.logEntry.source === 'app' || ev.logEntry.source === 'whatsapp-cloud'
            ? ev.logEntry.source
            : 'whatsapp-linked';
        const cleanStatus =
          ev.logEntry.status === 'skipped' ||
          ev.logEntry.status === 'blocked' ||
          ev.logEntry.status === 'error'
            ? ev.logEntry.status
            : 'replied';
        await setDoc(logRef, {
          ownerUid: uid,
          timestamp: truncateUtf8(ev.logEntry.timestamp || new Date().toISOString(), 64),
          source: cleanSource,
          contact: truncateUtf8(ev.logEntry.contact?.trim() || safeContact, 120),
          ...(ev.logEntry.phone ? { phone: truncateUtf8(ev.logEntry.phone, 40) } : {}),
          incomingMessage: truncateUtf8(ev.logEntry.incomingMessage?.trim() || '[Message]', 2000),
          ...(cleanReply !== undefined ? { reply: cleanReply } : {}),
          status: cleanStatus,
          reason: truncateUtf8(ev.logEntry.reason || '', 500),
          engine: safeEngine,
          latencyMs: Math.max(0, Math.min(300000, Math.round(ev.logEntry.latencyMs || 0))),
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, logPath);
    }
  }
}

export async function clearAllLogs(uid: string): Promise<void> {
  const path = `users/${uid}/logs`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'logs'), where('ownerUid', '==', uid), limit(150))
    );
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function persistVaultItems(uid: string, items: VaultItem[]): Promise<void> {
  for (const item of items) {
    const itemId = (item.id || makeDocId('v')).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    const path = `users/${uid}/vault/${itemId}`;
    try {
      const vaultRef = doc(db, 'users', uid, 'vault', itemId);
      const existingSnap = await getDoc(vaultRef);
      if (existingSnap.exists()) continue;

      const safeKind: VaultItem['kind'] = VALID_VAULT_KINDS.has(item.kind)
        ? item.kind
        : 'deleted';
      const safeMediaType: VaultItem['mediaType'] = VALID_VAULT_MEDIA_TYPES.has(item.mediaType)
        ? item.mediaType
        : 'text';
      const payload: Record<string, unknown> = {
        ownerUid: uid,
        kind: safeKind,
        contactName: truncateUtf8(item.contactName?.trim() || 'Unknown', 120),
        mediaType: safeMediaType,
        timestamp: truncateUtf8(item.timestamp || new Date().toISOString(), 64),
        createdAt: serverTimestamp(),
      };
      if (item.phone) payload.phone = truncateUtf8(item.phone, 40);
      if (item.textContent) payload.textContent = truncateUtf8(item.textContent, 4000);
      if (item.caption) payload.caption = truncateUtf8(item.caption, 1000);
      const cleanMediaId = item.mediaId
        ? truncateUtf8(item.mediaId.replace(/[^a-zA-Z0-9_.-]/g, ''), 128)
        : '';
      if (cleanMediaId && cleanMediaId.length > 0) {
        payload.mediaId = cleanMediaId;
      }
      if (item.mimeType) payload.mimeType = truncateUtf8(item.mimeType, 120);
      if (typeof item.fileSize === 'number' && Number.isFinite(item.fileSize)) {
        payload.fileSize = Math.max(0, Math.min(104857600, Math.round(item.fileSize)));
      }

      await setDoc(vaultRef, payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }
}

export async function deleteVaultItemDoc(uid: string, id: string): Promise<void> {
  if (!isValidDocId(id)) return;
  const path = `users/${uid}/vault/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'vault', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function clearVaultDocs(uid: string): Promise<void> {
  const path = `users/${uid}/vault`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'vault'), where('ownerUid', '==', uid), limit(100))
    );
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function submitPaymentProofDoc(
  uid: string,
  ownerEmail: string | null | undefined,
  payload: {
    senderName: string;
    reference: string;
    amountNgn?: number;
    bankName?: string;
    note?: string;
  }
): Promise<PaymentProofDoc> {
  const proofId = `proof_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `paymentProofs/${proofId}`;
  const submittedAt = new Date().toISOString();
  const senderName = truncateUtf8(payload.senderName.trim(), 80);
  const reference = truncateUtf8(payload.reference.trim(), 80);
  if (senderName.length < 2) {
    throw new Error('Sender name must be at least 2 characters.');
  }
  if (reference.length < 4) {
    throw new Error('Payment reference must be at least 4 characters.');
  }
  const amountNgn =
    typeof payload.amountNgn === 'number' && Number.isFinite(payload.amountNgn) && payload.amountNgn > 0
      ? Math.min(1000000, Math.round(payload.amountNgn))
      : 1600;
  const bankName = truncateUtf8((payload.bankName || 'Moniepoint / OPay').trim(), 80);
  const cleanNote = payload.note?.trim() ? truncateUtf8(payload.note.trim(), 240) : undefined;
  const cleanEmail = ownerEmail?.trim() ? truncateUtf8(ownerEmail.trim().toLowerCase(), 254) : undefined;

  const docData: Record<string, unknown> = {
    ownerUid: uid,
    senderName,
    reference,
    amountNgn,
    bankName,
    status: 'pending',
    submittedAt,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanEmail) docData.ownerEmail = cleanEmail;
  if (cleanNote) docData.note = cleanNote;

  try {
    await setDoc(doc(db, 'paymentProofs', proofId), docData);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
    throw err;
  }

  return {
    id: proofId,
    ownerUid: uid,
    ...(cleanEmail ? { ownerEmail: cleanEmail } : {}),
    senderName,
    reference,
    amountNgn,
    bankName,
    ...(cleanNote ? { note: cleanNote } : {}),
    status: 'pending',
    submittedAt,
  };
}

function mapPaymentProofDoc(id: string, data: Record<string, unknown>): PaymentProofDoc {
  return {
    id,
    ownerUid: String(data.ownerUid || ''),
    ownerEmail: typeof data.ownerEmail === 'string' ? data.ownerEmail : undefined,
    senderName: String(data.senderName || ''),
    reference: String(data.reference || ''),
    amountNgn: typeof data.amountNgn === 'number' ? data.amountNgn : 1600,
    bankName: String(data.bankName || 'Moniepoint / OPay'),
    note: typeof data.note === 'string' ? data.note : undefined,
    status:
      data.status === 'approved' || data.status === 'rejected'
        ? (data.status as PaymentProofStatus)
        : 'pending',
    submittedAt: String(data.submittedAt || ''),
    reviewedAt: typeof data.reviewedAt === 'string' ? data.reviewedAt : undefined,
    reviewedBy: typeof data.reviewedBy === 'string' ? data.reviewedBy : undefined,
  };
}

export async function fetchUserPaymentProofs(uid: string): Promise<PaymentProofDoc[]> {
  const path = 'paymentProofs';
  try {
    const snap = await getDocs(
      query(collection(db, 'paymentProofs'), where('ownerUid', '==', uid), limit(100))
    );
    return snap.docs
      .map((d) => mapPaymentProofDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function fetchAllPaymentProofsForAdmin(): Promise<PaymentProofDoc[]> {
  const path = 'paymentProofs';
  try {
    const snap = await getDocs(query(collection(db, 'paymentProofs'), limit(200)));
    return snap.docs
      .map((d) => mapPaymentProofDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (b.status === 'pending' && a.status !== 'pending') return 1;
        return b.submittedAt.localeCompare(a.submittedAt);
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function reviewPaymentProofDoc(
  proofId: string,
  status: 'approved' | 'rejected',
  adminEmail: string
): Promise<void> {
  if (!isValidDocId(proofId)) return;
  const path = `paymentProofs/${proofId}`;
  try {
    await updateDoc(doc(db, 'paymentProofs', proofId), {
      status,
      reviewedAt: new Date().toISOString(),
      reviewedBy: truncateUtf8(adminEmail.trim().toLowerCase(), 254),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
    throw err;
  }
}
