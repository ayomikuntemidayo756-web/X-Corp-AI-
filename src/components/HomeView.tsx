import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Power,
  ChevronRight,
  ChevronDown,
  CheckCircle2,
  Sparkles,
  Link2,
  Terminal,
  MessageSquare,
  ShieldCheck,
  Eye,
  Archive,
  Globe,
  Lock,
  Upload,
  Image as ImageIcon,
  Type,
  Users,
  Send,
  RefreshCw,
  X,
  AlertTriangle,
  Clock,
  Film,
  Trash2,
  Phone,
  PhoneOff,
  PhoneCall,
  Crown,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  ApprovedContact,
  BotAdvancedConfig,
  BotConfig,
  BotTelemetryStats,
  GroupConfig,
  PersonalityStyle,
  PostWhatsAppStatusPayload,
  ReplyRule,
  SendGroupReplyPayload,
  StatusPrivacyMode,
  WhatsAppGroupInfo,
  WhatsAppLinkStatus,
  WhatsAppStatusPrivacy,
} from '../types/bot';

interface HomeViewProps {
  config: BotConfig;
  contacts: ApprovedContact[];
  groupConfigs: GroupConfig[];
  rules: ReplyRule[];
  logs: ActivityLogEntry[];
  vaultCount?: number;
  waStatus: WhatsAppLinkStatus;
  telemetry?: BotTelemetryStats;
  uptimeFormatted?: string;
  activeGamesCount?: number;
  advancedConfig?: BotAdvancedConfig;
  isCallsBlocked?: boolean;
  isAdmin?: boolean;
  onUpdateConfig: (patch: Partial<BotConfig>) => Promise<void>;
  onToggleCallBlocking?: (blocked?: boolean) => Promise<unknown>;
  onUpdateAdvancedConfig?: (patch: Partial<BotAdvancedConfig>) => Promise<void>;
  onNavigate: (tab: 'vault' | 'rules' | 'commands' | 'capabilities' | 'connect') => void;
  onClearErrors: () => Promise<void>;
  onClearLogs: () => Promise<void>;
  onPostStatus: (payload: PostWhatsAppStatusPayload) => Promise<{ summary: string }>;
  onSaveStatusPrivacy: (privacy: WhatsAppStatusPrivacy) => Promise<void>;
  onFetchGroups: () => Promise<WhatsAppGroupInfo[]>;
  onSendGroupReply: (payload: SendGroupReplyPayload) => Promise<{ summary: string }>;
  onTestReply?: (
    message: string,
    senderName?: string
  ) => Promise<{
    reply: string;
    engine: string;
    latencyMs: number;
    reason: string;
    skipped?: boolean;
  }>;
}

const QUICK_PERSONALITIES: Array<{ value: PersonalityStyle; label: string; desc: string }> = [
  { value: 'friendly', label: 'Friendly', desc: 'Warm, approachable tone' },
  { value: 'professional', label: 'Professional', desc: 'Clear, structured replies' },
  { value: 'nigerian_pidgin', label: 'Nigerian Pidgin', desc: 'Authentic Naija vibe' },
  { value: 'funny', label: 'Funny', desc: 'Witty & entertaining' },
  { value: 'custom', label: 'Custom', desc: 'Your system instructions' },
];

const STATUS_BG_COLORS: Array<{ value: string; label: string }> = [
  { value: '#0D9488', label: 'Teal' },
  { value: '#1E293B', label: 'Slate' },
  { value: '#7C3AED', label: 'Violet' },
  { value: '#DB2777', label: 'Rose' },
  { value: '#D97706', label: 'Amber' },
];

const GROUP_GIF_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Text only (no GIF)' },
  { value: 'wave', label: 'Attach Wave GIF' },
  { value: 'laugh', label: 'Attach Laugh GIF' },
  { value: 'clap', label: 'Attach Clap GIF' },
  { value: 'hug', label: 'Attach Hug GIF' },
  { value: 'dance', label: 'Attach Dance GIF' },
  { value: 'highfive', label: 'Attach High-Five GIF' },
  { value: 'smile', label: 'Attach Smile GIF' },
  { value: 'cheer', label: 'Attach Cheer GIF' },
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

function formatDisplayErrorMessage(rawMessage: string): string {
  if (!rawMessage) return 'Unknown error';
  const str = String(rawMessage).trim();
  if (
    str.includes('503') ||
    str.includes('UNAVAILABLE') ||
    str.includes('high demand') ||
    str.includes('Spikes in demand')
  ) {
    return 'Google Gemini AI is temporarily busy (HTTP 503). Automatic retries and fallback model failover are active.';
  }
  if (str.includes('429') || str.includes('RESOURCE_EXHAUSTED')) {
    return 'Gemini AI rate limit reached (HTTP 429). Exponential backoff is retrying automatically.';
  }
  if (str.toLowerCase().includes('missing or insufficient permissions')) {
    return 'Database permission denied. Refresh or sign in again to repair your account records.';
  }
  try {
    const parsed = JSON.parse(str) as {
      error?: string | { message?: string };
      message?: string;
    };
    if (typeof parsed?.error === 'string') return parsed.error;
    if (typeof parsed?.error?.message === 'string') return parsed.error.message;
    if (typeof parsed?.message === 'string') return parsed.message;
  } catch {
    // not pure JSON
  }
  if (str.includes('{') && str.includes('"error"')) {
    const msgMatch = str.match(/"message"\s*:\s*"([^"]+)"/);
    if (msgMatch?.[1]) return msgMatch[1];
  }
  return str;
}

export default function HomeView({
  config,
  contacts,
  groupConfigs,
  rules,
  logs,
  vaultCount = 0,
  waStatus,
  telemetry,
  uptimeFormatted = '0m',
  activeGamesCount = 0,
  advancedConfig,
  isCallsBlocked,
  isAdmin = false,
  onUpdateConfig,
  onToggleCallBlocking,
  onUpdateAdvancedConfig,
  onNavigate,
  onClearErrors,
  onClearLogs,
  onPostStatus,
  onSaveStatusPrivacy,
  onFetchGroups,
  onSendGroupReply,
  onTestReply,
}: HomeViewProps) {
  const repliedLogs = logs.filter((l) => l.status === 'replied');
  const activeContacts = contacts.filter((c) => c.enabled && !c.blocked);
  const activeGroupsCount =
    telemetry?.activeGroupsCount ??
    groupConfigs.filter((g) => g.status !== 'excluded' && g.enabled).length;
  const activeRules = rules.filter((r) => r.enabled);
  const avgLatency =
    repliedLogs.length > 0
      ? Math.round(repliedLogs.reduce((sum, item) => sum + item.latencyMs, 0) / repliedLogs.length)
      : 0;
  const isLinked = waStatus.status === 'connected';
  const botMode = config.botMode || 'public';
  const currentPersonality: PersonalityStyle = config.personalityStyle ?? 'friendly';

  const pauseUntilDate = config.pauseUntil ? new Date(config.pauseUntil) : null;
  const isTemporarilyPaused = Boolean(
    pauseUntilDate && !Number.isNaN(pauseUntilDate.getTime()) && pauseUntilDate.getTime() > Date.now()
  );

  // Logs filter state
  const [logFilter, setLogFilter] = useState<'all' | 'replied' | 'skipped' | 'blocked' | 'error'>('all');
  const [clearingErrors, setClearingErrors] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [togglingCalls, setTogglingCalls] = useState(false);
  const callsBlocked = isCallsBlocked ?? Boolean(advancedConfig?.capabilityToggles?.antiCall);

  // Mobile-first collapsible sections (collapsed by default on mobile to simplify top-level layout, expanded on desktop)
  const [showQuickToggles, setShowQuickToggles] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [showPersonalityPanel, setShowPersonalityPanel] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [showStatusPanel, setShowStatusPanel] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [showGroupPanel, setShowGroupPanel] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [showSandboxPanel, setShowSandboxPanel] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 || waStatus.status !== 'connected' : true
  );

  // Live AI Test Sandbox state
  const sandboxRef = useRef<HTMLFormElement | null>(null);
  const [sandboxPrompt, setSandboxPrompt] = useState('Who created you and how can you help me?');
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandboxTested, setSandboxTested] = useState(false);
  const [sandboxResult, setSandboxResult] = useState<{
    reply: string;
    engine: string;
    latencyMs: number;
    reason: string;
    skipped?: boolean;
  } | null>(null);
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  async function handleSandboxSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onTestReply || !sandboxPrompt.trim()) return;
    setSandboxLoading(true);
    setSandboxError(null);
    try {
      const res = await onTestReply(sandboxPrompt.trim(), 'Sandbox Tester');
      setSandboxResult(res);
      setSandboxTested(true);
    } catch (err) {
      setSandboxError(err instanceof Error ? err.message : 'Unable to run test reply.');
    } finally {
      setSandboxLoading(false);
    }
  }

  const quota = telemetry?.quota;
  const aiHealth = telemetry?.aiHealth;
  const quotaIsAdmin = Boolean(isAdmin || quota?.isAdmin);
  const quotaPct =
    quota && !quotaIsAdmin && quota.limitToday > 0
      ? Math.min(100, Math.round((quota.usedToday / quota.limitToday) * 100))
      : 0;

  // Status uploader state
  const [statusMode, setStatusMode] = useState<'media' | 'text'>('media');
  const [statusMediaPreview, setStatusMediaPreview] = useState<string | null>(null);
  const [statusMediaType, setStatusMediaType] = useState<'image' | 'video'>('image');
  const [statusMimeType, setStatusMimeType] = useState<string>('image/jpeg');
  const [statusFileName, setStatusFileName] = useState<string>('');
  const [statusCaption, setStatusCaption] = useState<string>('');
  const [statusText, setStatusText] = useState<string>('');
  const [statusColor, setStatusColor] = useState<string>('#0D9488');
  const [privacyMode, setPrivacyMode] = useState<StatusPrivacyMode>(
    waStatus.statusPrivacy?.mode ?? 'all_contacts'
  );
  const [privacyContactsInput, setPrivacyContactsInput] = useState<string>(
    (waStatus.statusPrivacy?.contacts ?? []).join(', ')
  );
  const [privacyDirty, setPrivacyDirty] = useState(false);
  const [privacySaving, setPrivacySaving] = useState(false);
  const [statusUploading, setStatusUploading] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const statusFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!privacyDirty && waStatus.statusPrivacy) {
      setPrivacyMode(waStatus.statusPrivacy.mode);
      setPrivacyContactsInput(waStatus.statusPrivacy.contacts.join(', '));
    }
  }, [waStatus.statusPrivacy, privacyDirty]);

  // Group reply state
  const [groups, setGroups] = useState<WhatsAppGroupInfo[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [replyToMsgId, setReplyToMsgId] = useState<string>('');
  const [groupReplyText, setGroupReplyText] = useState<string>('');
  const [groupGifTag, setGroupGifTag] = useState<string>('');
  const [groupSending, setGroupSending] = useState(false);
  const [groupFeedback, setGroupFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const loadGroups = useCallback(async () => {
    if (!isLinked) {
      setGroups([]);
      return;
    }
    setGroupsLoading(true);
    try {
      const fetched = await onFetchGroups();
      setGroups(fetched);
      if (fetched.length > 0) {
        setSelectedGroupId((prev) =>
          prev && fetched.some((g) => g.id === prev) ? prev : fetched[0].id
        );
      }
    } catch (err) {
      setGroupFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load WhatsApp groups.',
      });
    } finally {
      setGroupsLoading(false);
    }
  }, [isLinked, onFetchGroups]);

  useEffect(() => {
    if (isLinked) {
      void loadGroups();
    } else {
      setGroups([]);
      setSelectedGroupId('');
      setReplyToMsgId('');
    }
  }, [isLinked, loadGroups]);

  function handleStatusFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusFeedback(null);

    const isVideo = file.type.startsWith('video/');
    const isImage = file.type.startsWith('image/');
    if (!isImage && !isVideo) {
      setStatusFeedback({ type: 'err', text: 'Please select an image or video file.' });
      e.target.value = '';
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      setStatusFeedback({
        type: 'err',
        text: 'File is too large (max 16 MB for WhatsApp Status upload).',
      });
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setStatusMediaPreview(reader.result);
        setStatusMediaType(isVideo ? 'video' : 'image');
        setStatusMimeType(file.type || (isVideo ? 'video/mp4' : 'image/jpeg'));
        setStatusFileName(file.name);
      }
    };
    reader.onerror = () => {
      setStatusFeedback({ type: 'err', text: 'Could not read the selected file.' });
    };
    reader.readAsDataURL(file);
  }

  function clearStatusMedia() {
    setStatusMediaPreview(null);
    setStatusFileName('');
    if (statusFileInputRef.current) {
      statusFileInputRef.current.value = '';
    }
  }

  function parsePrivacyContacts(raw: string): string[] {
    return raw
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function toggleQuickPrivacyContact(contactLabel: string) {
    const list = parsePrivacyContacts(privacyContactsInput);
    const exists = list.some((c) => c.toLowerCase() === contactLabel.toLowerCase());
    const next = exists
      ? list.filter((c) => c.toLowerCase() !== contactLabel.toLowerCase())
      : [...list, contactLabel];
    setPrivacyContactsInput(next.join(', '));
    setPrivacyDirty(true);
  }

  async function handleSavePrivacyPreset() {
    setPrivacySaving(true);
    setStatusFeedback(null);
    try {
      const contactList =
        privacyMode === 'all_contacts' ? [] : parsePrivacyContacts(privacyContactsInput);
      await onSaveStatusPrivacy({ mode: privacyMode, contacts: contactList });
      setPrivacyDirty(false);
      setStatusFeedback({
        type: 'ok',
        text: 'Default WhatsApp Status audience saved.',
      });
    } catch (err) {
      setStatusFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save status audience.',
      });
    } finally {
      setPrivacySaving(false);
    }
  }

  async function handleStatusSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isLinked || statusUploading) return;
    setStatusFeedback(null);
    setStatusUploading(true);
    const parsedPrivacyContacts =
      privacyMode === 'all_contacts' ? undefined : parsePrivacyContacts(privacyContactsInput);
    try {
      if (statusMode === 'media') {
        if (!statusMediaPreview) {
          throw new Error('Choose a picture or video to upload first.');
        }
        const res = await onPostStatus({
          mediaBase64: statusMediaPreview,
          mediaType: statusMediaType,
          mimeType: statusMimeType,
          caption: statusCaption.trim() || undefined,
          privacyMode,
          privacyContacts: parsedPrivacyContacts,
        });
        setStatusFeedback({ type: 'ok', text: res.summary });
        clearStatusMedia();
        setStatusCaption('');
      } else {
        if (!statusText.trim()) {
          throw new Error('Enter status text first.');
        }
        const res = await onPostStatus({
          text: statusText.trim(),
          backgroundColor: statusColor,
          privacyMode,
          privacyContacts: parsedPrivacyContacts,
        });
        setStatusFeedback({ type: 'ok', text: res.summary });
        setStatusText('');
      }
    } catch (err) {
      setStatusFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Status upload failed.',
      });
    } finally {
      setStatusUploading(false);
    }
  }

  async function handleGroupReplySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isLinked || groupSending) return;
    if (!selectedGroupId) {
      setGroupFeedback({ type: 'err', text: 'Select a WhatsApp group first.' });
      return;
    }
    if (!groupReplyText.trim()) {
      setGroupFeedback({ type: 'err', text: 'Enter the exact message you want sent.' });
      return;
    }

    setGroupFeedback(null);
    setGroupSending(true);
    try {
      const res = await onSendGroupReply({
        group: selectedGroupId,
        message: groupReplyText.trim(),
        replyToMessageId: replyToMsgId || undefined,
        gifReaction: groupGifTag || undefined,
      });
      setGroupFeedback({ type: 'ok', text: res.summary });
      setGroupReplyText('');
      setReplyToMsgId('');
    } catch (err) {
      setGroupFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to send group reply.',
      });
    } finally {
      setGroupSending(false);
    }
  }

  async function handlePauseDuration(minutes: number) {
    const targetIso = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    await onUpdateConfig({ pauseUntil: targetIso });
  }

  const filteredLogs = useMemo(() => {
    const base =
      logFilter === 'all' ? logs : logs.filter((entry) => entry.status === logFilter);
    return base.slice(0, 25);
  }, [logs, logFilter]);

  // Track which log IDs have already been displayed so newly arriving WhatsApp events animate in immediately
  const seenLogIdsRef = useRef<Set<string> | null>(null);
  const newLogIds = useMemo(() => {
    if (seenLogIdsRef.current === null) {
      return new Set<string>();
    }
    const fresh = new Set<string>();
    for (const entry of logs) {
      if (!seenLogIdsRef.current.has(entry.id)) {
        fresh.add(entry.id);
      }
    }
    return fresh;
  }, [logs]);

  useEffect(() => {
    if (seenLogIdsRef.current === null) {
      seenLogIdsRef.current = new Set(logs.map((entry) => entry.id));
      return;
    }
    for (const entry of logs) {
      seenLogIdsRef.current.add(entry.id);
    }
    if (seenLogIdsRef.current.size > 300) {
      seenLogIdsRef.current = new Set(logs.map((entry) => entry.id));
    }
  }, [logs]);

  const receivedCount = telemetry?.totalMessagesReceived ?? logs.length;
  const answeredCount = telemetry?.totalMessagesAnswered ?? repliedLogs.length;
  const gifsSentCount = telemetry?.totalReactionGifsSent ?? 0;
  const approvedContactsLabel = config.enforceServerAllowlist
    ? `${activeContacts.length} VIP`
    : String(activeContacts.length);
  const avgLatencyLabel = avgLatency > 0 ? `${avgLatency} ms` : '—';

  const recentErrors = telemetry?.recentErrors ?? [];
  const selectedGroup = groups.find((g) => g.id === selectedGroupId);

  const effectiveIsAdmin = Boolean(isAdmin || telemetry?.premium?.isAdmin || telemetry?.quota?.isAdmin);

  return (
    <MotionConfig reducedMotion="user">
    <div className="space-y-6 min-w-0">
      {telemetry?.premium && !telemetry.premium.hasAccess && !effectiveIsAdmin && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-950/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
          <div className="flex items-start gap-3 min-w-0">
            <Crown className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-semibold text-white">
                {telemetry.premium.status === 'pending_review'
                  ? 'Premium Payment Pending Verification'
                  : `Auto-Reply Locked — ₦${telemetry.premium.priceNgn.toLocaleString()}/month`}
              </p>
              <p className="text-xs text-amber-100/85">
                {telemetry.premium.status === 'pending_review'
                  ? 'Your transfer reference is awaiting admin approval. Auto-reply turns on automatically once confirmed.'
                  : `Pay to ${telemetry.premium.accountNumber} (${telemetry.premium.bankName || 'Moniepoint / OPay'} — ${telemetry.premium.accountName}) and submit proof in Settings to unlock auto-reply.`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('connect')}
            className="min-h-[38px] px-4 py-2 rounded-xl bg-amber-300 hover:bg-amber-200 text-[#05080F] text-xs font-bold shrink-0 cursor-pointer"
          >
            {telemetry.premium.status === 'pending_review' ? 'View Status' : 'Activate Plan'}
          </button>
        </div>
      )}
      {/* 3-Step Setup Guide when WhatsApp isn't linked yet */}
      {!isLinked && (
        <div className="deck-panel-accent rounded-2xl p-4 sm:p-6 space-y-4 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-semibold text-[#5FF7CE]">Quick Start · 3 Steps</p>
              <h2 className="font-display text-lg font-bold text-white">
                {waStatus.status === 'pairing'
                  ? waStatus.pairingCode
                    ? `Enter pairing code ${waStatus.pairingCode} in WhatsApp`
                    : 'Scan the QR code in WhatsApp to link'
                  : waStatus.status === 'connecting'
                    ? 'Finishing WhatsApp link connection...'
                    : 'Get your WhatsApp AI assistant live in minutes'}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('connect')}
              className="min-h-[42px] px-4 py-2 rounded-xl deck-primary-btn font-semibold text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Link2 className="w-4 h-4" />
              <span>
                {waStatus.status === 'pairing'
                  ? waStatus.pairingCode
                    ? 'View Pairing Code'
                    : 'View QR Code'
                  : 'Link WhatsApp Now'}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#5FF7CE]/15">
            <button
              type="button"
              onClick={() => onNavigate('connect')}
              className="rounded-xl bg-[#060A13]/85 border border-slate-800 hover:border-[#5FF7CE]/40 p-3 text-left transition-colors cursor-pointer"
            >
              <p className="text-[11px] font-mono text-[#5FF7CE]">Step 1</p>
              <p className="text-xs font-semibold text-white mt-0.5">Link WhatsApp</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {waStatus.status === 'pairing'
                  ? waStatus.pairingCode
                    ? 'Pairing code ready'
                    : 'QR code ready'
                  : 'Pairing code or QR scan'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowPersonalityPanel(true);
                onNavigate('rules');
              }}
              className="rounded-xl bg-[#060A13]/85 border border-slate-800 hover:border-[#5FF7CE]/40 p-3 text-left transition-colors cursor-pointer"
            >
              <p className="text-[11px] font-mono text-[#5FF7CE]">Step 2</p>
              <p className="text-xs font-semibold text-white mt-0.5">Pick Personality</p>
              <p className="text-[11px] text-slate-400 mt-0.5 capitalize">
                {currentPersonality.replace(/_/g, ' ')} · {botMode}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSandboxPanel(true);
                sandboxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              className="rounded-xl bg-[#060A13]/85 border border-slate-800 hover:border-[#5FF7CE]/40 p-3 text-left transition-colors cursor-pointer"
            >
              <p className="text-[11px] font-mono text-[#5FF7CE] flex items-center justify-between">
                <span>Step 3</span>
                {sandboxTested && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              </p>
              <p className="text-xs font-semibold text-white mt-0.5">Test Your Bot</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {sandboxTested ? 'Sandbox reply verified' : 'Try a live message below'}
              </p>
            </button>
          </div>
        </div>
      )}

      {/* Error Notifications Banner (Real Server Errors Only) */}
      {(recentErrors.length > 0 || waStatus.errorMessage) && (
        <div className="bg-rose-950/30 border border-rose-500/35 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-rose-100">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>
                Error Notifications ({recentErrors.length + (waStatus.errorMessage ? 1 : 0)})
              </span>
            </div>
            <button
              type="button"
              disabled={clearingErrors}
              onClick={async () => {
                setClearingErrors(true);
                try {
                  await onClearErrors();
                } finally {
                  setClearingErrors(false);
                }
              }}
              className="min-h-[34px] px-3 py-1 rounded-xl bg-rose-900/50 hover:bg-rose-900/80 border border-rose-500/25 text-xs font-semibold text-rose-100 whitespace-nowrap cursor-pointer"
            >
              {clearingErrors ? 'Clearing...' : 'Clear Errors'}
            </button>
          </div>
          <div className="divide-y divide-rose-500/20 border-t border-rose-500/20 max-h-44 overflow-y-auto">
            {waStatus.errorMessage && (
              <div className="text-xs text-rose-100 flex items-start justify-between gap-3 py-2.5">
                <span className="leading-relaxed">
                  Connection: {formatDisplayErrorMessage(waStatus.errorMessage)}
                </span>
              </div>
            )}
            {recentErrors.slice(0, 6).map((err) => (
              <div
                key={err.id}
                className="text-xs text-rose-100/95 flex items-start justify-between gap-3 py-2.5"
              >
                <span className="break-words [overflow-wrap:anywhere] leading-relaxed">
                  <span className="font-mono text-rose-300">{err.source}</span>
                  <span className="text-rose-500/80 mx-1.5" aria-hidden="true">·</span>
                  {formatDisplayErrorMessage(err.message)}
                </span>
                <span className="font-mono text-[11px] text-rose-300/80 shrink-0 tabular-nums">
                  {formatTime(err.timestamp)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top Row: Master Command Deck + Linked Device Quick Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch min-w-0">
        <div className="lg:col-span-7 deck-panel rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-5 min-w-0 overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 min-w-0">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#5FF7CE] tabular-nums">
                {config.botName || 'X-Corp AI'} · Uptime {uptimeFormatted} · {activeGamesCount} Active Chat Games
              </p>
              <h2 className="font-display text-xl sm:text-[26px] font-bold text-white mt-1.5 leading-tight tracking-tight">
                {!config.automationEnabled
                  ? 'Bot auto-reply is OFF'
                  : isTemporarilyPaused
                    ? `Paused until ${pauseUntilDate?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : 'Bot is reading & replying'}
              </h2>
              <p className="text-sm text-slate-400 mt-1.5 max-w-lg leading-relaxed break-words">
                {config.automationEnabled && !isTemporarilyPaused
                  ? `Personality: ${currentPersonality.replace(/_/g, ' ')} · Model: ${config.aiModel || 'gemini-3.5-flash-lite'} · ${botMode === 'private' ? 'Private (Owner Only)' : 'Public Mode'} · ${activeRules.length} keyword rules · Prefixes ${config.menuPrefix} & ${config.reactionPrefix || '.'}`
                  : 'Incoming WhatsApp messages are logged safely without sending automated replies until resumed.'}
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                onUpdateConfig({
                  automationEnabled: !config.automationEnabled,
                  pauseUntil: null,
                })
              }
              className={`min-h-[46px] px-5 py-2.5 rounded-xl font-semibold text-sm inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer ${
                config.automationEnabled && !isTemporarilyPaused
                  ? 'deck-primary-btn'
                  : 'bg-[#060A13] text-slate-200 border border-slate-700 hover:bg-slate-800'
              }`}
            >
              <Power className="w-4 h-4" />
              <span>{config.automationEnabled ? 'Bot ON' : 'Bot OFF'}</span>
            </button>
          </div>

          {/* Temporary Pause Controls (single clean row on mobile and desktop) */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-3.5 border-t border-slate-800/75">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400 shrink-0">
              <Clock className="w-3.5 h-3.5 text-[#5FF7CE]" />
              Temporary Pause
            </span>
            {isTemporarilyPaused ? (
              <button
                type="button"
                onClick={() => onUpdateConfig({ pauseUntil: null, automationEnabled: true })}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#5FF7CE]/15 border border-[#5FF7CE]/45 text-[#5FF7CE] text-xs font-semibold cursor-pointer self-start"
              >
                Resume Now
              </button>
            ) : (
              <div className="grid grid-cols-4 sm:inline-flex gap-1.5 w-full sm:w-auto">
                {[
                  { label: '15m', mins: 15 },
                  { label: '1h', mins: 60 },
                  { label: '4h', mins: 240 },
                  { label: '24h', mins: 1440 },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => void handlePauseDuration(opt.mins)}
                    className="min-h-[36px] sm:min-h-[32px] px-3 py-1 rounded-lg bg-[#060A13] hover:bg-slate-800/80 border border-slate-800/90 hover:border-slate-700 text-xs font-mono font-medium text-slate-300 cursor-pointer transition-colors"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Incoming Call Shield / Block Incoming Calls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800/80">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                  callsBlocked
                    ? 'bg-red-500/15 border-red-500/30 text-red-400'
                    : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                }`}
              >
                {callsBlocked ? (
                  <PhoneOff className="w-3.5 h-3.5" />
                ) : (
                  <PhoneCall className="w-3.5 h-3.5" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-white">Incoming Calls:</span>
                  <span
                    className={`text-xs font-semibold ${
                      callsBlocked ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {callsBlocked ? 'Blocked (Auto-Declined)' : 'Allowed'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 truncate">
                  {callsBlocked
                    ? 'WhatsApp voice & video calls are declined with a text notice.'
                    : 'Incoming WhatsApp calls ring normally on your phone.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={togglingCalls}
              onClick={async () => {
                setTogglingCalls(true);
                try {
                  if (onToggleCallBlocking) {
                    await onToggleCallBlocking(!callsBlocked);
                  } else if (onUpdateAdvancedConfig) {
                    await onUpdateAdvancedConfig({
                      capabilityToggles: {
                        ...(advancedConfig?.capabilityToggles ?? {}),
                        antiCall: !callsBlocked,
                      },
                    });
                  }
                } finally {
                  setTogglingCalls(false);
                }
              }}
              className={`min-h-[34px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all shrink-0 ${
                callsBlocked
                  ? 'bg-red-500/15 border border-red-500/40 text-red-200 hover:bg-red-500/25'
                  : 'bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200'
              }`}
            >
              {callsBlocked ? (
                <>
                  <Phone className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{togglingCalls ? 'Updating...' : 'Unblock Calls'}</span>
                </>
              ) : (
                <>
                  <PhoneOff className="w-3.5 h-3.5 text-red-400" />
                  <span>{togglingCalls ? 'Updating...' : 'Block Incoming Calls'}</span>
                </>
              )}
            </button>
          </div>

          {/* 6 Real Telemetry Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-3 pt-4 border-t border-slate-800/80 gap-4 min-w-0">
            {[
              { key: 'received', label: 'Messages Received', value: receivedCount, accent: false },
              { key: 'answered', label: 'Messages Answered', value: answeredCount, accent: false },
              { key: 'gifs', label: 'Reaction GIFs Sent', value: gifsSentCount, accent: true },
              { key: 'groups', label: 'Active Groups', value: activeGroupsCount, accent: false },
              { key: 'contacts', label: 'Approved Contacts', value: approvedContactsLabel, accent: false },
              { key: 'latency', label: 'Avg Reply Speed', value: avgLatencyLabel, accent: false },
            ].map((metric, idx) => (
              <motion.div
                key={metric.key}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.32,
                  delay: idx * 0.04,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="min-w-0"
              >
                <p className="text-xs text-slate-400 truncate">{metric.label}</p>
                <motion.p
                  key={`${metric.key}-${metric.value}`}
                  initial={{ opacity: 0.25, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                  className={`text-lg sm:text-xl font-bold font-mono tabular-nums mt-0.5 truncate ${
                    metric.accent ? 'text-[#5FF7CE]' : 'text-white'
                  }`}
                >
                  {metric.value}
                </motion.p>
              </motion.div>
            ))}
          </div>

          {/* Daily AI Quota & Smart Fallback Summary */}
          {quota && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.32, delay: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="pt-3 border-t border-slate-800/80 space-y-2 min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-300 font-medium">
                  Daily AI Quota
                  {quotaIsAdmin ? (
                    <motion.span
                      key={`admin-quota-${quota.usedToday}-${quota.mediaUsedToday}`}
                      initial={{ opacity: 0.35 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.25 }}
                      className="ml-2 text-[#5FF7CE] font-semibold"
                    >
                      Admin · Unlimited ({quota.usedToday} text · {quota.mediaUsedToday} media today)
                    </motion.span>
                  ) : (
                    <motion.span
                      key={`user-quota-${quota.usedToday}-${quota.mediaUsedToday}`}
                      initial={{ opacity: 0.35 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.25 }}
                      className="ml-2 text-slate-400 font-mono tabular-nums"
                    >
                      {quota.usedToday}/{quota.limitToday} text · {quota.mediaUsedToday}/{quota.mediaLimitToday} media
                    </motion.span>
                  )}
                </span>
                {aiHealth?.quotaPressureActive ? (
                  <span className="text-[11px] font-medium text-amber-300">
                    Concise fallback active
                  </span>
                ) : quotaIsAdmin ? (
                  <span className="text-[11px] text-[#5FF7CE]/80">No daily limit</span>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    Resets {quota.resetsAtUtc.slice(11, 16)} UTC
                  </span>
                )}
              </div>
              {!quotaIsAdmin && (
                <div className="h-1.5 w-full rounded-full bg-slate-800/90 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ease-out ${
                      quota.quotaExhausted
                        ? 'bg-rose-400'
                        : quotaPct >= 80
                          ? 'bg-amber-400'
                          : 'bg-[#5FF7CE]'
                    }`}
                    style={{ width: `${Math.max(quota.usedToday > 0 ? 3 : 0, quotaPct)}%` }}
                  />
                </div>
              )}
            </motion.div>
          )}
        </div>

        {/* Linked Device, Status & Feature Quick Toggles */}
        <div className="lg:col-span-5 deck-panel rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4 min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-100">WhatsApp Linked Device</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {isLinked
                  ? 'Connected & listening for chats, GIFs, games & statuses'
                  : 'Link once to auto-read, reply, & recover'}
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 ${
                isLinked ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {isLinked ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  {waStatus.phoneNumber
                    ? `+${waStatus.phoneNumber.replace(/^\+/, '')}`
                    : 'Linked'}
                </>
              ) : (
                <>
                  <Link2 className="w-3.5 h-3.5 text-amber-400" />
                  {waStatus.status === 'pairing'
                    ? 'Waiting'
                    : waStatus.status === 'connecting'
                      ? 'Syncing'
                      : 'Not Linked'}
                </>
              )}
            </span>
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-800/80 min-w-0">
            <button
              type="button"
              onClick={() => setShowQuickToggles((prev) => !prev)}
              className="w-full flex items-center justify-between gap-2 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer lg:hidden pb-1"
            >
              <span>Quick Device Toggles</span>
              <ChevronDown
                className={`w-4 h-4 text-[#5FF7CE] transition-transform ${
                  showQuickToggles ? 'rotate-180' : ''
                }`}
              />
            </button>
            <div className={`space-y-2 ${showQuickToggles ? 'block' : 'hidden lg:block'}`}>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                <MessageSquare className="w-3.5 h-3.5 text-[#5FF7CE] shrink-0" />
                <span className="truncate">Direct Chats &amp; Groups</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({ autoReplyPrivateChats: !config.autoReplyPrivateChats })
                  }
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    config.autoReplyPrivateChats
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  DMs {config.autoReplyPrivateChats ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoReplyGroups: !config.autoReplyGroups })}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    config.autoReplyGroups
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  Groups {config.autoReplyGroups ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                <Clock className="w-3.5 h-3.5 text-[#5FF7CE] shrink-0" />
                <span className="truncate">Unanswered DM Delay</span>
              </span>
              <select
                aria-label="Unanswered DM reply delay"
                value={config.unansweredReplyDelayMin ?? 5}
                onChange={(e) =>
                  onUpdateConfig({ unansweredReplyDelayMin: Number(e.target.value) })
                }
                className="min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#060A13] text-slate-100 border border-slate-700 focus:border-[#5FF7CE]/60 focus:outline-none cursor-pointer shrink-0"
              >
                <option value={0}>Instant</option>
                <option value={1}>1 min</option>
                <option value={2}>2 min</option>
                <option value={5}>5 min</option>
                <option value={10}>10 min</option>
                <option value={15}>15 min</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                <Eye className="w-3.5 h-3.5 text-[#5FF7CE] shrink-0" />
                <span className="truncate">WhatsApp Statuses</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoViewStatus: !config.autoViewStatus })}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    config.autoViewStatus
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  View {config.autoViewStatus ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoReactStatus: !config.autoReactStatus })}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    config.autoReactStatus
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {config.autoReactStatus
                    ? config.statusReactEmoji === 'random'
                      ? 'React Random'
                      : `React ${config.statusReactEmoji}`
                    : 'React Off'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                <ShieldCheck className="w-3.5 h-3.5 text-[#5FF7CE] shrink-0" />
                <span className="truncate">Anti-Delete &amp; View-Once</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ antiDeleteEnabled: !config.antiDeleteEnabled })}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    config.antiDeleteEnabled
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  Delete {config.antiDeleteEnabled ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({ antiViewOnceEnabled: !config.antiViewOnceEnabled })
                  }
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    config.antiViewOnceEnabled
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  1x {config.antiViewOnceEnabled ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                <Film className="w-3.5 h-3.5 text-[#5FF7CE] shrink-0" />
                <span className="truncate">
                  Reaction GIFs ({config.reactionPrefix || '.'}hug)
                </span>
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({ reactionsEnabled: !(config.reactionsEnabled ?? true) })
                }
                className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold border shrink-0 cursor-pointer ${
                  config.reactionsEnabled ?? true
                    ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                {config.reactionsEnabled ?? true ? 'On' : 'Off'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                {botMode === 'public' ? (
                  <Globe className="w-3.5 h-3.5 text-[#5FF7CE] shrink-0" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                )}
                <span className="truncate">Access Mode</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ botMode: 'public' })}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    botMode === 'public'
                      ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  Public
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ botMode: 'private' })}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    botMode === 'private'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  Private
                </button>
              </div>
            </div>

            {botMode === 'private' && (
              <div className="bg-amber-950/40 border border-amber-800/60 rounded-xl p-3 text-xs text-amber-200/90 flex items-start justify-between gap-3">
                <span className="leading-relaxed">
                  <strong className="text-amber-300">Private Mode Active:</strong> The bot is set to owner-only mode. Other contacts will not receive auto-replies. Switch to <strong className="text-[#5FF7CE]">Public</strong> if you want the bot to auto-reply to other people.
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ botMode: 'public' })}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-[#5FF7CE] font-semibold border border-[#5FF7CE]/40 shrink-0 hover:bg-emerald-500/30 cursor-pointer text-[11px]"
                >
                  Switch to Public
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('commands')}
                className="min-h-[40px] px-3 py-2 rounded-xl bg-[#060A13] hover:bg-slate-800/80 border border-slate-800 text-xs font-semibold text-white flex items-center justify-between gap-1.5 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Terminal className="w-3.5 h-3.5 text-[#5FF7CE] shrink-0" />
                  <span className="truncate">Commands</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('vault')}
                className="min-h-[40px] px-3 py-2 rounded-xl bg-[#060A13] hover:bg-slate-800/80 border border-slate-800 text-xs font-semibold text-white flex items-center justify-between gap-1.5 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Archive className="w-3.5 h-3.5 text-[#5FF7CE] shrink-0" />
                  <span className="truncate">Vault ({vaultCount})</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('capabilities')}
                className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white flex items-center justify-between gap-1.5 transition-colors cursor-pointer"
              >
                <span className="truncate">Audit</span>
                <ChevronRight className="w-3.5 h-3.5 text-[#5FF7CE] shrink-0" />
              </button>
            </div>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Personality Mode Selector */}
      <div className="deck-panel rounded-2xl p-4 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowPersonalityPanel((prev) => !prev)}
            className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-[#5FF7CE] shrink-0" />
            <h3 className="text-sm font-semibold text-slate-100">Quick AI Personality Mode</h3>
            <span className="text-xs text-slate-400 capitalize hidden sm:inline">
              · {currentPersonality.replace(/_/g, ' ')}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                showPersonalityPanel ? 'rotate-180' : ''
              }`}
            />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('rules')}
            className="text-xs font-medium text-[#5FF7CE] hover:underline whitespace-nowrap cursor-pointer"
          >
            Open Full Studio
          </button>
        </div>

        <div
          className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3 ${
            showPersonalityPanel ? '' : 'hidden'
          }`}
        >
          {QUICK_PERSONALITIES.map((mode) => {
            const active = currentPersonality === mode.value;
            return (
              <button
                key={mode.value}
                type="button"
                onClick={() => onUpdateConfig({ personalityStyle: mode.value })}
                className={`min-h-[62px] p-3.5 rounded-xl border text-left transition-all active:scale-[0.98] min-w-0 cursor-pointer ${
                  active
                    ? 'bg-[#5FF7CE]/[0.11] border-[#5FF7CE]/45 text-white shadow-[inset_0_1px_0_rgba(95,247,206,0.2)]'
                    : 'bg-[#060A13] border-slate-800/90 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div
                  className={`text-sm font-semibold truncate ${
                    active ? 'text-[#5FF7CE]' : 'text-slate-100'
                  }`}
                >
                  {mode.label}
                </div>
                <div className="text-xs text-slate-400 mt-0.5 truncate">{mode.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Quick Actions: Status Upload + Exact Group Chat Reply */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start min-w-0">
        {/* Upload Picture / Video / Text to WhatsApp Status */}
        <form
          onSubmit={handleStatusSubmit}
          className="deck-panel rounded-2xl p-4 sm:p-6 space-y-4 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowStatusPanel((prev) => !prev)}
              className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
            >
              <Upload className="w-4 h-4 text-[#5FF7CE] shrink-0" />
              <h3 className="text-sm font-semibold text-slate-100">Upload to WhatsApp Status</h3>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                  showStatusPanel ? 'rotate-180' : ''
                }`}
              />
            </button>
            <div className={`inline-flex rounded-xl bg-[#060A13] border border-slate-800 p-1 ${showStatusPanel ? '' : 'hidden'}`}>
              <button
                type="button"
                onClick={() => {
                  setStatusMode('media');
                  setStatusFeedback(null);
                }}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  statusMode === 'media'
                    ? 'bg-[#5FF7CE] text-[#041418]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Photo / Video
              </button>
              <button
                type="button"
                onClick={() => {
                  setStatusMode('text');
                  setStatusFeedback(null);
                }}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  statusMode === 'text'
                    ? 'bg-[#5FF7CE] text-[#041418]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Type className="w-3.5 h-3.5" />
                Text
              </button>
            </div>
          </div>

          <div className={showStatusPanel ? 'space-y-4' : 'hidden'}>
          {statusMode === 'media' ? (
            <div className="space-y-3">
              <input
                ref={statusFileInputRef}
                type="file"
                accept="image/*,video/*"
                onChange={handleStatusFileChange}
                className="hidden"
                id="wa-status-file-input"
              />

              {statusMediaPreview ? (
                <div className="relative rounded-xl bg-[#060A13] border border-slate-800 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                    <span className="truncate">{statusFileName || 'Selected media'}</span>
                    <button
                      type="button"
                      onClick={clearStatusMedia}
                      className="min-h-[28px] px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                      Clear
                    </button>
                  </div>
                  {statusMediaType === 'video' ? (
                    <video
                      src={statusMediaPreview}
                      controls
                      playsInline
                      className="max-h-52 w-full rounded-lg bg-black"
                    />
                  ) : (
                    <img
                      src={statusMediaPreview}
                      alt="WhatsApp status preview"
                      className="max-h-52 w-auto max-w-full mx-auto rounded-lg object-contain"
                    />
                  )}
                </div>
              ) : (
                <label
                  htmlFor="wa-status-file-input"
                  className="min-h-[110px] rounded-xl bg-[#060A13] hover:bg-slate-900/90 border border-dashed border-slate-700 hover:border-[#5FF7CE]/50 flex flex-col items-center justify-center gap-2 p-4 text-center cursor-pointer transition-colors"
                >
                  <ImageIcon className="w-6 h-6 text-[#5FF7CE]" />
                  <span className="text-xs font-semibold text-slate-200">
                    Choose a Picture or Video (up to 16 MB)
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Or open your Recovery Vault to post saved images/videos
                  </span>
                </label>
              )}

              <input
                type="text"
                value={statusCaption}
                onChange={(e) => setStatusCaption(e.target.value)}
                placeholder="Add a caption (optional)..."
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#060A13] border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]/60"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <textarea
                rows={3}
                value={statusText}
                onChange={(e) => setStatusText(e.target.value)}
                placeholder="Type what you want posted to your WhatsApp Status..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#060A13] border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]/60 resize-y"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-slate-400">Background color</span>
                <div className="flex items-center gap-2">
                  {STATUS_BG_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      aria-label={c.label}
                      onClick={() => setStatusColor(c.value)}
                      style={{ backgroundColor: c.value }}
                      className={`w-6 h-6 rounded-full border-2 cursor-pointer transition-transform ${
                        statusColor === c.value
                          ? 'border-white scale-110'
                          : 'border-transparent opacity-80 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Status Audience / Privacy Controls */}
          <div className="rounded-xl bg-[#060A13] border border-slate-800 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="wa-status-privacy-mode" className="text-xs font-medium text-slate-300">
                Who can see this status
              </label>
              <button
                type="button"
                disabled={privacySaving}
                onClick={() => void handleSavePrivacyPreset()}
                className="text-[11px] font-semibold text-[#5FF7CE] hover:underline disabled:opacity-50 cursor-pointer"
              >
                {privacySaving ? 'Saving...' : 'Save as Default'}
              </button>
            </div>
            <select
              id="wa-status-privacy-mode"
              value={privacyMode}
              onChange={(e) => {
                setPrivacyMode(e.target.value as StatusPrivacyMode);
                setPrivacyDirty(true);
              }}
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B1220] border border-slate-800 text-xs text-white focus:outline-none focus:border-[#5FF7CE]/60"
            >
              <option value="all_contacts">All Contacts</option>
              <option value="only_share_with">Only Share With...</option>
              <option value="exclude_contacts">My Contacts Except...</option>
            </select>

            {privacyMode !== 'all_contacts' && (
              <div className="space-y-2">
                <input
                  type="text"
                  value={privacyContactsInput}
                  onChange={(e) => {
                    setPrivacyContactsInput(e.target.value);
                    setPrivacyDirty(true);
                  }}
                  placeholder={
                    privacyMode === 'only_share_with'
                      ? 'Names or phone numbers (e.g. John, 2348012345678)...'
                      : 'Contacts to hide from (e.g. Boss, 2348012345678)...'
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B1220] border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]/60"
                />
                {contacts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {contacts.slice(0, 8).map((c) => {
                      const label = c.name || c.phone || '';
                      const selected = parsePrivacyContacts(privacyContactsInput).some(
                        (entry) => entry.toLowerCase() === label.toLowerCase()
                      );
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleQuickPrivacyContact(label)}
                          className={`px-2 py-1 rounded-md text-[11px] border cursor-pointer transition-colors ${
                            selected
                              ? 'bg-[#5FF7CE]/15 border-[#5FF7CE]/50 text-[#5FF7CE]'
                              : 'bg-[#0B1220] border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          {selected ? '✓ ' : '+ '}
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {statusFeedback && (
            <div
              className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                statusFeedback.type === 'ok'
                  ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-200'
                  : 'bg-red-950/50 border-red-800/60 text-red-200'
              }`}
            >
              {statusFeedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={
              !isLinked ||
              statusUploading ||
              (statusMode === 'media' ? !statusMediaPreview : !statusText.trim())
            }
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#5FF7CE] hover:bg-[#47E4BA] disabled:bg-slate-800 disabled:text-slate-500 text-[#041418] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Upload className="w-4 h-4" />
            <span>
              {!isLinked
                ? 'Link WhatsApp to Post Status'
                : statusUploading
                  ? 'Uploading Status...'
                  : 'Upload to WhatsApp Status'}
            </span>
          </button>
          </div>
        </form>

        {/* Exact Group Chat Reply Panel */}
        <form
          onSubmit={handleGroupReplySubmit}
          className="deck-panel rounded-2xl p-4 sm:p-6 space-y-4 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowGroupPanel((prev) => !prev)}
              className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
            >
              <Users className="w-4 h-4 text-[#5FF7CE] shrink-0" />
              <h3 className="text-sm font-semibold text-slate-100">Reply in Group Chat</h3>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                  showGroupPanel ? 'rotate-180' : ''
                }`}
              />
            </button>
            <button
              type="button"
              disabled={!isLinked || groupsLoading}
              onClick={() => void loadGroups()}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg bg-[#060A13] hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer ${showGroupPanel ? '' : 'hidden'}`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${groupsLoading ? 'animate-spin' : ''}`} />
              <span>{groupsLoading ? 'Loading...' : 'Refresh Groups'}</span>
            </button>
          </div>

          <div className={showGroupPanel ? 'space-y-4' : 'hidden'}>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Select WhatsApp group</label>
              <select
                value={selectedGroupId}
                onChange={(e) => {
                  setSelectedGroupId(e.target.value);
                  setReplyToMsgId('');
                }}
                disabled={!isLinked || groups.length === 0}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#060A13] border border-slate-800 text-sm text-white focus:outline-none focus:border-[#5FF7CE]/60 disabled:text-slate-500"
              >
                {groups.length === 0 ? (
                  <option value="">
                    {isLinked
                      ? groupsLoading
                        ? 'Loading your WhatsApp groups...'
                        : 'No joined groups found'
                      : 'Link WhatsApp first'}
                  </option>
                ) : (
                  groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.subject} ({g.participantsCount} members)
                    </option>
                  ))
                )}
              </select>
            </div>

            {selectedGroup && selectedGroup.recentMessages.length > 0 && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Quote-reply to a recent message (optional)
                </label>
                <select
                  value={replyToMsgId}
                  onChange={(e) => setReplyToMsgId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-[#5FF7CE]/60"
                >
                  <option value="">Send as new message in group</option>
                  {selectedGroup.recentMessages
                    .slice()
                    .reverse()
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fromMe ? 'You' : m.sender}: {m.text}
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Exact message to send (sent word-for-word)
              </label>
              <textarea
                rows={3}
                value={groupReplyText}
                onChange={(e) => setGroupReplyText(e.target.value)}
                placeholder="Type the exact text you want the bot to send in this group..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#060A13] border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#5FF7CE]/60 resize-y"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Optional GIF reaction</label>
              <select
                value={groupGifTag}
                onChange={(e) => setGroupGifTag(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#060A13] border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-[#5FF7CE]/60"
              >
                {GROUP_GIF_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {groupFeedback && (
            <div
              className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                groupFeedback.type === 'ok'
                  ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-200'
                  : 'bg-red-950/50 border-red-800/60 text-red-200'
              }`}
            >
              {groupFeedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={!isLinked || groupSending || !selectedGroupId || !groupReplyText.trim()}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#5FF7CE] hover:bg-[#47E4BA] disabled:bg-slate-800 disabled:text-slate-500 text-[#041418] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Send className="w-4 h-4" />
            <span>
              {!isLinked
                ? 'Link WhatsApp to Reply in Groups'
                : groupSending
                  ? 'Sending to Group...'
                  : 'Send Exact Reply'}
            </span>
          </button>
          </div>
        </form>
      </div>

      {/* Live AI Test Sandbox */}
      {onTestReply && (
        <form
          ref={sandboxRef}
          onSubmit={handleSandboxSubmit}
          className="deck-panel rounded-2xl p-4 sm:p-6 space-y-4 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowSandboxPanel((prev) => !prev)}
              className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-[#5FF7CE] shrink-0" />
              <h3 className="text-sm font-semibold text-slate-100">AI Test Sandbox</h3>
              <span className="text-xs text-slate-400 hidden sm:inline">
                · Preview live replies before auto-replying
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                  showSandboxPanel ? 'rotate-180' : ''
                }`}
              />
            </button>
            {sandboxResult && (
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {sandboxResult.engine} · {sandboxResult.latencyMs} ms
              </span>
            )}
          </div>

          <div className={showSandboxPanel ? 'space-y-3' : 'hidden'}>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={sandboxPrompt}
                onChange={(e) => setSandboxPrompt(e.target.value)}
                placeholder="Type a sample incoming WhatsApp message..."
                className="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-[#060A13] border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#5FF7CE]/60"
              />
              <button
                type="submit"
                disabled={sandboxLoading || !sandboxPrompt.trim()}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#5FF7CE] hover:bg-[#47E4BA] disabled:bg-slate-800 disabled:text-slate-500 text-[#041418] font-semibold text-sm inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-colors"
              >
                <Send className="w-4 h-4" />
                <span>{sandboxLoading ? 'Testing...' : 'Test Reply'}</span>
              </button>
            </div>

            {sandboxError && (
              <div className="rounded-xl bg-rose-950/35 border border-rose-500/35 p-3 text-xs text-rose-100">
                {formatDisplayErrorMessage(sandboxError)}
              </div>
            )}

            {sandboxResult && (
              <div className="rounded-xl bg-[#060A13] border border-slate-800 p-3.5 space-y-1.5">
                <p className="text-xs text-slate-100 leading-relaxed whitespace-pre-wrap">
                  {sandboxResult.reply || 'No reply generated (message was skipped by your current policy).'}
                </p>
                {sandboxResult.reason && (
                  <p className="text-[11px] text-slate-400">
                    {sandboxResult.reason}
                  </p>
                )}
              </div>
            )}
          </div>
        </form>
      )}

      {/* Live Automation & Message Logs */}
      <div className="deck-panel rounded-2xl overflow-hidden min-w-0">
        <div className="p-4 sm:p-5 border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Message &amp; Automation Logs</h3>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              Showing {filteredLogs.length} of {logs.length} recent WhatsApp &amp; command events
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-[#060A13] border border-slate-800 p-1">
              {(['all', 'replied', 'skipped', 'blocked', 'error'] as const).map((statusKey) => (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => setLogFilter(statusKey)}
                  className={`min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize cursor-pointer ${
                    logFilter === statusKey
                      ? 'bg-[#5FF7CE] text-[#041418]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {statusKey}
                </button>
              ))}
            </div>

            {logs.length > 0 && (
              <button
                type="button"
                disabled={clearingLogs}
                onClick={async () => {
                  setClearingLogs(true);
                  try {
                    await onClearLogs();
                  } finally {
                    setClearingLogs(false);
                  }
                }}
                className="min-h-[34px] px-3 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 text-slate-400" />
                {clearingLogs ? 'Clearing...' : 'Clear Logs'}
              </button>
            )}
          </div>
        </div>

        <div className="divide-y divide-slate-800/70 max-h-[420px] overflow-y-auto overflow-x-hidden">
          <AnimatePresence initial={true}>
            {filteredLogs.length === 0 ? (
              <motion.div
                key={`empty-${logFilter}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.22 }}
                className="p-8 text-center text-xs text-slate-400"
              >
                No automation logs recorded yet for this filter.
              </motion.div>
            ) : (
              filteredLogs.map((entry, index) => {
                const isIncomingNew = newLogIds.has(entry.id);
                return (
                  <motion.div
                    key={entry.id}
                    layout="position"
                    initial={
                      isIncomingNew
                        ? { opacity: 0, y: -10, backgroundColor: 'rgba(95, 247, 206, 0.08)' }
                        : { opacity: 0, y: 6 }
                    }
                    animate={{
                      opacity: 1,
                      y: 0,
                      backgroundColor: 'rgba(95, 247, 206, 0)',
                    }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{
                      opacity: {
                        duration: isIncomingNew ? 0.34 : 0.26,
                        delay: isIncomingNew ? 0 : Math.min(index * 0.02, 0.16),
                        ease: [0.22, 1, 0.36, 1],
                      },
                      y: {
                        duration: isIncomingNew ? 0.34 : 0.26,
                        delay: isIncomingNew ? 0 : Math.min(index * 0.02, 0.16),
                        ease: [0.22, 1, 0.36, 1],
                      },
                      backgroundColor: {
                        duration: 0.9,
                        ease: 'easeOut',
                      },
                      layout: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
                    }}
                    className="p-3.5 sm:px-5 sm:py-3.5 space-y-1.5 min-w-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-semibold text-white truncate max-w-[200px]">
                          {entry.contact}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span
                          className={`font-medium capitalize ${
                            entry.status === 'replied'
                              ? 'text-emerald-300'
                              : entry.status === 'error'
                                ? 'text-red-300'
                                : entry.status === 'blocked'
                                  ? 'text-amber-300'
                                  : 'text-slate-400'
                          }`}
                        >
                          {entry.status}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] text-slate-400">{entry.engine}</span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                        {entry.latencyMs > 0 && <span>{entry.latencyMs} ms</span>}
                        <span>{formatTime(entry.timestamp)}</span>
                      </div>
                    </div>

                    <p className="text-xs text-slate-300 break-words [overflow-wrap:anywhere]">
                      <span className="text-slate-500">In:</span> {entry.incomingMessage}
                    </p>
                    {entry.reply && (
                      <p className="text-xs text-[#5FF7CE]/90 break-words [overflow-wrap:anywhere]">
                        <span className="text-slate-500">Out:</span> {entry.reply}
                      </p>
                    )}
                    {entry.reason && (
                      <p className="text-[11px] text-slate-500">{entry.reason}</p>
                    )}
                  </motion.div>
                );
              })
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
    </MotionConfig>
  );
}
