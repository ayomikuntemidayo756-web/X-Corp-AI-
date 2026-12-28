import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Loader2,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { PaymentProofDoc, PremiumStatusSnapshot } from '../types/bot';

interface PremiumCardProps {
  premium?: PremiumStatusSnapshot | null;
  onSubmitClaim: (payload: {
    senderName: string;
    reference: string;
    note?: string;
  }) => Promise<PremiumStatusSnapshot>;
  paymentProofs?: PaymentProofDoc[];
}

export default function PremiumCard({
  premium,
  onSubmitClaim,
  paymentProofs = [],
}: PremiumCardProps) {
  const [copied, setCopied] = useState(false);
  const [senderName, setSenderName] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const hasPendingProof = paymentProofs.some((p) => p.status === 'pending');
  const status =
    premium?.status === 'admin'
      ? 'admin'
      : premium?.status === 'active'
        ? 'active'
        : hasPendingProof
          ? 'pending_review'
          : (premium?.status ?? 'inactive');
  const priceLabel = `₦${(premium?.priceNgn ?? 1600).toLocaleString()}/month`;
  const accountNumber = premium?.accountNumber ?? '8060007253';
  const accountName = premium?.accountName ?? 'Temidayo Ayomide Odunayo';
  const bankName = premium?.bankName ?? 'Moniepoint / OPay';

  const handleCopyAccount = async () => {
    try {
      await navigator.clipboard.writeText(accountNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const updated = await onSubmitClaim({
        senderName: senderName.trim(),
        reference: reference.trim(),
        note: note.trim() || undefined,
      });
      setSenderName('');
      setReference('');
      setNote('');
      setNotice(
        updated.status === 'pending_review'
          ? 'Payment reference submitted! An admin will verify your transfer and activate auto-reply for 30 days.'
          : 'Premium status updated.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit payment proof.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="deck-panel rounded-2xl p-4 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#5FF7CE]">
            {status === 'admin' ? (
              <ShieldCheck className="w-4 h-4 shrink-0" />
            ) : (
              <Crown className="w-4 h-4 shrink-0" />
            )}
            <span>Premium Auto-Reply</span>
          </div>
          <h3 className="font-display text-lg font-bold text-white tracking-tight">
            {status === 'admin'
              ? 'Admin Exempt — Unlimited Access'
              : status === 'active'
                ? `Active Plan · ${premium?.daysRemaining ?? 0} day${(premium?.daysRemaining ?? 0) === 1 ? '' : 's'} left`
                : status === 'pending_review'
                  ? 'Payment Submitted — Awaiting Approval'
                  : status === 'expired'
                    ? 'Plan Expired — Renew Auto-Reply'
                    : `Unlock Auto-Reply (${priceLabel})`}
          </h3>
          <p className="text-xs text-slate-400">
            {status === 'admin'
              ? 'Your admin account and linked admin WhatsApp numbers bypass subscription billing automatically.'
              : status === 'active'
                ? `Auto-reply is unlocked until ${premium?.expiresAt ? new Date(premium.expiresAt).toLocaleDateString() : 'renewal'}.`
                : `Auto-replying requires an active ${priceLabel} subscription. Transfer below and submit your reference for admin confirmation.`}
          </p>
        </div>

        <span
          className={`self-start sm:self-center shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-semibold ${
            status === 'admin' || status === 'active'
              ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-200'
              : status === 'pending_review'
                ? 'border-amber-500/40 bg-amber-950/35 text-amber-200'
                : 'border-rose-500/35 bg-rose-950/30 text-rose-200'
          }`}
        >
          {status === 'admin' || status === 'active' ? (
            <CheckCircle2 className="w-3.5 h-3.5" />
          ) : status === 'pending_review' ? (
            <Clock className="w-3.5 h-3.5" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5" />
          )}
          <span>
            {status === 'admin'
              ? 'Admin Free'
              : status === 'active'
                ? 'Active'
                : status === 'pending_review'
                  ? 'Pending Verification'
                  : status === 'expired'
                    ? 'Expired'
                    : 'Payment Required'}
          </span>
        </span>
      </div>

      {status !== 'admin' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
          <div className="rounded-xl bg-[#060A13] border border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-300">Monthly Plan</span>
              <span className="font-mono text-sm font-bold text-[#5FF7CE]">{priceLabel}</span>
            </div>

            <div className="rounded-lg bg-[#0B1220] border border-slate-800/90 p-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-400">Account Number</p>
                <p className="font-mono text-lg font-bold text-white tracking-wider">
                  {accountNumber}
                </p>
                <p className="text-xs text-slate-300 truncate">{accountName}</p>
                <p className="text-[11px] text-[#5FF7CE]/90 font-medium truncate">{bankName}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyAccount()}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#5FF7CE]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            {premium?.lastPaymentRequest && status === 'pending_review' && paymentProofs.length === 0 && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 p-3 text-xs text-amber-100 space-y-1">
                <p className="font-semibold">Submitted Transfer Proof</p>
                <p className="text-amber-200/90">
                  Sender: <span className="font-medium">{premium.lastPaymentRequest.senderName}</span> · Ref:{' '}
                  <span className="font-mono">{premium.lastPaymentRequest.reference}</span>
                </p>
                <p className="text-[11px] text-amber-200/75">
                  Waiting for admin verification. Auto-reply unlocks automatically once approved.
                </p>
              </div>
            )}
            <p className="text-[11px] text-slate-400">
              Submitted payment proofs are saved permanently and never expire on the server.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="rounded-xl bg-[#060A13] border border-slate-800 p-4 space-y-3">
            <p className="text-xs font-semibold text-slate-200">
              {status === 'active' ? 'Renew Early — Submit Payment Proof' : "I've Paid — Submit Transfer Proof"}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="Sender account name"
                className="w-full min-h-[38px] px-3 rounded-lg bg-[#0B1220] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#5FF7CE]/60"
              />
              <input
                type="text"
                required
                minLength={4}
                maxLength={80}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Transfer ref / session ID"
                className="w-full min-h-[38px] px-3 rounded-lg bg-[#0B1220] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#5FF7CE]/60 font-mono"
              />
            </div>
            <input
              type="text"
              maxLength={240}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note (bank name, time sent)"
              className="w-full min-h-[38px] px-3 rounded-lg bg-[#0B1220] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#5FF7CE]/60"
            />
            {error && <p className="text-xs text-rose-300">{error}</p>}
            {notice && <p className="text-xs text-emerald-300">{notice}</p>}
            <button
              type="submit"
              disabled={submitting || !senderName.trim() || reference.trim().length < 4}
              className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-[#5FF7CE] hover:bg-[#4ae5bc] text-[#05080F] text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{submitting ? 'Submitting...' : 'Submit Payment Proof'}</span>
            </button>
          </form>
        </div>
      )}

      {status !== 'admin' && paymentProofs.length > 0 && (
        <div className="rounded-xl bg-[#060A13] border border-slate-800 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-200">Saved Payment Proofs</p>
            <span className="text-[11px] text-slate-400 tabular-nums">
              {paymentProofs.length} record{paymentProofs.length === 1 ? '' : 's'} · Never expire
            </span>
          </div>
          <div className="space-y-2">
            {paymentProofs.slice(0, 6).map((proof) => (
              <div
                key={proof.id}
                className="rounded-lg bg-[#0B1220] border border-slate-800/90 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-slate-100 font-medium truncate">
                    {proof.senderName} · <span className="font-mono text-[#5FF7CE]">{proof.reference}</span>
                  </p>
                  <p className="text-[11px] text-slate-400">
                    ₦{proof.amountNgn.toLocaleString()} · {proof.bankName}
                    {proof.submittedAt ? ` · ${new Date(proof.submittedAt).toLocaleString()}` : ''}
                  </p>
                  {proof.note && <p className="text-[11px] text-slate-400 truncate">{proof.note}</p>}
                </div>
                <span
                  className={`self-start sm:self-center shrink-0 text-[11px] font-semibold capitalize ${
                    proof.status === 'approved'
                      ? 'text-emerald-300'
                      : proof.status === 'rejected'
                        ? 'text-rose-300'
                        : 'text-amber-300'
                  }`}
                >
                  {proof.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
