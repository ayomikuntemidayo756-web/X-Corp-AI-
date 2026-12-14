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
  ApprovedContact,
  BotConfig,
  ChatMessage,
  ConversationThread,
  PendingWhatsAppEvent,
  ReplyRule,
  VaultItem,
} from '../types/bot';

export function createDefaultBotConfig(): BotConfig {
  return {
    automationEnabled: true,
    enforceServerAllowlist: false,
    tone: 'casual',
    botName: 'X-Corp Bot',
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
  };
}

export function makeDocId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function sanitizeThreadId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 100);
  return cleaned || `thread_${Date.now().toString(36)}`;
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
  'updatedAt',
]);

function sanitizeBotConfigPayload(uid: string, raw: Partial<BotConfig>): Record<string, unknown> {
  const validTones = new Set(['casual', 'professional', 'busy', 'concise', 'custom']);
  const tone = raw.tone && validTones.has(raw.tone) ? raw.tone : 'casual';
  return {
    ownerUid: uid,
    automationEnabled: Boolean(raw.automationEnabled ?? true),
    enforceServerAllowlist: Boolean(raw.enforceServerAllowlist ?? false),
    tone,
    botName: (raw.botName?.trim() || 'X-Corp Bot').slice(0, 60),
    systemPrompt: (raw.systemPrompt ?? '').slice(0, 2000),
    maxWords: Math.max(8, Math.min(200, Math.round(Number(raw.maxWords) || 45))),
    appendAutoTag: Boolean(raw.appendAutoTag ?? false),
    autoTagText: (raw.autoTagText ?? '').slice(0, 40),
    useConversationMemory: Boolean(raw.useConversationMemory ?? true),
    ignoreGroupPattern: Boolean(raw.ignoreGroupPattern ?? true),
    menuEnabled: Boolean(raw.menuEnabled ?? true),
    menuPrefix: (raw.menuPrefix?.trim() || '!').slice(0, 4),
    autoReplyPrivateChats: Boolean(raw.autoReplyPrivateChats ?? true),
    autoReplyGroups: Boolean(raw.autoReplyGroups ?? false),
    botMode: raw.botMode === 'private' ? 'private' : 'public',
    antiDeleteEnabled: Boolean(raw.antiDeleteEnabled ?? true),
    antiViewOnceEnabled: Boolean(raw.antiViewOnceEnabled ?? true),
    forwardRecoveredToSelf: Boolean(raw.forwardRecoveredToSelf ?? true),
    autoSaveMedia: Boolean(raw.autoSaveMedia ?? false),
    autoViewStatus: Boolean(raw.autoViewStatus ?? true),
    autoReactStatus: Boolean(raw.autoReactStatus ?? true),
    statusReactEmoji: (raw.statusReactEmoji?.trim() || '❤️').slice(0, 16),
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
    onContacts: (contacts: ApprovedContact[]) => void;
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

  const contactsQuery = query(
    collection(db, 'users', uid, 'contacts'),
    where('ownerUid', '==', uid),
    limit(100)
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
    limit(100)
  );
  unsubs.push(
    onSnapshot(
      logsQuery,
      (snap) => {
        const items: ActivityLogEntry[] = snap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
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
              engine: (data.engine as ActivityLogEntry['engine']) ?? 'gemini-4-hydrogen',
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

export async function addContactDoc(
  uid: string,
  data: { name: string; phone?: string; relationship: string; customInstruction: string }
): Promise<void> {
  const id = makeDocId('c');
  const path = `users/${uid}/contacts/${id}`;
  const cleanPhone = data.phone?.replace(/[^\d]/g, '').slice(0, 30);
  const safeName = (data.name.trim() || (cleanPhone ? `+${cleanPhone}` : 'Contact')).slice(0, 100);
  try {
    await setDoc(doc(db, 'users', uid, 'contacts', id), {
      ownerUid: uid,
      name: safeName,
      ...(cleanPhone ? { phone: cleanPhone } : {}),
      relationship: (data.relationship.trim() || 'Contact').slice(0, 60),
      customInstruction: data.customInstruction.trim().slice(0, 500),
      enabled: true,
      messageCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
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
    if (patch.name !== undefined) cleanPatch.name = patch.name.trim().slice(0, 100);
    if (patch.phone !== undefined) cleanPatch.phone = patch.phone.replace(/[^\d]/g, '').slice(0, 30);
    if (patch.relationship !== undefined) {
      cleanPatch.relationship = (patch.relationship.trim() || 'Contact').slice(0, 60);
    }
    if (patch.customInstruction !== undefined) {
      cleanPatch.customInstruction = patch.customInstruction.trim().slice(0, 500);
    }
    if (patch.enabled !== undefined) cleanPatch.enabled = Boolean(patch.enabled);
    if (patch.messageCount !== undefined) cleanPatch.messageCount = Math.round(patch.messageCount);
    if (patch.lastActiveAt !== undefined) cleanPatch.lastActiveAt = patch.lastActiveAt.slice(0, 64);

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

export async function addRuleDoc(uid: string, rule: Omit<ReplyRule, 'id'>): Promise<void> {
  const id = makeDocId('r');
  const path = `users/${uid}/rules/${id}`;
  const cleanName = rule.name.trim().slice(0, 100);
  const cleanTemplate = rule.responseTemplate.trim().slice(0, 1000);
  const cleanKeywords = rule.keywords
    .map((k) => k.trim().slice(0, 60))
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
    id: String(m.id || makeDocId('msg')).slice(0, 100),
    role: m.role === 'bot' || m.role === 'owner' ? m.role : 'contact',
    text: String(m.text ?? '').slice(0, 2000),
    timestamp: String(m.timestamp || new Date().toISOString()).slice(0, 64),
    ...(m.engine ? { engine: String(m.engine).slice(0, 40) } : {}),
    ...(typeof m.latencyMs === 'number' ? { latencyMs: Math.max(0, Math.round(m.latencyMs)) } : {}),
    ...(m.status ? { status: m.status } : {}),
    ...(m.reason ? { reason: String(m.reason).slice(0, 200) } : {}),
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
  const safeContactName = (params.contactName.trim() || 'Unknown').slice(0, 120);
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
      ...(params.phone ? { phone: params.phone.slice(0, 40) } : {}),
      lastMessage: String(latest?.text ?? '').slice(0, 1000),
      lastTimestamp: String(latest?.timestamp ?? new Date().toISOString()).slice(0, 64),
      messages: combined,
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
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
    const safeContact = (ev.contactName.trim() || 'Unknown').slice(0, 120);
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
    try {
      const logRef = doc(db, 'users', uid, 'logs', logId);
      const existingLog = await getDoc(logRef);
      if (!existingLog.exists()) {
        await setDoc(logRef, {
          ownerUid: uid,
          timestamp: (ev.logEntry.timestamp || new Date().toISOString()).slice(0, 64),
          source: ev.logEntry.source,
          contact: (ev.logEntry.contact?.trim() || safeContact).slice(0, 120),
          ...(ev.logEntry.phone ? { phone: ev.logEntry.phone.slice(0, 40) } : {}),
          incomingMessage: (ev.logEntry.incomingMessage?.trim() || '[Message]').slice(0, 2000),
          ...(ev.logEntry.reply !== null && ev.logEntry.reply !== undefined
            ? { reply: ev.logEntry.reply.slice(0, 2000) }
            : {}),
          status: ev.logEntry.status,
          reason: (ev.logEntry.reason || '').slice(0, 500),
          engine: ev.logEntry.engine,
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
      query(collection(db, 'users', uid, 'logs'), where('ownerUid', '==', uid), limit(100))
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
        contactName: (item.contactName?.trim() || 'Unknown').slice(0, 120),
        mediaType: item.mediaType,
        timestamp: (item.timestamp || new Date().toISOString()).slice(0, 64),
        createdAt: serverTimestamp(),
      };
      if (item.phone) payload.phone = item.phone.slice(0, 40);
      if (item.textContent) payload.textContent = item.textContent.slice(0, 4000);
      if (item.caption) payload.caption = item.caption.slice(0, 1000);
      if (item.mediaId) payload.mediaId = item.mediaId.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 128);
      if (item.mimeType) payload.mimeType = item.mimeType.slice(0, 120);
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
