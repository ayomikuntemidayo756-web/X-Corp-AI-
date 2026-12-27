export const DEFAULT_UNANSWERED_REPLY_DELAY_MIN = 5;
export const MAX_UNANSWERED_REPLY_DELAY_MIN = 60;
export const MAX_PENDING_REPLY_STALE_MS = 60 * 60 * 1000;

export function clampUnansweredReplyDelayMin(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_UNANSWERED_REPLY_DELAY_MIN;
  return Math.max(0, Math.min(MAX_UNANSWERED_REPLY_DELAY_MIN, Math.round(num)));
}

export function shouldDelayDirectMessage(params: {
  isGroup: boolean;
  isOwnerSender: boolean;
  isSelfChat: boolean;
  fromMe: boolean;
  shouldRunCommandImmediately: boolean;
  delayMinutes: unknown;
}): boolean {
  if (params.isGroup) return false;
  if (params.isOwnerSender || params.isSelfChat || params.fromMe) return false;
  if (params.shouldRunCommandImmediately) return false;
  return clampUnansweredReplyDelayMin(params.delayMinutes) > 0;
}

export interface PersistedPendingReply {
  threadKey: string;
  remoteJid: string;
  pnJid?: string;
  contactName: string;
  phone?: string;
  text: string;
  delayMin: number;
  fireAtMs: number;
  receivedAtMs?: number;
  aliases: string[];
}

export function hasOwnerRepliedSince(
  lastOwnerReplyMap: Map<string, number>,
  receivedAtMs: number,
  keys: Array<string | undefined | null>,
  normalizeKey: (raw: string) => string = (k) => k.trim().toLowerCase()
): boolean {
  if (!Number.isFinite(receivedAtMs) || receivedAtMs <= 0) return false;
  for (const raw of keys) {
    if (!raw || !raw.trim()) continue;
    const key = normalizeKey(raw);
    const ts = lastOwnerReplyMap.get(key);
    if (typeof ts === 'number' && ts >= receivedAtMs) {
      return true;
    }
  }
  return false;
}

export interface ResumedPendingPlan {
  toSchedule: Array<{ entry: PersistedPendingReply; delayMs: number }>;
  discardedCount: number;
}

export function isValidPersistedPendingReply(value: unknown): value is PersistedPendingReply {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.threadKey === 'string' &&
    v.threadKey.trim().length > 0 &&
    typeof v.remoteJid === 'string' &&
    v.remoteJid.trim().length > 0 &&
    typeof v.contactName === 'string' &&
    typeof v.text === 'string' &&
    v.text.trim().length > 0 &&
    typeof v.delayMin === 'number' &&
    Number.isFinite(v.delayMin) &&
    typeof v.fireAtMs === 'number' &&
    Number.isFinite(v.fireAtMs) &&
    Array.isArray(v.aliases)
  );
}

/**
 * Splits persisted DM delay entries after a server restart into:
 * - entries still pending or slightly overdue (within MAX_PENDING_REPLY_STALE_MS), staggered safely
 * - stale entries older than MAX_PENDING_REPLY_STALE_MS that should be discarded
 */
export function planResumedPendingReplies(
  rawList: unknown,
  nowMs: number = Date.now(),
  maxStaleMs: number = MAX_PENDING_REPLY_STALE_MS,
  overdueBaseDelayMs = 3_000,
  overdueStaggerMs = 1_500
): ResumedPendingPlan {
  if (!Array.isArray(rawList)) {
    return { toSchedule: [], discardedCount: 0 };
  }
  const toSchedule: Array<{ entry: PersistedPendingReply; delayMs: number }> = [];
  let discardedCount = 0;
  let overdueIndex = 0;

  for (const item of rawList) {
    if (!isValidPersistedPendingReply(item)) {
      discardedCount += 1;
      continue;
    }
    const cleanEntry: PersistedPendingReply = {
      threadKey: item.threadKey,
      remoteJid: item.remoteJid,
      ...(typeof item.pnJid === 'string' && item.pnJid ? { pnJid: item.pnJid } : {}),
      contactName: item.contactName,
      ...(typeof item.phone === 'string' && item.phone ? { phone: item.phone } : {}),
      text: item.text,
      delayMin: clampUnansweredReplyDelayMin(item.delayMin),
      fireAtMs: item.fireAtMs,
      ...(typeof item.receivedAtMs === 'number' && Number.isFinite(item.receivedAtMs)
        ? { receivedAtMs: item.receivedAtMs }
        : {}),
      aliases: item.aliases.filter((a): a is string => typeof a === 'string' && a.trim().length > 0),
    };

    const remainingMs = cleanEntry.fireAtMs - nowMs;
    if (remainingMs < -maxStaleMs) {
      discardedCount += 1;
      continue;
    }
    if (remainingMs <= 0) {
      const staggered = overdueBaseDelayMs + overdueIndex * overdueStaggerMs;
      overdueIndex += 1;
      toSchedule.push({ entry: cleanEntry, delayMs: staggered });
    } else {
      toSchedule.push({ entry: cleanEntry, delayMs: remainingMs });
    }
  }

  return { toSchedule, discardedCount };
}

export interface PendingReplyEntry<TMeta = unknown> {
  timer: ReturnType<typeof setTimeout>;
  scheduledAt: number;
  fireAtMs: number;
  aliases: string[];
  meta?: TMeta;
}

export class ReplyDelayScheduler<TMeta = unknown> {
  private readonly pending = new Map<string, PendingReplyEntry<TMeta>>();

  constructor(
    private readonly normalizeKey: (raw: string) => string = (k) => k.trim().toLowerCase(),
    private readonly onChange?: () => void
  ) {}

  schedule(
    primaryKey: string,
    delayMs: number,
    aliases: Array<string | undefined | null>,
    onFire: () => void,
    now: number = Date.now(),
    meta?: TMeta
  ): number {
    const key = this.normalizeKey(primaryKey);
    this.cancelInternal(key, ...aliases);

    const normalizedAliases = Array.from(
      new Set(
        [
          key,
          ...aliases
            .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
            .map((a) => this.normalizeKey(a)),
        ]
      )
    );

    const safeDelay = Math.max(0, Math.floor(delayMs));
    const fireAtMs = now + safeDelay;
    const timer = setTimeout(() => {
      const current = this.pending.get(key);
      if (!current || current.scheduledAt !== now) return;
      this.pending.delete(key);
      this.onChange?.();
      onFire();
    }, safeDelay);

    this.pending.set(key, {
      timer,
      scheduledAt: now,
      fireAtMs,
      aliases: normalizedAliases,
      meta,
    });
    this.onChange?.();
    return now;
  }

  private cancelInternal(...keys: Array<string | undefined | null>): boolean {
    const targets = new Set(
      keys
        .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        .map((k) => this.normalizeKey(k))
    );
    if (targets.size === 0) return false;

    let cancelled = false;
    for (const [primaryKey, entry] of this.pending.entries()) {
      const hit = targets.has(primaryKey) || entry.aliases.some((alias) => targets.has(alias));
      if (hit) {
        clearTimeout(entry.timer);
        this.pending.delete(primaryKey);
        cancelled = true;
      }
    }
    return cancelled;
  }

  cancel(...keys: Array<string | undefined | null>): boolean {
    const cancelled = this.cancelInternal(...keys);
    if (cancelled) {
      this.onChange?.();
    }
    return cancelled;
  }

  clearAll(): void {
    const hadEntries = this.pending.size > 0;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
    }
    this.pending.clear();
    if (hadEntries) {
      this.onChange?.();
    }
  }

  exportPending(): Array<{
    key: string;
    fireAtMs: number;
    aliases: string[];
    meta?: TMeta;
  }> {
    return Array.from(this.pending.entries()).map(([key, entry]) => ({
      key,
      fireAtMs: entry.fireAtMs,
      aliases: [...entry.aliases],
      ...(entry.meta !== undefined ? { meta: entry.meta } : {}),
    }));
  }

  hasPending(key: string): boolean {
    const target = this.normalizeKey(key);
    for (const [primaryKey, entry] of this.pending.entries()) {
      if (primaryKey === target || entry.aliases.includes(target)) return true;
    }
    return false;
  }

  get size(): number {
    return this.pending.size;
  }
}
