import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  PowerOff,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { AdminAccountSummary, AdminOverviewSnapshot } from '../types/bot';

interface AdminViewProps {
  onFetchOverview: () => Promise<AdminOverviewSnapshot>;
  onDisconnectSession?: (accountKey: string) => Promise<void>;
  onResetQuota?: (accountKey: string) => Promise<void>;
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export default function AdminView({
  onFetchOverview,
  onDisconnectSession,
  onResetQuota,
}: AdminViewProps) {
  const [data, setData] = useState<AdminOverviewSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmDisconnectKey, setConfirmDisconnectKey] = useState<string | null>(null);

  const load = useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const snapshot = await onFetchOverview();
        setData(snapshot);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load admin overview.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onFetchOverview]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const handleDisconnect = async (acc: AdminAccountSummary) => {
    if (!onDisconnectSession || !acc.accountKey) return;
    if (confirmDisconnectKey !== acc.accountKey) {
      setConfirmDisconnectKey(acc.accountKey);
      return;
    }
    setBusyAction(`disconnect:${acc.accountKey}`);
    setError(null);
    setNotice(null);
    try {
      await onDisconnectSession(acc.accountKey);
      setConfirmDisconnectKey(null);
      setNotice(`Disconnected session for ${acc.maskedEmail || acc.uidPrefix}.`);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disconnect session.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetQuota = async (acc: AdminAccountSummary) => {
    if (!onResetQuota || !acc.accountKey) return;
    setBusyAction(`quota:${acc.accountKey}`);
    setError(null);
    setNotice(null);
    try {
      await onResetQuota(acc.accountKey);
      setNotice(`Reset daily AI quota for ${acc.maskedEmail || acc.uidPrefix}.`);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset user quota.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-5 min-w-0">
      <div className="deck-panel rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#5FF7CE]">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Verified Admin Console</span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight">
            System Overview &amp; Quotas
          </h2>
          <p className="text-xs text-slate-400">
            Aggregate health and session controls across loaded accounts. Private chats, contacts, and phone numbers are never shown.
          </p>
        </div>

        <button
          type="button"
          disabled={loading || refreshing}
          onClick={() => void load(true)}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#060A13] hover:bg-slate-800 border border-slate-700 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 disabled:opacity-50 shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 text-[#5FF7CE] ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {error && (
        <div className="bg-rose-950/35 border border-rose-500/35 rounded-2xl p-4 flex items-center gap-3 text-sm text-rose-100">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="bg-emerald-950/35 border border-emerald-500/35 rounded-2xl p-4 flex items-center gap-3 text-sm text-emerald-100">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading && !data ? (
        <div className="deck-panel rounded-2xl p-8 flex items-center justify-center">
          <div className="w-7 h-7 rounded-full border-2 border-[#5FF7CE] border-t-transparent animate-spin" />
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="deck-panel rounded-2xl p-4">
              <p className="text-xs text-slate-400">Loaded Accounts</p>
              <p className="text-2xl font-bold text-white font-mono tabular-nums mt-1">
                {data.totalAccountsLoaded}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {data.connectedSessions}
                {typeof data.maxSessions === 'number' ? `/${data.maxSessions}` : ''} WhatsApp connected
              </p>
            </div>
            <div className="deck-panel rounded-2xl p-4">
              <p className="text-xs text-slate-400">Daily Limits</p>
              <p className="text-2xl font-bold text-[#5FF7CE] font-mono tabular-nums mt-1">
                {data.dailyAiLimit}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Text / day · {data.dailyMediaLimit} media
              </p>
            </div>
            <div className="deck-panel rounded-2xl p-4">
              <p className="text-xs text-slate-400">Blocked Requests</p>
              <p className="text-2xl font-bold text-white font-mono tabular-nums mt-1">
                {data.totalBlockedRequests}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Rate-limit protections</p>
            </div>
            <div className="deck-panel rounded-2xl p-4">
              <p className="text-xs text-slate-400">Server Uptime</p>
              <p className="text-2xl font-bold text-white font-mono tabular-nums mt-1">
                {formatDuration(data.uptimeSeconds)}
              </p>
              <p
                className={`text-[11px] mt-1 font-medium ${
                  data.aiHealth.quotaPressureActive ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {data.aiHealth.quotaPressureActive ? 'Concise fallback active' : 'Normal capacity'}
              </p>
            </div>
          </div>

          <div className="deck-panel rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#5FF7CE]" />
                <h3 className="text-sm font-semibold text-white">AI Model Health</h3>
              </div>
              <span className="text-xs text-slate-400 font-mono">
                Primary: {data.aiHealth.primaryModel}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {data.aiHealth.models.map((m) => {
                const healthy = m.status === 'healthy';
                return (
                  <div
                    key={m.model}
                    className={`rounded-xl border p-4 space-y-2 ${
                      healthy
                        ? 'bg-[#060A13] border-slate-800'
                        : 'bg-amber-950/25 border-amber-500/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-100 truncate">
                        {m.model}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
                          healthy ? 'text-emerald-300' : 'text-amber-300'
                        }`}
                      >
                        {healthy ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Healthy
                          </>
                        ) : (
                          <>
                            <Activity className="w-3.5 h-3.5" />
                            {m.cooldownSecondsRemaining}s
                          </>
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums">
                      <span>OK: {m.totalSuccesses}</span>
                      <span>Fail: {m.totalFailures}</span>
                    </div>
                    {m.lastError && (
                      <p className="text-[11px] text-amber-200/85 leading-relaxed line-clamp-2">
                        {m.lastError}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="deck-panel rounded-2xl overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-800/80 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#5FF7CE]" />
                <h3 className="text-sm font-semibold text-white">Active Accounts</h3>
              </div>
              <span className="text-xs text-slate-400 tabular-nums">
                {data.accounts.length} loaded
              </span>
            </div>

            {data.accounts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No active accounts loaded in server memory yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800/80 text-slate-400 font-medium">
                      <th className="py-3 px-4">Account</th>
                      <th className="py-3 px-4">Role</th>
                      <th className="py-3 px-4">WhatsApp</th>
                      <th className="py-3 px-4 text-right">Text Today</th>
                      <th className="py-3 px-4 text-right">Media Today</th>
                      <th className="py-3 px-4 text-right">Answered</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {data.accounts.map((acc) => {
                      const rowKey = acc.accountKey || acc.uidPrefix;
                      const isSessionActive =
                        acc.status === 'connected' ||
                        acc.status === 'connecting' ||
                        acc.status === 'pairing';
                      const isConfirming =
                        Boolean(acc.accountKey) && confirmDisconnectKey === acc.accountKey;
                      const disconnecting =
                        Boolean(acc.accountKey) && busyAction === `disconnect:${acc.accountKey}`;
                      const resetting =
                        Boolean(acc.accountKey) && busyAction === `quota:${acc.accountKey}`;
                      const canReset =
                        Boolean(onResetQuota && acc.accountKey) &&
                        (acc.usedToday > 0 || acc.mediaUsedToday > 0);
                      const canDisconnect =
                        Boolean(onDisconnectSession && acc.accountKey) && isSessionActive;

                      return (
                        <tr key={rowKey} className="hover:bg-slate-800/30">
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-100">
                              {acc.maskedEmail || 'Account'}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {acc.uidPrefix}…
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`font-semibold ${
                                acc.isAdmin ? 'text-[#5FF7CE]' : 'text-slate-300'
                              }`}
                            >
                              {acc.isAdmin ? 'Admin' : 'Standard'}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`capitalize ${
                                acc.status === 'connected'
                                  ? 'text-emerald-300'
                                  : acc.status === 'error'
                                    ? 'text-rose-300'
                                    : 'text-slate-400'
                              }`}
                            >
                              {acc.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-100">
                            {acc.usedToday}
                            {!acc.isAdmin ? `/${data.dailyAiLimit}` : ''}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                            {acc.mediaUsedToday}
                            {!acc.isAdmin ? `/${data.dailyMediaLimit}` : ''}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                            {acc.totalAnswered}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {onResetQuota && acc.accountKey && (
                                <button
                                  type="button"
                                  disabled={!canReset || resetting || disconnecting}
                                  onClick={() => void handleResetQuota(acc)}
                                  className="min-h-[30px] px-2.5 py-1 rounded-lg border border-slate-700 bg-[#060A13] hover:bg-slate-800 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                                >
                                  <RotateCcw
                                    className={`w-3 h-3 text-[#5FF7CE] ${resetting ? 'animate-spin' : ''}`}
                                  />
                                  <span>{resetting ? 'Resetting...' : 'Reset Quota'}</span>
                                </button>
                              )}
                              {onDisconnectSession && acc.accountKey && (
                                <button
                                  type="button"
                                  disabled={!canDisconnect || disconnecting || resetting}
                                  onBlur={() => {
                                    if (isConfirming) setConfirmDisconnectKey(null);
                                  }}
                                  onClick={() => void handleDisconnect(acc)}
                                  className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                                    isConfirming
                                      ? 'border-rose-500/70 bg-rose-600/25 text-rose-100'
                                      : 'border-rose-500/35 bg-rose-950/30 hover:bg-rose-900/40 text-rose-200'
                                  }`}
                                >
                                  <PowerOff className="w-3 h-3" />
                                  <span>
                                    {disconnecting
                                      ? 'Stopping...'
                                      : isConfirming
                                        ? 'Confirm?'
                                        : 'Disconnect'}
                                  </span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
