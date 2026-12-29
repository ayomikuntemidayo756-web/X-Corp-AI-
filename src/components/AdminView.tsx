import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Crown,
  FileCheck2,
  PowerOff,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AdminAccountSummary,
  AdminOverviewSnapshot,
  PaymentProofDoc,
} from '../types/bot';

interface AdminViewProps {
  onFetchOverview: () => Promise<AdminOverviewSnapshot>;
  onDisconnectSession?: (accountKey: string) => Promise<void>;
  onResetQuota?: (accountKey: string) => Promise<void>;
  onGrantPremium?: (accountKey: string, days?: number) => Promise<void>;
  onRevokePremium?: (accountKey: string) => Promise<void>;
  onFetchPaymentProofs?: () => Promise<PaymentProofDoc[]>;
  onReviewPaymentProof?: (
    proof: PaymentProofDoc,
    status: 'approved' | 'rejected'
  ) => Promise<void>;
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
  onGrantPremium,
  onRevokePremium,
  onFetchPaymentProofs,
  onReviewPaymentProof,
}: AdminViewProps) {
  const [data, setData] = useState<AdminOverviewSnapshot | null>(null);
  const [paymentProofs, setPaymentProofs] = useState<PaymentProofDoc[]>([]);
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
        const [snapshot, proofs] = await Promise.all([
          onFetchOverview(),
          onFetchPaymentProofs ? onFetchPaymentProofs().catch(() => []) : Promise.resolve([]),
        ]);
        setData(snapshot);
        setPaymentProofs(proofs);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load admin overview.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onFetchOverview, onFetchPaymentProofs]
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

  const handleGrantPremium = async (acc: AdminAccountSummary) => {
    if (!onGrantPremium || !acc.accountKey) return;
    setBusyAction(`grant:${acc.accountKey}`);
    setError(null);
    setNotice(null);
    try {
      await onGrantPremium(acc.accountKey, 30);
      setNotice(`Activated 30 days of Premium for ${acc.maskedEmail || acc.uidPrefix}.`);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to activate premium.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokePremium = async (acc: AdminAccountSummary) => {
    if (!onRevokePremium || !acc.accountKey) return;
    setBusyAction(`revoke:${acc.accountKey}`);
    setError(null);
    setNotice(null);
    try {
      await onRevokePremium(acc.accountKey);
      setNotice(`Revoked Premium for ${acc.maskedEmail || acc.uidPrefix}.`);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke premium.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReviewProof = async (
    proof: PaymentProofDoc,
    status: 'approved' | 'rejected'
  ) => {
    if (!onReviewPaymentProof) return;
    setBusyAction(`proof:${proof.id}:${status}`);
    setError(null);
    setNotice(null);
    try {
      await onReviewPaymentProof(proof, status);
      setNotice(
        status === 'approved'
          ? `Approved proof ${proof.reference} from ${proof.senderName} (30 days Premium activated if session is online).`
          : `Rejected proof ${proof.reference} from ${proof.senderName}.`
      );
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update payment proof.');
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
            Aggregate health, premium approvals (₦1,600/mo), and session controls across loaded accounts. Private chats and contacts are never shown.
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
                      <th className="py-3 px-4">Plan</th>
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
                      const granting =
                        Boolean(acc.accountKey) && busyAction === `grant:${acc.accountKey}`;
                      const revoking =
                        Boolean(acc.accountKey) && busyAction === `revoke:${acc.accountKey}`;
                      const rowBusy = disconnecting || resetting || granting || revoking;
                      const canReset =
                        Boolean(onResetQuota && acc.accountKey) &&
                        (acc.usedToday > 0 || acc.mediaUsedToday > 0);
                      const canDisconnect =
                        Boolean(onDisconnectSession && acc.accountKey) && isSessionActive;
                      const planStatus = acc.isAdmin
                        ? 'admin'
                        : acc.premiumStatus ?? 'inactive';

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
                            <div className="space-y-0.5">
                              <span
                                className={`font-semibold ${
                                  planStatus === 'admin'
                                    ? 'text-[#5FF7CE]'
                                    : planStatus === 'active'
                                      ? 'text-emerald-300'
                                      : planStatus === 'pending_review'
                                        ? 'text-amber-300'
                                        : 'text-slate-400'
                                }`}
                              >
                                {planStatus === 'admin'
                                  ? 'Admin Free'
                                  : planStatus === 'active'
                                    ? `Premium (${acc.premiumDaysRemaining ?? 0}d)`
                                    : planStatus === 'pending_review'
                                      ? 'Pending Proof'
                                      : planStatus === 'expired'
                                        ? 'Expired'
                                        : 'Unpaid'}
                              </span>
                              {acc.pendingPaymentRef && (
                                <div className="text-[11px] text-amber-200/85 font-mono truncate max-w-[190px]">
                                  {acc.pendingPaymentSender} · {acc.pendingPaymentRef}
                                </div>
                              )}
                            </div>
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
                            {acc.isAdmin ? '/∞' : `/${data.dailyAiLimit}`}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                            {acc.mediaUsedToday}
                            {acc.isAdmin ? '/∞' : `/${data.dailyMediaLimit}`}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                            {acc.totalAnswered}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                              {!acc.isAdmin && onGrantPremium && acc.accountKey && (
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => void handleGrantPremium(acc)}
                                  className="min-h-[30px] px-2.5 py-1 rounded-lg border border-emerald-500/40 bg-emerald-950/35 hover:bg-emerald-900/40 text-[11px] font-semibold text-emerald-200 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                                >
                                  <Crown className="w-3 h-3" />
                                  <span>{granting ? 'Saving...' : 'Activate 30d'}</span>
                                </button>
                              )}
                              {!acc.isAdmin &&
                                planStatus === 'active' &&
                                onRevokePremium &&
                                acc.accountKey && (
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => void handleRevokePremium(acc)}
                                    className="min-h-[30px] px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-950/30 hover:bg-amber-900/40 text-[11px] font-semibold text-amber-200 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                                  >
                                    <XCircle className="w-3 h-3" />
                                    <span>{revoking ? 'Revoking...' : 'Revoke'}</span>
                                  </button>
                                )}
                              {!acc.isAdmin && onResetQuota && acc.accountKey && (
                                <button
                                  type="button"
                                  disabled={!canReset || rowBusy}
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
                                  disabled={!canDisconnect || rowBusy}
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

          {onFetchPaymentProofs && (
            <div className="deck-panel rounded-2xl overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-slate-800/80 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4 text-[#5FF7CE]" />
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Submitted Payment Proofs (Permanent Record)
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Stored permanently in Firestore — proofs never expire or disappear on server restarts.
                    </p>
                  </div>
                </div>
                <span className="text-xs text-slate-400 tabular-nums shrink-0">
                  {paymentProofs.filter((p) => p.status === 'pending').length} pending · {paymentProofs.length} total
                </span>
              </div>

              {paymentProofs.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  No payment proofs submitted yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-800/80 text-slate-400 font-medium">
                        <th className="py-3 px-4">Sender / User</th>
                        <th className="py-3 px-4">Reference</th>
                        <th className="py-3 px-4">Amount / Bank</th>
                        <th className="py-3 px-4">Submitted</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {paymentProofs.map((proof) => {
                        const approving = busyAction === `proof:${proof.id}:approved`;
                        const rejecting = busyAction === `proof:${proof.id}:rejected`;
                        const busy = approving || rejecting;
                        return (
                          <tr key={proof.id} className="hover:bg-slate-800/30">
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-100">{proof.senderName}</div>
                              <div className="text-[11px] text-slate-400 truncate max-w-[200px]">
                                {proof.ownerEmail || `${proof.ownerUid.slice(0, 10)}…`}
                              </div>
                              {proof.note && (
                                <div className="text-[11px] text-slate-500 truncate max-w-[220px]">
                                  {proof.note}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono text-[#5FF7CE] whitespace-nowrap">
                              {proof.reference}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="text-slate-100 font-medium">
                                ₦{proof.amountNgn.toLocaleString()}
                              </div>
                              <div className="text-[11px] text-slate-400">{proof.bankName}</div>
                            </td>
                            <td className="py-3 px-4 text-[11px] text-slate-400 whitespace-nowrap">
                              {proof.submittedAt ? new Date(proof.submittedAt).toLocaleString() : '—'}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`font-semibold capitalize ${
                                  proof.status === 'approved'
                                    ? 'text-emerald-300'
                                    : proof.status === 'rejected'
                                      ? 'text-rose-300'
                                      : 'text-amber-300'
                                }`}
                              >
                                {proof.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              {proof.status === 'pending' && onReviewPaymentProof ? (
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleReviewProof(proof, 'approved')}
                                    className="min-h-[30px] px-2.5 py-1 rounded-lg border border-emerald-500/40 bg-emerald-950/35 hover:bg-emerald-900/40 text-[11px] font-semibold text-emerald-200 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>{approving ? 'Approving...' : 'Approve (30d)'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleReviewProof(proof, 'rejected')}
                                    className="min-h-[30px] px-2.5 py-1 rounded-lg border border-rose-500/35 bg-rose-950/30 hover:bg-rose-900/40 text-[11px] font-semibold text-rose-200 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                                  >
                                    <XCircle className="w-3 h-3" />
                                    <span>{rejecting ? 'Rejecting...' : 'Reject'}</span>
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-500">
                                  {proof.reviewedAt
                                    ? `Reviewed ${new Date(proof.reviewedAt).toLocaleDateString()}`
                                    : 'Saved'}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
