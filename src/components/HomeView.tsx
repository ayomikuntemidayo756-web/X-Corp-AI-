import React from 'react';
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
} from 'lucide-react';
import type {
  ActivityLogEntry,
  ApprovedContact,
  BotConfig,
  ReplyRule,
  TonePreset,
  WhatsAppLinkStatus,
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
}

const QUICK_MODES: Array<{ value: TonePreset; label: string; desc: string }> = [
  { value: 'casual', label: 'Personal', desc: 'Warm, natural replies' },
  { value: 'professional', label: 'Work', desc: 'Polite & structured' },
  { value: 'busy', label: 'Driving / Busy', desc: 'Quick heads-up' },
  { value: 'concise', label: 'Ultra-Short', desc: 'Brief direct answers' },
  { value: 'custom', label: 'Custom', desc: 'Your system prompt' },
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
    </div>
  );
}
