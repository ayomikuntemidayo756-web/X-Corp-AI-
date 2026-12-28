import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import type { AiModelHealthSnapshot } from '../src/types/bot.ts';
import { ensureDailyAiUsageCurrent, getUtcDateKey } from './quota.ts';
import {
  buildPremiumStatusSnapshot,
  formatUserPaymentStatusAlertForWhatsApp,
  grantPremiumDays,
  PREMIUM_DURATION_DAYS,
  revokePremium,
  type PremiumSubscriptionState,
} from './premium.ts';

export const ACCOUNT_KEY_REGEX = /^[a-f0-9]{16}$/;

export function computeAccountKey(uid: string): string {
  return crypto.createHash('sha256').update(uid).digest('hex').slice(0, 16);
}

export function isValidAccountKey(value: unknown): value is string {
  return typeof value === 'string' && ACCOUNT_KEY_REGEX.test(value);
}

export interface AdminRuntimeView {
  uid: string;
  accountEmail: string | null;
  phoneNumber?: string | null;
  status: 'disconnected' | 'pairing' | 'connecting' | 'connected' | 'error';
  isAdminAccount: boolean;
  dailyAiUsage: {
    date: string;
    count: number;
    mediaCount: number;
  };
  stats: {
    totalMessagesAnswered: number;
  };
  premium: PremiumSubscriptionState;
}

export interface AdminRoutesDeps<TRuntime extends AdminRuntimeView> {
  serverStartedAt: number;
  maxConcurrentSessions: number;
  dailyAiLimit: number;
  dailyMediaLimit: number;
  getTotalBlockedRequests: () => number;
  buildAiHealthSnapshot: () => AiModelHealthSnapshot;
  getRuntimes: () => TRuntime[];
  getOrCreateRuntimeByUid?: (uid: string) => TRuntime;
  isRuntimeAdminExempt: (runtime: TRuntime) => boolean;
  requireAdmin: (req: Request, res: Response) => Promise<string | null>;
  disconnectRuntime: (runtime: TRuntime, reason: string) => Promise<void>;
  saveRuntimeCache: (runtime: TRuntime) => void;
  recordAdminAudit: (runtime: TRuntime, summary: string) => void;
  notifyUserWhatsApp?: (runtime: TRuntime, message: string) => Promise<boolean>;
}

export function registerAdminRoutes<TRuntime extends AdminRuntimeView>(
  app: Express,
  deps: AdminRoutesDeps<TRuntime>
): void {
  const findRuntimeByAccountKey = (rawKey: string): TRuntime | null => {
    if (!isValidAccountKey(rawKey)) return null;
    for (const rt of deps.getRuntimes()) {
      if (computeAccountKey(rt.uid) === rawKey) {
        return rt;
      }
    }
    return null;
  };

  // Verified admin-only server overview (no private chat/contact content or raw UIDs exposed)
  app.get('/api/admin/overview', async (req, res) => {
    const uid = await deps.requireAdmin(req, res);
    if (!uid) return;
    const accounts = deps.getRuntimes().map((rt) => {
      ensureDailyAiUsageCurrent(rt);
      const maskedEmail = rt.accountEmail
        ? rt.accountEmail.replace(/^(.{2}).*(@.*)$/, '$1***$2')
        : null;
      const isAdminExempt = deps.isRuntimeAdminExempt(rt);
      const premiumSnap = buildPremiumStatusSnapshot(rt.premium, isAdminExempt);
      return {
        accountKey: computeAccountKey(rt.uid),
        uidPrefix: rt.uid.slice(0, 8),
        maskedEmail,
        status: rt.status,
        isAdmin: isAdminExempt,
        usedToday: rt.dailyAiUsage.count,
        mediaUsedToday: rt.dailyAiUsage.mediaCount,
        totalAnswered: rt.stats.totalMessagesAnswered,
        premiumStatus: premiumSnap.status,
        premiumHasAccess: premiumSnap.hasAccess,
        premiumExpiresAt: premiumSnap.expiresAt,
        premiumDaysRemaining: premiumSnap.daysRemaining,
        pendingPaymentRef: premiumSnap.lastPaymentRequest?.reference ?? null,
        pendingPaymentSender: premiumSnap.lastPaymentRequest?.senderName ?? null,
        pendingPaymentAmount: premiumSnap.lastPaymentRequest?.amountNgn ?? null,
      };
    });
    res.json({
      uptimeSeconds: Math.round((Date.now() - deps.serverStartedAt) / 1000),
      totalAccountsLoaded: accounts.length,
      connectedSessions: accounts.filter((a) => a.status === 'connected').length,
      maxSessions: deps.maxConcurrentSessions,
      dailyAiLimit: deps.dailyAiLimit,
      dailyMediaLimit: deps.dailyMediaLimit,
      totalBlockedRequests: deps.getTotalBlockedRequests(),
      aiHealth: deps.buildAiHealthSnapshot(),
      accounts: accounts.sort((a, b) => {
        if (a.premiumStatus === 'pending_review' && b.premiumStatus !== 'pending_review') return -1;
        if (b.premiumStatus === 'pending_review' && a.premiumStatus !== 'pending_review') return 1;
        return b.usedToday - a.usedToday;
      }),
    });
  });

  // Disconnect a loaded user's WhatsApp session (verified admin only)
  app.post('/api/admin/sessions/:accountKey/disconnect', async (req, res) => {
    const adminUid = await deps.requireAdmin(req, res);
    if (!adminUid) return;

    const rawKey = String(req.params.accountKey ?? '').trim().toLowerCase();
    if (!isValidAccountKey(rawKey)) {
      res.status(400).json({ error: 'Invalid account identifier.' });
      return;
    }

    const target = findRuntimeByAccountKey(rawKey);
    if (!target) {
      res.status(404).json({ error: 'Account session not found.' });
      return;
    }

    try {
      await deps.disconnectRuntime(target, 'Disconnected by verified admin');
      deps.recordAdminAudit(target, 'WhatsApp session disconnected by administrator');
      deps.saveRuntimeCache(target);
      res.json({ ok: true, accountKey: rawKey, status: target.status });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to disconnect session.';
      res.status(500).json({ error: msg });
    }
  });

  // Reset a loaded user's daily AI text and media quota counters (verified admin only)
  app.post('/api/admin/accounts/:accountKey/reset-quota', async (req, res) => {
    const adminUid = await deps.requireAdmin(req, res);
    if (!adminUid) return;

    const rawKey = String(req.params.accountKey ?? '').trim().toLowerCase();
    if (!isValidAccountKey(rawKey)) {
      res.status(400).json({ error: 'Invalid account identifier.' });
      return;
    }

    const target = findRuntimeByAccountKey(rawKey);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    target.dailyAiUsage = {
      date: getUtcDateKey(),
      count: 0,
      mediaCount: 0,
    };
    deps.recordAdminAudit(target, 'Daily AI quota counters reset by administrator');
    deps.saveRuntimeCache(target);

    res.json({
      ok: true,
      accountKey: rawKey,
      usedToday: 0,
      mediaUsedToday: 0,
    });
  });

  // Grant or extend a user's Premium auto-reply plan (verified admin only)
  app.post('/api/admin/accounts/:accountKey/grant-premium', async (req, res) => {
    const adminUid = await deps.requireAdmin(req, res);
    if (!adminUid) return;

    const rawKey = String(req.params.accountKey ?? '').trim().toLowerCase();
    if (!isValidAccountKey(rawKey)) {
      res.status(400).json({ error: 'Invalid account identifier.' });
      return;
    }

    const target = findRuntimeByAccountKey(rawKey);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const requestedDays = Number((req.body as { days?: unknown } | undefined)?.days);
    const days = Number.isFinite(requestedDays) && requestedDays > 0
      ? Math.max(1, Math.min(365, Math.floor(requestedDays)))
      : PREMIUM_DURATION_DAYS;

    const pendingRef = target.premium.lastPaymentRequest?.reference;
    target.premium = grantPremiumDays(target.premium, days, `admin:${adminUid.slice(0, 8)}`);
    const alertMsg = formatUserPaymentStatusAlertForWhatsApp({
      event: 'approved',
      reference: pendingRef,
      days,
      expiresAt: target.premium.expiresAt,
    });
    const delivered = deps.notifyUserWhatsApp
      ? await deps.notifyUserWhatsApp(target, alertMsg)
      : false;
    if (!delivered) {
      target.premium.pendingPaymentAlert = alertMsg;
    }
    deps.recordAdminAudit(target, `Premium plan activated for ${days} days by administrator`);
    deps.saveRuntimeCache(target);

    const premiumSnap = buildPremiumStatusSnapshot(target.premium, deps.isRuntimeAdminExempt(target));
    res.json({
      ok: true,
      accountKey: rawKey,
      notifiedWhatsApp: delivered,
      premium: premiumSnap,
    });
  });

  // Revoke a user's Premium auto-reply plan (verified admin only)
  app.post('/api/admin/accounts/:accountKey/revoke-premium', async (req, res) => {
    const adminUid = await deps.requireAdmin(req, res);
    if (!adminUid) return;

    const rawKey = String(req.params.accountKey ?? '').trim().toLowerCase();
    if (!isValidAccountKey(rawKey)) {
      res.status(400).json({ error: 'Invalid account identifier.' });
      return;
    }

    const target = findRuntimeByAccountKey(rawKey);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    target.premium = revokePremium(target.premium);
    const alertMsg = formatUserPaymentStatusAlertForWhatsApp({ event: 'revoked' });
    const delivered = deps.notifyUserWhatsApp
      ? await deps.notifyUserWhatsApp(target, alertMsg)
      : false;
    if (!delivered) {
      target.premium.pendingPaymentAlert = alertMsg;
    }
    deps.recordAdminAudit(target, 'Premium plan revoked by administrator');
    deps.saveRuntimeCache(target);

    const premiumSnap = buildPremiumStatusSnapshot(target.premium, deps.isRuntimeAdminExempt(target));
    res.json({
      ok: true,
      accountKey: rawKey,
      notifiedWhatsApp: delivered,
      premium: premiumSnap,
    });
  });

  // Grant Premium by exact Firebase UID when approving a permanent Firestore payment proof
  app.post('/api/admin/premium/grant-uid', async (req, res) => {
    const adminUid = await deps.requireAdmin(req, res);
    if (!adminUid) return;

    const body = (req.body ?? {}) as { uid?: unknown; days?: unknown; reference?: unknown };
    const targetUid = typeof body.uid === 'string' ? body.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const existing = deps.getRuntimes().find((rt) => rt.uid === targetUid) ?? null;
    const target = existing ?? (deps.getOrCreateRuntimeByUid ? deps.getOrCreateRuntimeByUid(targetUid) : null);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const requestedDays = Number(body.days);
    const days = Number.isFinite(requestedDays) && requestedDays > 0
      ? Math.max(1, Math.min(365, Math.floor(requestedDays)))
      : PREMIUM_DURATION_DAYS;
    const refStr =
      typeof body.reference === 'string' && body.reference.trim()
        ? body.reference.trim().slice(0, 80)
        : target.premium.lastPaymentRequest?.reference;

    target.premium = grantPremiumDays(target.premium, days, `admin:${adminUid.slice(0, 8)}`);
    const alertMsg = formatUserPaymentStatusAlertForWhatsApp({
      event: 'approved',
      reference: refStr,
      days,
      expiresAt: target.premium.expiresAt,
    });
    const delivered = deps.notifyUserWhatsApp
      ? await deps.notifyUserWhatsApp(target, alertMsg)
      : false;
    if (!delivered) {
      target.premium.pendingPaymentAlert = alertMsg;
    }
    deps.recordAdminAudit(target, `Premium plan activated for ${days} days from payment proof review`);
    deps.saveRuntimeCache(target);

    res.json({
      ok: true,
      accountKey: computeAccountKey(target.uid),
      notifiedWhatsApp: delivered,
      premium: buildPremiumStatusSnapshot(target.premium, deps.isRuntimeAdminExempt(target)),
    });
  });

  // Notify a user via WhatsApp when an admin rejects a payment proof
  app.post('/api/admin/premium/reject-uid', async (req, res) => {
    const adminUid = await deps.requireAdmin(req, res);
    if (!adminUid) return;

    const body = (req.body ?? {}) as { uid?: unknown; reference?: unknown };
    const targetUid = typeof body.uid === 'string' ? body.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const existing = deps.getRuntimes().find((rt) => rt.uid === targetUid) ?? null;
    const target = existing ?? (deps.getOrCreateRuntimeByUid ? deps.getOrCreateRuntimeByUid(targetUid) : null);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const refStr =
      typeof body.reference === 'string' && body.reference.trim()
        ? body.reference.trim().slice(0, 80)
        : target.premium.lastPaymentRequest?.reference;
    if (target.premium.lastPaymentRequest?.reference === refStr) {
      target.premium.lastPaymentRequest = null;
    }
    const alertMsg = formatUserPaymentStatusAlertForWhatsApp({
      event: 'rejected',
      reference: refStr,
    });
    const delivered = deps.notifyUserWhatsApp
      ? await deps.notifyUserWhatsApp(target, alertMsg)
      : false;
    if (!delivered) {
      target.premium.pendingPaymentAlert = alertMsg;
    }
    deps.recordAdminAudit(target, `Payment proof rejected by administrator${refStr ? ` (${refStr})` : ''}`);
    deps.saveRuntimeCache(target);

    res.json({
      ok: true,
      notifiedWhatsApp: delivered,
    });
  });
}
