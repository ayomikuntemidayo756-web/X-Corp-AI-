export type TonePreset = 'casual' | 'professional' | 'busy' | 'concise' | 'custom';

export type PersonalityStyle =
  | 'professional'
  | 'friendly'
  | 'funny'
  | 'sarcastic'
  | 'intelligent'
  | 'casual'
  | 'nigerian_pidgin'
  | 'nigerian_english'
  | 'standard_english'
  | 'custom';

export type ResponseLength = 'short' | 'balanced' | 'detailed';
export type EmojiLevel = 'minimal' | 'balanced' | 'rich';
export type GifProvider = 'auto' | 'otakugifs' | 'waifu' | 'tenor' | 'giphy';
export type AiModelChoice = 'gemini-3.5-flash-lite' | 'gemini-3.5-flash' | 'gemini-4-hydrogen';
export type CommandPermission = 'everyone' | 'admin' | 'owner';
export type GroupReplyTrigger = 'all' | 'mention' | 'quote' | 'ignore';
export type GroupRuleStatus = 'allowed' | 'excluded' | 'default';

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
  blocked?: boolean;
  personality?: PersonalityStyle | '';
  language?: string;
  replyDelayMs?: number;
  maxWords?: number;
  messageCount: number;
  lastActiveAt?: string;
}

export interface GroupConfig {
  id: string;
  groupJid: string;
  subject: string;
  status: GroupRuleStatus;
  enabled: boolean;
  replyTrigger: GroupReplyTrigger;
  personality: PersonalityStyle | '';
  language?: string;
  groupRules?: string;
  customInstruction: string;
  welcomeEnabled: boolean;
  welcomeMessage: string;
  goodbyeEnabled: boolean;
  goodbyeMessage: string;
  antiSpamEnabled: boolean;
  antiLinkEnabled: boolean;
  messageCount: number;
  replyCount: number;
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
  pauseUntil?: string | null;
  personalityStyle?: PersonalityStyle;
  responseLength?: ResponseLength;
  emojiLevel?: EmojiLevel;
  replyDelayMs?: number;
  unansweredReplyDelayMin?: number;
  aiModel?: AiModelChoice;
  aiTemperature?: number;
  reactionsEnabled?: boolean;
  reactionPrefix?: string;
  gifProvider?: GifProvider;
  defaultLanguage?: string;
  voiceAutoTranscribe?: boolean;
  voiceAutoReplyTts?: boolean;
  ttsLanguage?: string;
  ttsVoice?: string;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  quietHoursTimezoneOffset?: number;
  autoGreetingEnabled?: boolean;
  autoGreetingText?: string;
  duplicateWindowSec?: number;
}

export interface BotAdvancedConfig {
  disabledCommands: string[];
  disabledReactions: string[];
  commandPermissions: Record<string, CommandPermission>;
  commandAliases?: Record<string, string>;
  customCommandDescriptions?: Record<string, string>;
  capabilityToggles: Record<string, boolean>;
  loggingSettings: {
    saveIncomingLogs: boolean;
    saveSkippedLogs: boolean;
    saveMediaPreviews: boolean;
    maskSensitivePhones: boolean;
  };
  privacySettings: {
    ignoreUnknownContacts: boolean;
    neverReplyToBots: boolean;
    stealthTyping: boolean;
    autoReadMessages: boolean;
  };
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
  engine:
    | 'gemini-4-hydrogen'
    | 'gemini-3.5-flash-lite'
    | 'gemini-3.5-flash'
    | 'instant-rule'
    | 'bot-menu'
    | 'policy'
    | 'manual';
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

export interface MenuCommandMeta {
  command: string;
  description: string;
  category: string;
  usage?: string;
  example?: string;
  defaultPermission?: CommandPermission;
  isReaction?: boolean;
}

export interface ErrorNotificationItem {
  id: string;
  timestamp: string;
  source: string;
  message: string;
}

export interface BotQuotaSnapshot {
  usedToday: number;
  limitToday: number;
  mediaUsedToday: number;
  mediaLimitToday: number;
  resetsAtUtc: string;
  isAdmin: boolean;
  quotaExhausted: boolean;
}

export interface AiModelHealthEntry {
  model: string;
  status: 'healthy' | 'cooldown';
  cooldownSecondsRemaining: number;
  consecutiveFailures: number;
  totalSuccesses: number;
  totalFailures: number;
  lastError?: string;
}

export interface AiModelHealthSnapshot {
  primaryModel: string;
  quotaPressureActive: boolean;
  models: AiModelHealthEntry[];
}

export type PremiumPlanStatus = 'admin' | 'active' | 'pending_review' | 'expired' | 'inactive';

export interface PremiumPaymentRequest {
  reference: string;
  senderName: string;
  amountNgn: number;
  note?: string;
  submittedAt: string;
}

export interface PremiumStatusSnapshot {
  status: PremiumPlanStatus;
  hasAccess: boolean;
  isAdmin: boolean;
  priceNgn: number;
  currency: string;
  durationDays: number;
  accountNumber: string;
  accountName: string;
  bankName?: string;
  activatedAt: string | null;
  expiresAt: string | null;
  daysRemaining: number;
  lastPaymentRequest: PremiumPaymentRequest | null;
}

export type PaymentProofStatus = 'pending' | 'approved' | 'rejected';

export interface PaymentProofDoc {
  id: string;
  ownerUid: string;
  ownerEmail?: string;
  senderName: string;
  reference: string;
  amountNgn: number;
  bankName: string;
  note?: string;
  status: PaymentProofStatus;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface BotTelemetryStats {
  totalMessagesReceived: number;
  totalMessagesAnswered: number;
  totalReactionGifsSent: number;
  totalGamesPlayed: number;
  activeGroupsCount: number;
  approvedContactsCount: number;
  uptimeSeconds: number;
  recentErrors: ErrorNotificationItem[];
  providerKeys?: {
    gemini: boolean;
    tenor: boolean;
    giphy: boolean;
  };
  quota?: BotQuotaSnapshot;
  aiHealth?: AiModelHealthSnapshot;
  premium?: PremiumStatusSnapshot;
}

export type CapabilityClassification =
  | 'available'
  | 'enabled'
  | 'disabled'
  | 'unsupported'
  | 'requires_permissions'
  | 'requires_external_api';

export interface CapabilityAuditItem {
  id: string;
  name: string;
  category: string;
  description: string;
  classification: CapabilityClassification;
  controllable: boolean;
  toggleKey?: string;
  enabled?: boolean;
  note?: string;
}

export interface WhatsAppLinkStatus {
  status: 'disconnected' | 'pairing' | 'connecting' | 'connected' | 'error';
  pairingCode?: string | null;
  qrDataUrl?: string | null;
  phoneNumber?: string | null;
  accountName?: string | null;
  errorMessage?: string | null;
  menuCommands: MenuCommandMeta[];
  statusPrivacy?: WhatsAppStatusPrivacy;
  telemetry?: BotTelemetryStats;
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
  isAdmin?: boolean;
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

export interface ScheduledTask {
  id: string;
  targetJid: string;
  targetLabel: string;
  message: string;
  sendAt: string;
  repeat: 'none' | 'daily' | 'weekly';
  enabled: boolean;
  status: 'pending' | 'sent' | 'failed';
  lastRunAt?: string;
  lastError?: string;
  createdAt: string;
}

export interface LeaderboardEntry {
  playerKey: string;
  playerName: string;
  points: number;
  wins: number;
  gamesPlayed: number;
  lastPlayedAt: string;
}

export type AuditCategory = 'connection' | 'ai_failover' | 'api_error' | 'admin' | 'automation' | 'security';

export interface AuditEventEntry {
  id: string;
  timestamp: string;
  category: AuditCategory;
  source: string;
  summary: string;
  modelUsed?: string;
  retries?: number;
  details?: string;
}

export interface DailyMetricEntry {
  date: string;
  received: number;
  answered: number;
  gifs: number;
  games: number;
  errors: number;
  avgLatencyMs: number;
}

export interface AnalyticsSnapshot {
  uptimeSeconds: number;
  totalReceived: number;
  totalAnswered: number;
  totalGifs: number;
  totalGames: number;
  totalErrors: number;
  commandUsage: Record<string, number>;
  topCommands: Array<{ command: string; count: number }>;
  dailyMetrics: DailyMetricEntry[];
  leaderboard: LeaderboardEntry[];
  rateLimitStats?: {
    blockedRequests: number;
    activeBuckets: number;
  };
}

export interface AdminAccountSummary {
  accountKey?: string;
  uidPrefix: string;
  maskedEmail: string | null;
  status: 'disconnected' | 'pairing' | 'connecting' | 'connected' | 'error';
  isAdmin: boolean;
  usedToday: number;
  mediaUsedToday: number;
  totalAnswered: number;
  premiumStatus?: PremiumPlanStatus;
  premiumHasAccess?: boolean;
  premiumExpiresAt?: string | null;
  premiumDaysRemaining?: number;
  pendingPaymentRef?: string | null;
  pendingPaymentSender?: string | null;
  pendingPaymentAmount?: number | null;
}

export interface AdminOverviewSnapshot {
  uptimeSeconds: number;
  totalAccountsLoaded: number;
  connectedSessions: number;
  maxSessions?: number;
  dailyAiLimit: number;
  dailyMediaLimit: number;
  totalBlockedRequests: number;
  aiHealth: AiModelHealthSnapshot;
  accounts: AdminAccountSummary[];
}

export type CatalogItemCategory = 'service' | 'product';
export type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';
export type OrderStatus = 'awaiting_payment' | 'paid' | 'preparing' | 'completed' | 'cancelled';

export interface BusinessCatalogItem {
  id: string;
  name: string;
  category: CatalogItemCategory;
  price: number;
  description: string;
  durationMin?: number;
  inStock: boolean;
}

export interface BusinessFaqItem {
  id: string;
  question: string;
  keywords: string[];
  answer: string;
}

export interface BusinessProfile {
  enabled: boolean;
  businessName: string;
  tagline: string;
  currency: string;
  operatingHours: string;
  location: string;
  contactPhone: string;
  contactEmail: string;
  paymentInstructions: string;
  bookingEnabled: boolean;
  ordersEnabled: boolean;
  deliveryFee: number;
  taxPercent: number;
  notifyCustomersOnStatusChange: boolean;
  catalog: BusinessCatalogItem[];
  faqs: BusinessFaqItem[];
}

export type VoiceReplyMode = 'off' | 'voice_notes' | 'all_dms';

export interface BusinessBooking {
  id: string;
  threadKey: string;
  customerName: string;
  customerPhone: string;
  serviceName: string;
  servicePrice: number;
  date: string;
  time: string;
  notes: string;
  status: BookingStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessOrderItem {
  catalogId?: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface BusinessOrder {
  id: string;
  threadKey: string;
  customerName: string;
  customerPhone: string;
  items: BusinessOrderItem[];
  subtotal: number;
  deliveryFee: number;
  taxAmount: number;
  total: number;
  currency: string;
  deliveryAddress: string;
  notes: string;
  status: OrderStatus;
  paymentProofNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessSnapshot {
  profile: BusinessProfile;
  bookings: BusinessBooking[];
  orders: BusinessOrder[];
}
