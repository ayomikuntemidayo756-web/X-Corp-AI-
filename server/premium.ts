export const PREMIUM_PRICE_NGN = 1600;
export const PREMIUM_CURRENCY = 'NGN';
export const PREMIUM_DURATION_DAYS = 30;
export const PREMIUM_ACCOUNT_NUMBER = '8060007253';
export const PREMIUM_ACCOUNT_NAME = 'Temidayo Ayomide Odunayo';
export const PREMIUM_BANK_NAME = 'Moniepoint / OPay';

export type PremiumPlanStatus = 'admin' | 'active' | 'pending_review' | 'expired' | 'inactive';

export interface PremiumPaymentRequest {
  reference: string;
  senderName: string;
  amountNgn: number;
  note?: string;
  submittedAt: string;
}

export const PREMIUM_EXPIRY_WARNING_DAYS = 3;

export interface PremiumSubscriptionState {
  active: boolean;
  activatedAt: string | null;
  expiresAt: string | null;
  activatedBy: string | null;
  revokedAt?: string | null;
  lastExpiryWarningDay?: number | null;
  lastExpiryWarningCycle?: string | null;
  pendingPaymentAlert?: string | null;
  lastPaymentRequest: PremiumPaymentRequest | null;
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
  bankName: string;
  activatedAt: string | null;
  expiresAt: string | null;
  daysRemaining: number;
  lastPaymentRequest: PremiumPaymentRequest | null;
}

const RAW_CONFIRMATION_RE = /^(completed|done|ok|okay|success|succeeded|action completed|task completed)[.!]?$/i;
const RAW_ACTION_TAG_RE = /^([a-z_]+(?::[a-z0-9_.-]+)?(\s*,\s*[a-z_]+(?::[a-z0-9_.-]+)?)*)$/i;

/**
 * Strips trivial raw system confirmations (such as "Completed.", "Done!", or bare action-tag lists)
 * emitted without an explicit conversational payload after background tool executions.
 */
export function suppressRawToolConfirmation(rawReply: string | null | undefined, toolsRan: boolean): string {
  const trimmed = typeof rawReply === 'string' ? rawReply.trim() : '';
  if (!trimmed) return '';
  if (toolsRan) {
    if (RAW_CONFIRMATION_RE.test(trimmed)) return '';
    if (RAW_ACTION_TAG_RE.test(trimmed) && trimmed.includes('_')) return '';
    if (/^Done!\s*\([^)]+\)(\s*\[[^\]]+\])?\.?$/i.test(trimmed)) return '';
  } else if (/^Completed\.$/i.test(trimmed)) {
    return '';
  }
  return trimmed;
}

export function createDefaultPremiumState(): PremiumSubscriptionState {
  return {
    active: false,
    activatedAt: null,
    expiresAt: null,
    activatedBy: null,
    revokedAt: null,
    lastExpiryWarningDay: null,
    lastExpiryWarningCycle: null,
    pendingPaymentAlert: null,
    lastPaymentRequest: null,
  };
}

export function sanitizePremiumState(raw: unknown): PremiumSubscriptionState {
  const fallback = createDefaultPremiumState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const obj = raw as Record<string, unknown>;
  const active = obj.active === true;
  const activatedAt =
    typeof obj.activatedAt === 'string' && !Number.isNaN(Date.parse(obj.activatedAt))
      ? obj.activatedAt
      : null;
  const expiresAt =
    typeof obj.expiresAt === 'string' && !Number.isNaN(Date.parse(obj.expiresAt))
      ? obj.expiresAt
      : null;
  const activatedBy = typeof obj.activatedBy === 'string' ? obj.activatedBy.slice(0, 120) : null;
  const revokedAt =
    typeof obj.revokedAt === 'string' && !Number.isNaN(Date.parse(obj.revokedAt))
      ? obj.revokedAt
      : null;
  const rawWarnDay = obj.lastExpiryWarningDay;
  const lastExpiryWarningDay =
    typeof rawWarnDay === 'number' && Number.isInteger(rawWarnDay) && rawWarnDay >= 0 && rawWarnDay <= 30
      ? rawWarnDay
      : null;
  const lastExpiryWarningCycle =
    typeof obj.lastExpiryWarningCycle === 'string' && !Number.isNaN(Date.parse(obj.lastExpiryWarningCycle))
      ? obj.lastExpiryWarningCycle
      : null;
  const pendingPaymentAlert =
    typeof obj.pendingPaymentAlert === 'string' && obj.pendingPaymentAlert.trim()
      ? obj.pendingPaymentAlert.slice(0, 1500)
      : null;

  let lastPaymentRequest: PremiumPaymentRequest | null = null;
  if (obj.lastPaymentRequest && typeof obj.lastPaymentRequest === 'object' && !Array.isArray(obj.lastPaymentRequest)) {
    const pr = obj.lastPaymentRequest as Record<string, unknown>;
    const reference = typeof pr.reference === 'string' ? pr.reference.trim().slice(0, 80) : '';
    const senderName = typeof pr.senderName === 'string' ? pr.senderName.trim().slice(0, 80) : '';
    const amountNum = Number(pr.amountNgn);
    const submittedAt =
      typeof pr.submittedAt === 'string' && !Number.isNaN(Date.parse(pr.submittedAt))
        ? pr.submittedAt
        : new Date().toISOString();
    if (reference && senderName) {
      lastPaymentRequest = {
        reference,
        senderName,
        amountNgn: Number.isFinite(amountNum) && amountNum > 0 ? Math.round(amountNum) : PREMIUM_PRICE_NGN,
        note: typeof pr.note === 'string' ? pr.note.trim().slice(0, 240) : undefined,
        submittedAt,
      };
    }
  }

  return {
    active,
    activatedAt,
    expiresAt,
    activatedBy,
    revokedAt,
    lastExpiryWarningDay,
    lastExpiryWarningCycle,
    pendingPaymentAlert,
    lastPaymentRequest,
  };
}

export function buildPremiumStatusSnapshot(
  state: PremiumSubscriptionState | undefined | null,
  isAdmin: boolean,
  now: Date = new Date()
): PremiumStatusSnapshot {
  const safe = state ?? createDefaultPremiumState();
  const base = {
    isAdmin,
    priceNgn: PREMIUM_PRICE_NGN,
    currency: PREMIUM_CURRENCY,
    durationDays: PREMIUM_DURATION_DAYS,
    accountNumber: PREMIUM_ACCOUNT_NUMBER,
    accountName: PREMIUM_ACCOUNT_NAME,
    bankName: PREMIUM_BANK_NAME,
    activatedAt: safe.activatedAt,
    expiresAt: safe.expiresAt,
    lastPaymentRequest: safe.lastPaymentRequest,
  };

  if (isAdmin) {
    return {
      ...base,
      status: 'admin',
      hasAccess: true,
      daysRemaining: 0,
    };
  }

  const nowMs = now.getTime();
  const expMs = safe.expiresAt ? Date.parse(safe.expiresAt) : NaN;
  const hasFutureExpiry = Number.isFinite(expMs) && expMs > nowMs;

  if (safe.active && hasFutureExpiry) {
    const daysRemaining = Math.max(1, Math.ceil((expMs - nowMs) / 86400000));
    return {
      ...base,
      status: 'active',
      hasAccess: true,
      daysRemaining,
    };
  }

  if (safe.lastPaymentRequest) {
    return {
      ...base,
      status: 'pending_review',
      hasAccess: false,
      daysRemaining: 0,
    };
  }

  if (safe.expiresAt && Number.isFinite(expMs) && expMs <= nowMs) {
    return {
      ...base,
      status: 'expired',
      hasAccess: false,
      daysRemaining: 0,
    };
  }

  return {
    ...base,
    status: 'inactive',
    hasAccess: false,
    daysRemaining: 0,
  };
}

export function canUseAutoReply(
  state: PremiumSubscriptionState | undefined | null,
  isAdmin: boolean,
  now: Date = new Date()
): { allowed: boolean; reason?: string } {
  const snap = buildPremiumStatusSnapshot(state, isAdmin, now);
  if (snap.hasAccess) return { allowed: true };
  if (snap.status === 'pending_review') {
    return {
      allowed: false,
      reason: `Premium payment pending admin verification (₦${PREMIUM_PRICE_NGN.toLocaleString()}/month)`,
    };
  }
  if (snap.status === 'expired') {
    return {
      allowed: false,
      reason: `Premium subscription expired — renew ₦${PREMIUM_PRICE_NGN.toLocaleString()}/month (${PREMIUM_ACCOUNT_NUMBER}, ${PREMIUM_ACCOUNT_NAME})`,
    };
  }
  return {
    allowed: false,
    reason: `Premium required for auto-reply (₦${PREMIUM_PRICE_NGN.toLocaleString()}/month — ${PREMIUM_ACCOUNT_NUMBER}, ${PREMIUM_ACCOUNT_NAME})`,
  };
}

export function grantPremiumDays(
  state: PremiumSubscriptionState,
  days = PREMIUM_DURATION_DAYS,
  activatedBy = 'admin',
  now: Date = new Date()
): PremiumSubscriptionState {
  const clampedDays = Math.max(1, Math.min(365, Math.floor(Number(days) || PREMIUM_DURATION_DAYS)));
  const nowMs = now.getTime();
  const currentExpMs = state.active && state.expiresAt ? Date.parse(state.expiresAt) : NaN;
  const baseMs = Number.isFinite(currentExpMs) && currentExpMs > nowMs ? currentExpMs : nowMs;
  const nextExp = new Date(baseMs + clampedDays * 86400000).toISOString();

  return {
    active: true,
    activatedAt: state.active && state.activatedAt && Number.isFinite(currentExpMs) && currentExpMs > nowMs
      ? state.activatedAt
      : now.toISOString(),
    expiresAt: nextExp,
    activatedBy: activatedBy.slice(0, 120),
    revokedAt: null,
    lastExpiryWarningDay: null,
    lastExpiryWarningCycle: null,
    pendingPaymentAlert: state.pendingPaymentAlert ?? null,
    lastPaymentRequest: null,
  };
}

export function revokePremium(
  state: PremiumSubscriptionState,
  now: Date = new Date()
): PremiumSubscriptionState {
  return {
    active: false,
    activatedAt: state.activatedAt,
    expiresAt: null,
    activatedBy: null,
    revokedAt: now.toISOString(),
    lastExpiryWarningDay: null,
    lastExpiryWarningCycle: null,
    pendingPaymentAlert: state.pendingPaymentAlert ?? null,
    lastPaymentRequest: null,
  };
}

export function submitPremiumPaymentClaim(
  state: PremiumSubscriptionState,
  input: { reference: unknown; senderName: unknown; amountNgn?: unknown; note?: unknown },
  now: Date = new Date()
): { ok: true; state: PremiumSubscriptionState } | { ok: false; error: string } {
  const reference = typeof input.reference === 'string' ? input.reference.trim().slice(0, 80) : '';
  const senderName = typeof input.senderName === 'string' ? input.senderName.trim().slice(0, 80) : '';
  if (senderName.length < 2) {
    return { ok: false, error: 'Enter the sender account name used for the transfer.' };
  }
  if (reference.length < 4) {
    return { ok: false, error: 'Enter the transfer reference or session ID (at least 4 characters).' };
  }
  const parsedAmount = Number(input.amountNgn);
  const amountNgn =
    Number.isFinite(parsedAmount) && parsedAmount > 0 ? Math.round(parsedAmount) : PREMIUM_PRICE_NGN;
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 240) : undefined;

  return {
    ok: true,
    state: {
      ...state,
      // Never auto-activate on user claim — admin must confirm the bank transfer.
      lastPaymentRequest: {
        reference,
        senderName,
        amountNgn,
        ...(note ? { note } : {}),
        submittedAt: now.toISOString(),
      },
    },
  };
}

export function formatPremiumPaymentInfoForWhatsApp(snapshot: PremiumStatusSnapshot): string {
  const lines = [
    '💎 *X-Corp AI Premium*',
    `• Price: *₦${snapshot.priceNgn.toLocaleString()}/month* (${snapshot.durationDays} days)`,
    `• Bank: *${snapshot.bankName}*`,
    `• Account Number: *${snapshot.accountNumber}*`,
    `• Account Name: *${snapshot.accountName}*`,
    '',
  ];
  if (snapshot.status === 'admin') {
    lines.push('Status: *Admin Exempt (Unlimited Free Access)* ✅');
  } else if (snapshot.status === 'active') {
    const expDate = snapshot.expiresAt ? new Date(snapshot.expiresAt).toLocaleDateString() : 'Active';
    lines.push(`Status: *Active* (${snapshot.daysRemaining} day${snapshot.daysRemaining === 1 ? '' : 's'} left, expires ${expDate}) ✅`);
  } else if (snapshot.status === 'pending_review') {
    lines.push('Status: *Payment submitted — awaiting admin confirmation.* ⏳');
    if (snapshot.lastPaymentRequest) {
      lines.push(`Ref: ${snapshot.lastPaymentRequest.reference} (${snapshot.lastPaymentRequest.senderName})`);
    }
  } else if (snapshot.status === 'expired') {
    lines.push('Status: *Expired* — send ₦1,600 and submit your transfer reference in the dashboard to reactivate auto-reply.');
  } else {
    lines.push('Status: *Inactive* — auto-reply requires an active Premium plan. Pay ₦1,600 and submit your transfer reference in the dashboard to activate.');
  }
  return lines.join('\n');
}

export interface PremiumRenewalReminder {
  kind: 'countdown' | 'expired';
  daysRemaining: number;
  cycleKey: string;
  expiresAt: string;
  message: string;
}

export function formatRenewalCountdownForWhatsApp(params: {
  daysRemaining: number;
  expiresAt: string;
  priceNgn?: number;
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
}): string {
  const days = Math.max(1, Math.floor(params.daysRemaining));
  const price = params.priceNgn ?? PREMIUM_PRICE_NGN;
  const bank = params.bankName ?? PREMIUM_BANK_NAME;
  const accNum = params.accountNumber ?? PREMIUM_ACCOUNT_NUMBER;
  const accName = params.accountName ?? PREMIUM_ACCOUNT_NAME;
  const expFormatted = new Date(params.expiresAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const header =
    days === 3
      ? '⏳ *X-Corp AI Renewal Warning (3 Days Left)*'
      : days === 1
        ? '⚠️ *Final Renewal Reminder — Expires Tomorrow!*'
        : `⏳ *X-Corp AI Renewal Countdown (${days} Days Left)*`;

  return [
    header,
    `Your X-Corp AI Premium auto-reply plan expires on *${expFormatted}* (${days} day${days === 1 ? '' : 's'} remaining).`,
    '',
    'To keep automatic WhatsApp replies running without interruption:',
    `• Amount: *₦${price.toLocaleString()}/month*`,
    `• Bank: *${bank}*`,
    `• Account Number: *${accNum}*`,
    `• Account Name: *${accName}*`,
    '',
    'After transferring, submit your payment reference in the X-Corp AI dashboard.',
  ].join('\n');
}

export function formatRenewalExpiredForWhatsApp(params?: {
  priceNgn?: number;
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
}): string {
  const price = params?.priceNgn ?? PREMIUM_PRICE_NGN;
  const bank = params?.bankName ?? PREMIUM_BANK_NAME;
  const accNum = params?.accountNumber ?? PREMIUM_ACCOUNT_NUMBER;
  const accName = params?.accountName ?? PREMIUM_ACCOUNT_NAME;
  return [
    '🔒 *X-Corp AI Premium Plan Expired*',
    'Your 30-day Premium plan has ended, so automatic WhatsApp replying is now paused.',
    '',
    `Renew for *₦${price.toLocaleString()}/month*:`,
    `• Bank: *${bank}*`,
    `• Account Number: *${accNum}*`,
    `• Account Name: *${accName}*`,
    '',
    'Submit your transfer reference in the X-Corp AI dashboard anytime to reactivate.',
  ].join('\n');
}

export function evaluatePremiumRenewalReminder(
  state: PremiumSubscriptionState | undefined | null,
  isAdmin: boolean,
  now: Date = new Date()
): PremiumRenewalReminder | null {
  if (isAdmin || !state) return null;
  if (!state.active || !state.expiresAt) return null;
  const expMs = Date.parse(state.expiresAt);
  if (!Number.isFinite(expMs)) return null;

  const nowMs = now.getTime();
  const cycleKey = state.expiresAt;

  if (expMs <= nowMs) {
    if (state.lastExpiryWarningCycle === cycleKey && state.lastExpiryWarningDay === 0) {
      return null;
    }
    return {
      kind: 'expired',
      daysRemaining: 0,
      cycleKey,
      expiresAt: state.expiresAt,
      message: formatRenewalExpiredForWhatsApp(),
    };
  }

  const daysRemaining = Math.max(1, Math.ceil((expMs - nowMs) / 86400000));
  if (daysRemaining > PREMIUM_EXPIRY_WARNING_DAYS) {
    return null;
  }

  if (
    state.lastExpiryWarningCycle === cycleKey &&
    typeof state.lastExpiryWarningDay === 'number' &&
    state.lastExpiryWarningDay <= daysRemaining
  ) {
    return null;
  }

  return {
    kind: 'countdown',
    daysRemaining,
    cycleKey,
    expiresAt: state.expiresAt,
    message: formatRenewalCountdownForWhatsApp({
      daysRemaining,
      expiresAt: state.expiresAt,
    }),
  };
}

export function applyRenewalReminderSent(
  state: PremiumSubscriptionState,
  reminder: PremiumRenewalReminder
): PremiumSubscriptionState {
  return {
    ...state,
    active: reminder.kind === 'expired' ? false : state.active,
    lastExpiryWarningCycle: reminder.cycleKey,
    lastExpiryWarningDay: reminder.daysRemaining,
  };
}

export function formatAdminPaymentAlertForWhatsApp(params: {
  senderName: string;
  reference: string;
  amountNgn?: number;
  bankName?: string;
  userEmail?: string | null;
  userPhone?: string | null;
  note?: string;
  submittedAt?: string;
}): string {
  const amount = params.amountNgn && params.amountNgn > 0 ? Math.round(params.amountNgn) : PREMIUM_PRICE_NGN;
  const bank = params.bankName || PREMIUM_BANK_NAME;
  const lines = [
    '💳 *New X-Corp AI Payment Proof Alert*',
    `• Sender Name: *${params.senderName}*`,
    `• Reference: *${params.reference}*`,
    `• Amount: *₦${amount.toLocaleString()}*`,
    `• Bank: *${bank}*`,
  ];
  if (params.userEmail) lines.push(`• Account Email: ${params.userEmail}`);
  if (params.userPhone) lines.push(`• Linked WhatsApp: +${params.userPhone.replace(/^\+/, '')}`);
  if (params.note) lines.push(`• Note: ${params.note}`);
  if (params.submittedAt) {
    lines.push(`• Submitted: ${new Date(params.submittedAt).toLocaleString()}`);
  }
  lines.push('', 'Open your X-Corp AI *Admin Console* to approve (30 days) or reject this proof.');
  return lines.join('\n');
}

export function formatUserPaymentStatusAlertForWhatsApp(params: {
  event: 'submitted' | 'approved' | 'rejected' | 'revoked';
  senderName?: string;
  reference?: string;
  amountNgn?: number;
  days?: number;
  expiresAt?: string | null;
}): string {
  const amount = params.amountNgn && params.amountNgn > 0 ? Math.round(params.amountNgn) : PREMIUM_PRICE_NGN;
  if (params.event === 'submitted') {
    return [
      '🧾 *Payment Proof Received*',
      `We logged your transfer proof (${params.senderName || 'Sender'} · Ref: *${params.reference || 'N/A'}* · ₦${amount.toLocaleString()}).`,
      'An admin will verify it shortly and your WhatsApp auto-reply will unlock for 30 days automatically.',
    ].join('\n');
  }
  if (params.event === 'approved') {
    const expStr = params.expiresAt
      ? new Date(params.expiresAt).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : `${params.days ?? PREMIUM_DURATION_DAYS} days`;
    return [
      '✅ *X-Corp AI Premium Activated!*',
      `Your payment${params.reference ? ` (Ref: *${params.reference}*)` : ''} has been verified and approved.`,
      `• Plan Active Until: *${expStr}*`,
      '• Auto-replying & voice replies are now unlocked! Use *!premium* anytime to check your remaining days.',
    ].join('\n');
  }
  if (params.event === 'rejected') {
    return [
      '❌ *Payment Proof Not Approved*',
      `Your transfer proof${params.reference ? ` (Ref: *${params.reference}*)` : ''} could not be verified.`,
      `Please confirm you sent *₦${amount.toLocaleString()}* to *${PREMIUM_ACCOUNT_NUMBER}* (${PREMIUM_BANK_NAME} — ${PREMIUM_ACCOUNT_NAME}) and resubmit your transfer reference in the dashboard.`,
    ].join('\n');
  }
  return [
    '⏸️ *X-Corp AI Premium Paused*',
    'Your Premium auto-reply access was revoked by an administrator. Contact support or submit a new payment proof in the dashboard to reactivate.',
  ].join('\n');
}
