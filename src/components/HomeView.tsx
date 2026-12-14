import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Power,
  ChevronRight,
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
} from 'lucide-react';
import type {
  ActivityLogEntry,
  ApprovedContact,
  BotConfig,
  PostWhatsAppStatusPayload,
  ReplyRule,
  SendGroupReplyPayload,
  StatusPrivacyMode,
  TonePreset,
  WhatsAppGroupInfo,
  WhatsAppLinkStatus,
  WhatsAppStatusPrivacy,
} from '../types/bot';

interface HomeViewProps {
  config: BotConfig;
  contacts: ApprovedContact[];
  rules: ReplyRule[];
  logs: ActivityLogEntry[];
  vaultCount?: number;
  waStatus: WhatsAppLinkStatus;
  onUpdateConfig: (patch: Partial<BotConfig>) => Promise<void>;
  onNavigate: (tab: 'vault' | 'rules' | 'connect') => void;
  onPostStatus: (payload: PostWhatsAppStatusPayload) => Promise<{ summary: string }>;
  onSaveStatusPrivacy: (privacy: WhatsAppStatusPrivacy) => Promise<void>;
  onFetchGroups: () => Promise<WhatsAppGroupInfo[]>;
  onSendGroupReply: (payload: SendGroupReplyPayload) => Promise<{ summary: string }>;
}

const QUICK_MODES: Array<{ value: TonePreset; label: string; desc: string }> = [
  { value: 'casual', label: 'Personal', desc: 'Warm, natural replies' },
  { value: 'professional', label: 'Work', desc: 'Polite & structured' },
  { value: 'busy', label: 'Driving / Busy', desc: 'Quick heads-up' },
  { value: 'concise', label: 'Ultra-Short', desc: 'Brief direct answers' },
  { value: 'custom', label: 'Custom', desc: 'Your system prompt' },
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
  { value: 'thumbsup', label: 'Attach Thumbs Up GIF' },
  { value: 'smile', label: 'Attach Smile GIF' },
  { value: 'cheers', label: 'Attach Cheers GIF' },
];

export default function HomeView({
  config,
  contacts,
  rules,
  logs,
  vaultCount = 0,
  waStatus,
  onUpdateConfig,
  onNavigate,
  onPostStatus,
  onSaveStatusPrivacy,
  onFetchGroups,
  onSendGroupReply,
}: HomeViewProps) {
  const repliedLogs = logs.filter((l) => l.status === 'replied');
  const activeContacts = contacts.filter((c) => c.enabled);
  const activeRules = rules.filter((r) => r.enabled);
  const avgLatency =
    repliedLogs.length > 0
      ? Math.round(repliedLogs.reduce((sum, item) => sum + item.latencyMs, 0) / repliedLogs.length)
      : 0;
  const isLinked = waStatus.status === 'connected';
  const botMode = config.botMode || 'public';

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
      const contactList = privacyMode === 'all_contacts' ? [] : parsePrivacyContacts(privacyContactsInput);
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

  const selectedGroup = groups.find((g) => g.id === selectedGroupId);

  return (
    <div className="space-y-6 min-w-0">
      {/* Guided Setup Strip when WhatsApp isn't linked yet */}
      {!isLinked && (
        <div className="bg-gradient-to-r from-[#0E1D2D] via-[#0E1626] to-[#0E1626] border border-[#6EF7D2]/30 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-semibold text-[#6EF7D2]">Ready to Connect</p>
            <h2 className="font-display text-lg font-bold text-white">
              {waStatus.status === 'pairing'
                ? `Enter pairing code ${waStatus.pairingCode} in WhatsApp`
                : waStatus.status === 'connecting'
                  ? 'Finishing WhatsApp link connection...'
                  : 'Link your WhatsApp number to start auto-replying'}
            </h2>
            <p className="text-xs text-slate-300 leading-relaxed max-w-xl">
              Works for any WhatsApp account—just enter your phone number to generate an 8-character code and enter it in WhatsApp Linked Devices.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('connect')}
            className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#6EF7D2] hover:bg-[#57e5bf] text-[#07131C] font-semibold text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Link2 className="w-4 h-4" />
            <span>{waStatus.status === 'pairing' ? 'View Pairing Code' : 'Link WhatsApp Now'}</span>
          </button>
        </div>
      )}

      {/* Top Row: Master Control + Linked WhatsApp Quick Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch min-w-0">
        <div className="lg:col-span-7 bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-6 min-w-0 overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 min-w-0">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#6EF7D2]">WhatsApp Auto-Responder</p>
              <h2 className="font-display text-xl sm:text-[26px] font-bold text-white mt-1 leading-tight">
                {config.automationEnabled
                  ? 'Bot is reading & replying'
                  : 'Auto-reply is paused'}
              </h2>
              <p className="text-sm text-slate-300 mt-1.5 max-w-md leading-relaxed break-words">
                {config.automationEnabled
                  ? `Replying in ${config.tone} mode under ${config.maxWords} words with ${activeRules.length} custom rules.`
                  : 'Incoming messages will be logged without sending an automatic reply.'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onUpdateConfig({ automationEnabled: !config.automationEnabled })}
              className={`min-h-[46px] px-4 py-2.5 rounded-2xl font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] shrink-0 cursor-pointer ${
                config.automationEnabled
                  ? 'bg-[#6EF7D2] text-[#07131C] hover:bg-[#57e5bf]'
                  : 'bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700'
              }`}
            >
              <Power className="w-4 h-4" />
              <span>{config.automationEnabled ? 'Active' : 'Paused'}</span>
            </button>
          </div>

          <div className="grid grid-cols-3 pt-4 border-t border-slate-800/80 gap-3 sm:gap-4 min-w-0">
            <div className="min-w-0">
              <p className="text-xs text-slate-400 truncate">Replies Sent</p>
              <p className="text-base sm:text-xl font-bold text-white font-mono tabular-nums mt-0.5 truncate">
                {repliedLogs.length}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-slate-400 truncate">Audience</p>
              <p className="text-base sm:text-xl font-bold text-white font-mono tabular-nums mt-0.5 truncate">
                {config.enforceServerAllowlist ? `${activeContacts.length} VIP` : 'Everyone'}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-slate-400 truncate">Avg Speed</p>
              <p className="text-base sm:text-xl font-bold text-white font-mono tabular-nums mt-0.5 truncate">
                {avgLatency > 0 ? `${avgLatency} ms` : '—'}
              </p>
            </div>
          </div>
        </div>

        {/* Linked Device, Status & Recovery Toggles */}
        <div className="lg:col-span-5 bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4 min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-100">WhatsApp Linked Device</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {isLinked
                  ? 'Connected & listening for chats + statuses'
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
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                <MessageSquare className="w-3.5 h-3.5 text-[#6EF7D2] shrink-0" />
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
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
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
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  Groups {config.autoReplyGroups ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                <Eye className="w-3.5 h-3.5 text-[#6EF7D2] shrink-0" />
                <span className="truncate">WhatsApp Statuses</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ autoViewStatus: !config.autoViewStatus })}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    config.autoViewStatus
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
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
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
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
                <ShieldCheck className="w-3.5 h-3.5 text-[#6EF7D2] shrink-0" />
                <span className="truncate">Anti-Delete &amp; View-Once</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ antiDeleteEnabled: !config.antiDeleteEnabled })}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    config.antiDeleteEnabled
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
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
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  1x {config.antiViewOnceEnabled ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                {botMode === 'public' ? (
                  <Globe className="w-3.5 h-3.5 text-[#6EF7D2] shrink-0" />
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
                      ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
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

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300 inline-flex items-center gap-2 min-w-0 truncate">
                <Terminal className="w-3.5 h-3.5 text-[#6EF7D2] shrink-0" />
                <span className="truncate">Bot Menu ({config.menuPrefix}menu)</span>
              </span>
              <button
                type="button"
                onClick={() => onUpdateConfig({ menuEnabled: !config.menuEnabled })}
                className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold border shrink-0 cursor-pointer ${
                  config.menuEnabled
                    ? 'bg-[#6EF7D2]/15 text-[#6EF7D2] border-[#6EF7D2]/40'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                {config.menuEnabled ? 'On' : 'Off'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('vault')}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#080D18] hover:bg-slate-800/80 border border-slate-800 text-xs font-semibold text-white flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Archive className="w-3.5 h-3.5 text-[#6EF7D2] shrink-0" />
                  <span className="truncate">Vault ({vaultCount})</span>
                </span>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('connect')}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span className="truncate">{isLinked ? 'Manage Link' : 'Pair Device'}</span>
                <ChevronRight className="w-4 h-4 text-[#6EF7D2] shrink-0" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Reply Mode Selector */}
      <div className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[#6EF7D2] shrink-0" />
            <h3 className="text-sm font-semibold text-slate-100">Quick Reply Mode</h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('rules')}
            className="text-xs font-medium text-[#6EF7D2] hover:underline whitespace-nowrap cursor-pointer"
          >
            Edit Rules &amp; Status
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
          {QUICK_MODES.map((mode) => {
            const active = config.tone === mode.value;
            return (
              <button
                key={mode.value}
                type="button"
                onClick={() => onUpdateConfig({ tone: mode.value })}
                className={`min-h-[62px] p-3.5 rounded-xl border text-left transition-all active:scale-[0.98] min-w-0 cursor-pointer ${
                  active
                    ? 'bg-[#6EF7D2]/14 border-[#6EF7D2]/50 text-white'
                    : 'bg-[#080D18] border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div
                  className={`text-sm font-semibold truncate ${
                    active ? 'text-[#6EF7D2]' : 'text-slate-100'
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
          className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Upload className="w-4 h-4 text-[#6EF7D2] shrink-0" />
              <h3 className="text-sm font-semibold text-slate-100">Upload to WhatsApp Status</h3>
            </div>
            <div className="inline-flex rounded-xl bg-[#080D18] border border-slate-800 p-1">
              <button
                type="button"
                onClick={() => {
                  setStatusMode('media');
                  setStatusFeedback(null);
                }}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  statusMode === 'media'
                    ? 'bg-[#6EF7D2] text-[#07131C]'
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
                    ? 'bg-[#6EF7D2] text-[#07131C]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Type className="w-3.5 h-3.5" />
                Text
              </button>
            </div>
          </div>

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
                <div className="relative rounded-xl bg-[#080D18] border border-slate-800 p-2.5 space-y-2">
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
                  className="min-h-[110px] rounded-xl bg-[#080D18] hover:bg-slate-900/90 border border-dashed border-slate-700 hover:border-[#6EF7D2]/50 flex flex-col items-center justify-center gap-2 p-4 text-center cursor-pointer transition-colors"
                >
                  <ImageIcon className="w-6 h-6 text-[#6EF7D2]" />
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
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#080D18] border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]/60"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <textarea
                rows={3}
                value={statusText}
                onChange={(e) => setStatusText(e.target.value)}
                placeholder="Type what you want posted to your WhatsApp Status..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#080D18] border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]/60 resize-y"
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
          <div className="rounded-xl bg-[#080D18] border border-slate-800 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="wa-status-privacy-mode" className="text-xs font-medium text-slate-300">
                Who can see this status
              </label>
              <button
                type="button"
                disabled={privacySaving}
                onClick={() => void handleSavePrivacyPreset()}
                className="text-[11px] font-semibold text-[#6EF7D2] hover:underline disabled:opacity-50 cursor-pointer"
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
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0E1626] border border-slate-800 text-xs text-white focus:outline-none focus:border-[#6EF7D2]/60"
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
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0E1626] border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]/60"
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
                              ? 'bg-[#6EF7D2]/15 border-[#6EF7D2]/50 text-[#6EF7D2]'
                              : 'bg-[#0E1626] border-slate-800 text-slate-300 hover:border-slate-700'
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
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6EF7D2] hover:bg-[#57e5bf] disabled:bg-slate-800 disabled:text-slate-500 text-[#07131C] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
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
        </form>

        {/* Exact Group Chat Reply Panel */}
        <form
          onSubmit={handleGroupReplySubmit}
          className="bg-[#0E1626] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-[#6EF7D2] shrink-0" />
              <h3 className="text-sm font-semibold text-slate-100">Reply in Group Chat</h3>
            </div>
            <button
              type="button"
              disabled={!isLinked || groupsLoading}
              onClick={() => void loadGroups()}
              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#080D18] hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${groupsLoading ? 'animate-spin' : ''}`} />
              <span>{groupsLoading ? 'Loading...' : 'Refresh Groups'}</span>
            </button>
          </div>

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
                className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D18] border border-slate-800 text-sm text-white focus:outline-none focus:border-[#6EF7D2]/60 disabled:text-slate-500"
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
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#080D18] border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-[#6EF7D2]/60"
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
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#080D18] border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#6EF7D2]/60 resize-y"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Optional GIF reaction</label>
              <select
                value={groupGifTag}
                onChange={(e) => setGroupGifTag(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#080D18] border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-[#6EF7D2]/60"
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
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6EF7D2] hover:bg-[#57e5bf] disabled:bg-slate-800 disabled:text-slate-500 text-[#07131C] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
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
        </form>
      </div>
    </div>
  );
}
