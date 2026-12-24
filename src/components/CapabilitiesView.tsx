import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  PauseCircle,
  ShieldAlert,
  KeyRound,
  RefreshCw,
  PhoneCall,
  Cpu,
  Download,
  BarChart3,
  Trophy,
  Activity,
} from 'lucide-react';
import type {
  AnalyticsSnapshot,
  AuditCategory,
  AuditEventEntry,
  CapabilityAuditItem,
  CapabilityClassification,
} from '../types/bot';

interface CapabilitiesViewProps {
  onFetchCapabilities: () => Promise<{
    capabilities: CapabilityAuditItem[];
    ffmpegInstalled: boolean;
  }>;
  onToggleCapability: (toggleKey: string, enabled: boolean) => Promise<void>;
  onFetchAuditEvents?: () => Promise<AuditEventEntry[]>;
  onExportAuditCsv?: () => Promise<void>;
  onFetchAnalytics?: () => Promise<AnalyticsSnapshot>;
}

type AuditSubTab = 'capabilities' | 'timeline' | 'analytics';

const CLASSIFICATION_LABELS: Record<CapabilityClassification | 'all', string> = {
  all: 'All Capabilities',
  enabled: 'Enabled',
  available: 'Available',
  disabled: 'Disabled',
  requires_permissions: 'Needs Permissions',
  requires_external_api: 'Needs API Key',
  unsupported: 'Protocol Limit',
};

function renderStatusMeta(classification: CapabilityClassification) {
  switch (classification) {
    case 'enabled':
      return {
        label: 'Enabled',
        color: 'text-emerald-300',
        Icon: CheckCircle2,
      };
    case 'available':
      return {
        label: 'Available',
        color: 'text-[#5FF7CE]',
        Icon: CheckCircle2,
      };
    case 'disabled':
      return {
        label: 'Disabled',
        color: 'text-slate-400',
        Icon: PauseCircle,
      };
    case 'requires_permissions':
      return {
        label: 'Requires Permission',
        color: 'text-amber-300',
        Icon: ShieldAlert,
      };
    case 'requires_external_api':
      return {
        label: 'Requires Server API Key',
        color: 'text-sky-300',
        Icon: KeyRound,
      };
    case 'unsupported':
    default:
      return {
        label: 'Unsupported by WhatsApp Web',
        color: 'text-red-300',
        Icon: XCircle,
      };
  }
}

export default function CapabilitiesView({
  onFetchCapabilities,
  onToggleCapability,
  onFetchAuditEvents,
  onExportAuditCsv,
  onFetchAnalytics,
}: CapabilitiesViewProps) {
  const [subTab, setSubTab] = useState<AuditSubTab>('capabilities');

  const [capabilities, setCapabilities] = useState<CapabilityAuditItem[]>([]);
  const [ffmpegInstalled, setFfmpegInstalled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CapabilityClassification | 'all'>('all');
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  // Audit Timeline state
  const [auditEvents, setAuditEvents] = useState<AuditEventEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditFilter, setAuditFilter] = useState<'all' | AuditCategory>('all');

  // Analytics & Leaderboard state
  const [analytics, setAnalytics] = useState<AnalyticsSnapshot | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  const loadCapabilities = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await onFetchCapabilities();
      setCapabilities(data.capabilities);
      setFfmpegInstalled(data.ffmpegInstalled);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to audit bot capabilities.');
    } finally {
      setLoading(false);
    }
  }, [onFetchCapabilities]);

  const loadAuditTimeline = useCallback(async () => {
    if (!onFetchAuditEvents) return;
    setAuditLoading(true);
    setError(null);
    try {
      const list = await onFetchAuditEvents();
      setAuditEvents(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit timeline.');
    } finally {
      setAuditLoading(false);
    }
  }, [onFetchAuditEvents]);

  const loadAnalytics = useCallback(async () => {
    if (!onFetchAnalytics) return;
    setAnalyticsLoading(true);
    setError(null);
    try {
      const snap = await onFetchAnalytics();
      setAnalytics(snap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load analytics.');
    } finally {
      setAnalyticsLoading(false);
    }
  }, [onFetchAnalytics]);

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  useEffect(() => {
    if (subTab === 'timeline') void loadAuditTimeline();
    if (subTab === 'analytics') void loadAnalytics();
  }, [subTab, loadAuditTimeline, loadAnalytics]);

  async function handleToggle(item: CapabilityAuditItem) {
    if (!item.controllable || !item.toggleKey || togglingKey) return;
    setTogglingKey(item.toggleKey);
    try {
      await onToggleCapability(item.toggleKey, !item.enabled);
      await loadCapabilities();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update capability.');
    } finally {
      setTogglingKey(null);
    }
  }

  function handleExportAuditJson() {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), events: auditEvents }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xcorp-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const filtered = capabilities.filter((c) =>
    filter === 'all' ? true : c.classification === filter
  );

  const filteredAudit = auditEvents.filter((ev) =>
    auditFilter === 'all' ? true : ev.category === auditFilter
  );

  return (
    <div className="space-y-6 min-w-0">
      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-3 sm:inline-grid sm:grid-cols-3 gap-1.5 p-1.5 bg-[#0B1220] border border-slate-800/90 rounded-2xl w-full sm:w-auto">
        {(
          [
            { id: 'capabilities', label: 'Capabilities' },
            { id: 'timeline', label: 'Audit Timeline' },
            { id: 'analytics', label: 'Analytics & Ranks' },
          ] as Array<{ id: AuditSubTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`min-h-[40px] px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap truncate cursor-pointer ${
              subTab === tab.id ? 'bg-[#5FF7CE] text-[#041418]' : 'text-slate-300 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subTab === 'capabilities' && (
        <>
      {/* Header & Engine Readiness */}
      <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#5FF7CE]/12 border border-[#5FF7CE]/30 flex items-center justify-center shrink-0">
              <Cpu className="w-5 h-5 text-[#5FF7CE]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white">Capability & Protocol Audit</h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Real-time classification of every X-Corp AI feature, media processor, permission requirement, and WhatsApp Web protocol boundary.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadCapabilities()}
            disabled={loading}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Audit
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-slate-800/80">
          <div className="p-3.5 rounded-xl bg-[#060A13] border border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">FFmpeg Media Engine</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Handles MP4 GIF conversion, H.264 status video transcoding & thumbnails
              </p>
            </div>
            <span
              className={`text-xs font-semibold shrink-0 ${
                ffmpegInstalled ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {ffmpegInstalled ? 'Installed' : 'Not Found'}
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-[#060A13] border border-slate-800 flex items-start gap-3">
            <PhoneCall className="w-4 h-4 text-[#5FF7CE] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">
                WhatsApp Call Commands (.call & .video)
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                Voice & video calls run as WhatsApp bot commands only—requiring explicit{' '}
                <span className="font-mono text-slate-200">.confirmcall</span> confirmation. Live call links work via WhatsApp Web; direct silent WebRTC dial-out is honestly reported as unsupported.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(CLASSIFICATION_LABELS) as Array<CapabilityClassification | 'all'>).map(
          (key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === key
                  ? 'bg-[#5FF7CE] text-[#041418] border-[#5FF7CE]'
                  : 'bg-[#0B1220] text-slate-300 border-slate-800 hover:border-slate-700'
              }`}
            >
              {CLASSIFICATION_LABELS[key]}
            </button>
          )
        )}
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-950/60 border border-red-800/70 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Capability Rows */}
      <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl overflow-hidden divide-y divide-slate-800/80">
        {loading && capabilities.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            Auditing live bot capabilities...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            No capabilities match the selected filter.
          </div>
        ) : (
          filtered.map((item) => {
            const meta = renderStatusMeta(item.classification);
            const StatusIcon = meta.Icon;
            const isToggling = item.toggleKey && togglingKey === item.toggleKey;

            return (
              <div
                key={item.id}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-sm font-semibold text-white">{item.name}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="text-slate-400">{item.category}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className={`inline-flex items-center gap-1 font-medium ${meta.color}`}>
                      <StatusIcon className="w-3.5 h-3.5 shrink-0" />
                      {meta.label}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{item.description}</p>
                  {item.note && (
                    <p className="text-[11px] text-slate-400">{item.note}</p>
                  )}
                </div>

                {item.controllable && item.toggleKey && (
                  <button
                    type="button"
                    disabled={Boolean(isToggling)}
                    onClick={() => void handleToggle(item)}
                    className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      item.enabled
                        ? 'bg-[#5FF7CE]/15 text-[#5FF7CE] border-[#5FF7CE]/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {isToggling ? 'Updating...' : item.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
        </>
      )}

      {/* Sub-tab 2: Audit Timeline */}
      {subTab === 'timeline' && (
        <div className="space-y-5 min-w-0">
          <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#5FF7CE]/12 border border-[#5FF7CE]/30 flex items-center justify-center shrink-0">
                  <Activity className="w-5 h-5 text-[#5FF7CE]" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">System &amp; AI Failover Audit Timeline</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Tracks Gemini failovers, retries, WhatsApp socket reconnects, API errors, security events &amp; admin changes.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onExportAuditCsv && (
                  <button
                    type="button"
                    onClick={() => void onExportAuditCsv()}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#5FF7CE]" />
                    Export CSV
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportAuditJson}
                  disabled={auditEvents.length === 0}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export JSON
                </button>
                <button
                  type="button"
                  onClick={() => void loadAuditTimeline()}
                  disabled={auditLoading}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#5FF7CE] hover:bg-[#47E4BA] text-[#041418] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-800/80">
              {(
                [
                  { id: 'all', label: 'All Events' },
                  { id: 'ai_failover', label: 'AI Failovers' },
                  { id: 'api_error', label: 'API Errors' },
                  { id: 'connection', label: 'WhatsApp Link' },
                  { id: 'admin', label: 'Admin Actions' },
                  { id: 'security', label: 'Security / Rate-Limit' },
                ] as Array<{ id: 'all' | AuditCategory; label: string }>
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setAuditFilter(pill.id)}
                  className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-semibold border cursor-pointer ${
                    auditFilter === pill.id
                      ? 'bg-[#5FF7CE] text-[#041418] border-[#5FF7CE]'
                      : 'bg-[#060A13] text-slate-300 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl overflow-hidden divide-y divide-slate-800/80">
            {auditLoading && auditEvents.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading audit events...</div>
            ) : filteredAudit.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No audit events recorded for this filter yet.
              </div>
            ) : (
              filteredAudit.map((ev) => (
                <div key={ev.id} className="p-4 sm:p-5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-semibold uppercase tracking-wide ${
                          ev.category === 'api_error' || ev.category === 'security'
                            ? 'text-red-300'
                            : ev.category === 'ai_failover'
                              ? 'text-amber-300'
                              : 'text-[#5FF7CE]'
                        }`}
                      >
                        {ev.category}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="font-mono text-slate-300">{ev.source}</span>
                      {ev.modelUsed && (
                        <>
                          <span className="text-slate-600">·</span>
                          <span className="font-mono text-sky-300">{ev.modelUsed}</span>
                        </>
                      )}
                      {typeof ev.retries === 'number' && ev.retries > 0 && (
                        <>
                          <span className="text-slate-600">·</span>
                          <span className="font-mono text-amber-300">{ev.retries} retries</span>
                        </>
                      )}
                    </div>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {new Date(ev.timestamp).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-sm text-white font-medium break-words [overflow-wrap:anywhere]">
                    {ev.summary}
                  </p>
                  {ev.details && (
                    <p className="text-xs font-mono text-slate-400 break-words [overflow-wrap:anywhere]">
                      {ev.details}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Sub-tab 3: Analytics & Leaderboard */}
      {subTab === 'analytics' && (
        <div className="space-y-6 min-w-0">
          <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#5FF7CE]/12 border border-[#5FF7CE]/30 flex items-center justify-center shrink-0">
                <BarChart3 className="w-5 h-5 text-[#5FF7CE]" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">Live Usage Analytics &amp; Leaderboard</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Daily performance metrics, top bot commands, API rate-limit protection, and Fun Arena rankings.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadAnalytics()}
              disabled={analyticsLoading}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-2 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${analyticsLoading ? 'animate-spin' : ''}`} />
              Refresh Stats
            </button>
          </div>

          {analyticsLoading && !analytics ? (
            <div className="p-8 rounded-2xl bg-[#0B1220] border border-slate-800 text-center text-xs text-slate-400">
              Loading analytics...
            </div>
          ) : analytics ? (
            <>
              {/* Key Metrics Row */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { label: 'Received', val: analytics.totalReceived, color: 'text-white' },
                  { label: 'Answered', val: analytics.totalAnswered, color: 'text-[#5FF7CE]' },
                  { label: 'GIFs Sent', val: analytics.totalGifs, color: 'text-sky-300' },
                  { label: 'Games Played', val: analytics.totalGames, color: 'text-emerald-300' },
                  { label: 'Total Errors', val: analytics.totalErrors, color: 'text-amber-300' },
                  {
                    label: 'Blocked Req',
                    val: analytics.rateLimitStats?.blockedRequests ?? 0,
                    color: 'text-red-300',
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="p-4 rounded-2xl bg-[#0B1220] border border-slate-800/90 space-y-1"
                  >
                    <p className="text-[11px] text-slate-400">{stat.label}</p>
                    <p className={`text-xl font-mono font-bold tabular-nums ${stat.color}`}>
                      {stat.val}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Top Commands */}
                <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-5 space-y-4">
                  <h3 className="text-sm font-semibold text-white">Top Used Commands</h3>
                  {analytics.topCommands.length === 0 ? (
                    <p className="text-xs text-slate-400">No commands executed yet.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {analytics.topCommands.map((item) => {
                        const max = analytics.topCommands[0]?.count || 1;
                        const pct = Math.max(8, Math.round((item.count / max) * 100));
                        return (
                          <div key={item.command} className="space-y-1">
                            <div className="flex items-center justify-between text-xs font-mono">
                              <span className="text-[#5FF7CE]">.{item.command}</span>
                              <span className="text-slate-300 tabular-nums">{item.count}</span>
                            </div>
                            <div className="h-2 rounded-full bg-[#060A13] overflow-hidden">
                              <div
                                className="h-full bg-[#5FF7CE] rounded-full"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Game Arena Leaderboard */}
                <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-amber-300" />
                    <h3 className="text-sm font-semibold text-white">Fun Arena Leaderboard</h3>
                  </div>
                  {analytics.leaderboard.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      No game scores recorded yet. Play .quiz, .wordle, .scramble, or .ttt in WhatsApp!
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-800/70">
                      {analytics.leaderboard.map((entry, idx) => (
                        <div
                          key={entry.playerKey}
                          className="py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="font-mono font-bold text-[#5FF7CE] w-6">#{idx + 1}</span>
                            <span className="text-slate-100 font-semibold truncate">
                              {entry.playerName}
                            </span>
                          </div>
                          <div className="font-mono text-slate-300 tabular-nums shrink-0">
                            <span className="text-[#5FF7CE] font-bold">{entry.points} pts</span>
                            <span className="text-slate-500"> · {entry.wins}W / {entry.gamesPlayed}G</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Daily Metrics Breakdown */}
              <div className="bg-[#0B1220] border border-slate-800/90 rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800/80">
                  <h3 className="text-sm font-semibold text-white">Daily Activity &amp; Latency (Last 14 Days)</h3>
                </div>
                {analytics.dailyMetrics.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    Daily activity counters populate as messages arrive.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/70">
                    {analytics.dailyMetrics
                      .slice()
                      .reverse()
                      .map((day) => (
                        <div
                          key={day.date}
                          className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs font-mono"
                        >
                          <span className="text-white font-semibold">{day.date}</span>
                          <div className="flex flex-wrap items-center gap-4 tabular-nums text-slate-300">
                            <span>Rx: {day.received}</span>
                            <span className="text-[#5FF7CE]">Tx: {day.answered}</span>
                            <span>GIFs: {day.gifs}</span>
                            <span>Games: {day.games}</span>
                            <span className={day.errors > 0 ? 'text-red-300' : 'text-slate-400'}>
                              Err: {day.errors}
                            </span>
                            <span className="text-sky-300">{day.avgLatencyMs}ms avg</span>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
