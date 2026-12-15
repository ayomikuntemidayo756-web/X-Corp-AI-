import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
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
const VALID_AI_MODELS = new Set<AiModelChoice>(['gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
const VALID_LOG_ENGINES = new Set<ActivityLogEntry['engine']>([
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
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
      'You are replying to WhatsApp messages on behalf of the account owner. Sound natural, warm, and helpful. Keep answers clear and never invent facts or commitments you do not know.',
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
    antiDeleteEnabled: true,
    antiViewOnceEnabled: true,
    forwardRecoveredToSelf: true,
    autoSaveMedia: false,
    autoViewStatus: true,
    autoReactStatus: true,
    statusReactEmoji: '❤️',
    pauseUntil: null,
    personalityStyle: 'friendly',
    responseLength: 'balanced',
    emojiLevel: 'balanced',
    replyDelayMs: 600,
    aiModel: 'gemini-3.5-flash-lite',
    aiTemperature: 0.7,
    reactionsEnabled: true,
    reactionPrefix: '.',
    gifProvider: 'auto',
  };
}

export function createDefaultAdvancedConfig(): BotAdvancedConfig {
  return {
    disabledCommands: [],
    disabledReactions: [],
    commandPermissions: {},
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
  'aiModel',
  'aiTemperature',
  'reactionsEnabled',
  'reactionPrefix',
  'gifProvider',
  'updatedAt',
]);

const ALLOWED_ADVANCED_SETTINGS_KEYS = new Set([
  'ownerUid',
  'disabledCommands',
  'disabledReactions',
  'commandPermissions',
  'capabilityToggles',
  'loggingSettings',
  'privacySettings',
  'updatedAt',
]);

function sanitizeBotConfigPayload(uid: string, raw: Partial<BotConfig>): Record<string, unknown> {
  const validTones = new Set(['casual', 'professional', 'busy', 'concise', 'custom']);
  const tone = raw.tone && validTones.has(raw.tone) ? raw.tone : 'casual';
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
    antiDeleteEnabled: Boolean(raw.antiDeleteEnabled ?? true),
    antiViewOnceEnabled: Boolean(raw.antiViewOnceEnabled ?? true),
    forwardRecoveredToSelf: Boolean(raw.forwardRecoveredToSelf ?? true),
    autoSaveMedia: Boolean(raw.autoSaveMedia ?? false),
    autoViewStatus: Boolean(raw.autoViewStatus ?? true),
    autoReactStatus: Boolean(raw.autoReactStatus ?? true),
    statusReactEmoji: truncateUtf8(raw.statusReactEmoji?.trim() || '❤️', 16),
    pauseUntil:
      typeof raw.pauseUntil === 'string' && raw.pauseUntil.trim()
        ? truncateUtf8(raw.pauseUntil.trim(), 64)
        : null,
    personalityStyle,
    responseLength,
    emojiLevel,
    replyDelayMs,
    aiModel,
    aiTemperature,
    reactionsEnabled: Boolean(raw.reactionsEnabled ?? true),
    reactionPrefix: truncateUtf8(raw.reactionPrefix?.trim() || '.', 4),
    gifProvider,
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
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        await setDoc(userRef, {
          uid,
          email: (email.trim() || `${uid}@user.local`).slice(0, 254),
          displayName: (displayName.trim() || 'User').slice(0, 80),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, userPath);
    }

    try {
      const settingsRef = doc(db, 'users', uid, 'settings', 'bot');
      const settingsSnap = await getDoc(settingsRef);
      if (!settingsSnap.exists()) {
        await setDoc(settingsRef, sanitizeBotConfigPayload(uid, createDefaultBotConfig()));
      } else {
        const existingData = settingsSnap.data() as Record<string, unknown>;
        const existingKeys = Object.keys(existingData);
        const hasUnknownKeys = existingKeys.some((k) => !ALLOWED_BOT_SETTINGS_KEYS.has(k));
        const missingRequired =
          existingData.ownerUid !== uid ||
          typeof existingData.automationEnabled !== 'boolean' ||
          typeof existingData.botName !== 'string' ||
          !existingData.botName.trim();

        if (hasUnknownKeys) {
          await deleteDoc(settingsRef);
          await setDoc(
            settingsRef,
            sanitizeBotConfigPayload(uid, {
              ...createDefaultBotConfig(),
              ...(existingData as Partial<BotConfig>),
            })
          );
        } else if (missingRequired) {
          await setDoc(
            settingsRef,
            sanitizeBotConfigPayload(uid, {
              ...createDefaultBotConfig(),
              ...(existingData as Partial<BotConfig>),
            }),
            { merge: true }
          );
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, settingsPath);
    }

    try {
      const advRef = doc(db, 'users', uid, 'settings', 'advanced');
      const advSnap = await getDoc(advRef);
      if (!advSnap.exists()) {
        await setDoc(advRef, sanitizeAdvancedConfigPayload(uid, createDefaultAdvancedConfig()));
      } else {
        const existingAdv = advSnap.data() as Record<string, unknown>;
        const hasUnknown = Object.keys(existingAdv).some((k) => !ALLOWED_ADVANCED_SETTINGS_KEYS.has(k));
        const missingReq =
          existingAdv.ownerUid !== uid ||
          !Array.isArray(existingAdv.disabledCommands) ||
          !Array.isArray(existingAdv.disabledReactions) ||
          typeof existingAdv.loggingSettings !== 'object' ||
          typeof existingAdv.privacySettings !== 'object';
        if (hasUnknown) {
          await deleteDoc(advRef);
          await setDoc(
            advRef,
            sanitizeAdvancedConfigPayload(uid, {
              ...createDefaultAdvancedConfig(),
              ...(existingAdv as Partial<BotAdvancedConfig>),
            })
          );
        } else if (missingReq) {
          await setDoc(
            advRef,
            sanitizeAdvancedConfigPayload(uid, {
              ...createDefaultAdvancedConfig(),
              ...(existingAdv as Partial<BotAdvancedConfig>),
            }),
            { merge: true }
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
  try {
    await setDoc(
      doc(db, 'users', uid, 'settings', 'bot'),
      sanitizeBotConfigPayload(uid, nextConfig),
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveAdvancedConfig(
  uid: string,
  nextAdvanced: BotAdvancedConfig
): Promise<void> {
  const path = `users/${uid}/settings/advanced`;
  try {
    await setDoc(
      doc(db, 'users', uid, 'settings', 'advanced'),
      sanitizeAdvancedConfigPayload(uid, nextAdvanced),
      { merge: true }
    );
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
    if (patch.replyDelayMs !== undefined && Number.isFinite(patch.replyDelayMs)) {
      cleanPatch.replyDelayMs = Math.max(0, Math.min(15000, Math.round(patch.replyDelayMs)));
    }
    if (patch.maxWords !== undefined && Number.isFinite(patch.maxWords)) {
      cleanPatch.maxWords = Math.max(8, Math.min(300, Math.round(patch.maxWords)));
    }
    if (patch.messageCount !== undefined) cleanPatch.messageCount = Math.round(patch.messageCount);
    if (patch.lastActiveAt !== undefined) cleanPatch.lastActiveAt = truncateUtf8(patch.lastActiveAt, 64);

    await updateDoc(doc(db, 'users', uid, 'contacts', id), cleanPatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteContactDoc(uid: string, id: string): Promise<void> {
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
    messageCount: Math.max(0, Math.round(Number(group.messageCount) || 0)),
    replyCount: Math.max(0, Math.round(Number(group.replyCount) || 0)),
    ...(group.lastActiveAt ? { lastActiveAt: truncateUtf8(group.lastActiveAt, 64) } : {}),
    updatedAt: serverTimestamp(),
  };

  try {
    const ref = doc(db, 'users', uid, 'groups', id);
    const snap = await getDoc(ref);
    if (snap.exists() && snap.data()?.ownerUid === uid) {
      await updateDoc(ref, basePayload);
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
    if (patch.messageCount !== undefined) {
      cleanPatch.messageCount = Math.max(0, Math.round(patch.messageCount));
    }
    if (patch.replyCount !== undefined) {
      cleanPatch.replyCount = Math.max(0, Math.round(patch.replyCount));
    }
    if (patch.lastActiveAt !== undefined) {
      cleanPatch.lastActiveAt = truncateUtf8(patch.lastActiveAt, 64);
    }

    const ref = doc(db, 'users', uid, 'groups', safeId);
    const snap = await getDoc(ref);
    if (snap.exists() && snap.data()?.ownerUid === uid) {
      await updateDoc(ref, cleanPatch);
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        groupJid: safeId.includes('@g.us') ? safeId : `${safeId}@g.us`,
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
  const path = `users/${uid}/rules/${id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'rules', id), {
      enabled: Boolean(enabled),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteRuleDoc(uid: string, id: string): Promise<void> {
  const path = `users/${uid}/rules/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'rules', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function sanitizeChatMessage(m: ChatMessage): Record<string, unknown> {
  return {
    id: truncateUtf8(String(m.id || makeDocId('msg')), 100),
    role: m.role === 'bot' || m.role === 'owner' ? m.role : 'contact',
    text: truncateUtf8(String(m.text ?? ''), 2000),
    timestamp: truncateUtf8(String(m.timestamp || new Date().toISOString()), 64),
    ...(m.engine ? { engine: truncateUtf8(String(m.engine), 40) } : {}),
    ...(typeof m.latencyMs === 'number' ? { latencyMs: Math.max(0, Math.round(m.latencyMs)) } : {}),
    ...(m.status ? { status: m.status } : {}),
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
    if (snap.exists() && snap.data()?.ownerUid === uid) {
      await updateDoc(ref, updatePayload);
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
        await setDoc(logRef, {
          ownerUid: uid,
          timestamp: truncateUtf8(ev.logEntry.timestamp || new Date().toISOString(), 64),
          source: ev.logEntry.source,
          contact: truncateUtf8(ev.logEntry.contact?.trim() || safeContact, 120),
          ...(ev.logEntry.phone ? { phone: truncateUtf8(ev.logEntry.phone, 40) } : {}),
          incomingMessage: truncateUtf8(ev.logEntry.incomingMessage?.trim() || '[Message]', 2000),
          ...(cleanReply !== undefined ? { reply: cleanReply } : {}),
          status: ev.logEntry.status,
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

      const payload: Record<string, unknown> = {
        ownerUid: uid,
        kind: item.kind,
        contactName: truncateUtf8(item.contactName?.trim() || 'Unknown', 120),
        mediaType: item.mediaType,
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
      if (typeof item.fileSize === 'number') {
        payload.fileSize = Math.max(0, Math.min(104857600, Math.round(item.fileSize)));
      }

      await setDoc(vaultRef, payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }
}

export async function deleteVaultItemDoc(uid: string, id: string): Promise<void> {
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
