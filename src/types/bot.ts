export type TonePreset = 'casual' | 'professional' | 'busy' | 'concise' | 'custom';

export interface ReplyRule {
  id: string;
  name: string;
  keywords: string[];
  matchType: 'contains' | 'exact';
  responseTemplate: string;
  mode: 'instant' | 'ai_hint';
  enabled: boolean;
}

export interface ApprovedContact {
  id: string;
  name: string;
  phone?: string;
  relationship: string;
  customInstruction: string;
  enabled: boolean;
  messageCount: number;
  lastActiveAt?: string;
}

export interface BotConfig {
  automationEnabled: boolean;
  enforceServerAllowlist: boolean;
  tone: TonePreset;
  botName: string;
  systemPrompt: string;
  maxWords: number;
  appendAutoTag: boolean;
  autoTagText: string;
  useConversationMemory: boolean;
  ignoreGroupPattern: boolean;
  menuEnabled: boolean;
  menuPrefix: string;
  autoReplyPrivateChats: boolean;
  autoReplyGroups: boolean;
  botMode: 'public' | 'private';
  antiDeleteEnabled: boolean;
  antiViewOnceEnabled: boolean;
  forwardRecoveredToSelf: boolean;
  autoSaveMedia: boolean;
  autoViewStatus: boolean;
  autoReactStatus: boolean;
  statusReactEmoji: string;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  source: 'whatsapp-linked' | 'whatsapp-cloud' | 'app';
  contact: string;
  phone?: string;
  incomingMessage: string;
  reply: string | null;
  status: 'replied' | 'skipped' | 'blocked' | 'error';
  reason: string;
  engine: 'gemini-4-hydrogen' | 'instant-rule' | 'bot-menu' | 'policy' | 'manual';
  latencyMs: number;
}

export interface ChatMessage {
  id: string;
  role: 'contact' | 'bot' | 'owner';
  text: string;
  timestamp: string;
  engine?: string;
  latencyMs?: number;
  status?: 'sent' | 'delivered' | 'skipped' | 'error';
  reason?: string;
}

export interface ConversationThread {
  id: string;
  contactName: string;
  phone?: string;
  lastMessage: string;
  lastTimestamp: string;
  messages: ChatMessage[];
}

export type VaultItemKind = 'deleted' | 'view_once' | 'media';
export type VaultMediaType = 'text' | 'image' | 'video' | 'audio' | 'sticker' | 'document';

export interface VaultItem {
  id: string;
  kind: VaultItemKind;
  contactName: string;
  phone?: string;
  mediaType: VaultMediaType;
  textContent?: string;
  caption?: string;
  mediaId?: string;
  mimeType?: string;
  fileSize?: number;
  timestamp: string;
}

export type StatusPrivacyMode = 'all_contacts' | 'only_share_with' | 'exclude_contacts';

export interface WhatsAppStatusPrivacy {
  mode: StatusPrivacyMode;
  contacts: string[];
}

export interface WhatsAppLinkStatus {
  status: 'disconnected' | 'pairing' | 'connecting' | 'connected' | 'error';
  pairingCode?: string | null;
  phoneNumber?: string | null;
  accountName?: string | null;
  errorMessage?: string | null;
  menuCommands: Array<{ command: string; description: string; category: string }>;
  statusPrivacy?: WhatsAppStatusPrivacy;
}

export interface PendingWhatsAppEvent {
  threadId: string;
  contactName: string;
  phone?: string;
  incomingMessage: ChatMessage;
  replyMessage?: ChatMessage;
  logEntry: ActivityLogEntry;
  skipThread?: boolean;
}

export interface WhatsAppGroupMessagePreview {
  id: string;
  sender: string;
  fromMe: boolean;
  text: string;
  timestamp: string;
}

export interface WhatsAppGroupInfo {
  id: string;
  subject: string;
  participantsCount: number;
  recentMessages: WhatsAppGroupMessagePreview[];
}

export interface PostWhatsAppStatusPayload {
  text?: string;
  caption?: string;
  backgroundColor?: string;
  mediaBase64?: string;
  mediaType?: 'image' | 'video';
  mimeType?: string;
  vaultMediaId?: string;
  privacyMode?: StatusPrivacyMode;
  privacyContacts?: string[];
}

export interface SendGroupReplyPayload {
  group: string;
  message: string;
  replyToMessageId?: string;
  gifReaction?: string;
}
