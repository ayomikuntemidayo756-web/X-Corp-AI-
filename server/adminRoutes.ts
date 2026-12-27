import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import type { AiModelHealthSnapshot } from '../src/types/bot.ts';
import { ensureDailyAiUsageCurrent, getUtcDateKey } from './quota.ts';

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
}

export interface AdminRoutesDeps<TRuntime extends AdminRuntimeView> {
  serverStartedAt: number;
  maxConcurrentSessions: number;
  dailyAiLimit: number;
  dailyMediaLimit: number;
  getTotalBlockedRequests: () => number;
  buildAiHealthSnapshot: () => AiModelHealthSnapshot;
  getRuntimes: () => TRuntime[];
  requireAdmin: (req: Request, res: Response) => Promise<string | null>;
  disconnectRuntime: (runtime: TRuntime, reason: string) => Promise<void>;
  saveRuntimeCache: (runtime: TRuntime) => void;
  recordAdminAudit: (runtime: TRuntime, summary: string) => void;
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
      return {
        accountKey: computeAccountKey(rt.uid),
        uidPrefix: rt.uid.slice(0, 8),
        maskedEmail,
        status: rt.status,
        isAdmin: rt.isAdminAccount,
        usedToday: rt.dailyAiUsage.count,
        mediaUsedToday: rt.dailyAiUsage.mediaCount,
        totalAnswered: rt.stats.totalMessagesAnswered,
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
      accounts: accounts.sort((a, b) => b.usedToday - a.usedToday),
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
}
