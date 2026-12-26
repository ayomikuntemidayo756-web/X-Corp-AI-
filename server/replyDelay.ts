export const DEFAULT_UNANSWERED_REPLY_DELAY_MIN = 5;
export const MAX_UNANSWERED_REPLY_DELAY_MIN = 60;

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

export interface PendingReplyEntry {
  timer: ReturnType<typeof setTimeout>;
  scheduledAt: number;
  aliases: string[];
}

export class ReplyDelayScheduler {
  private readonly pending = new Map<string, PendingReplyEntry>();

  constructor(private readonly normalizeKey: (raw: string) => string = (k) => k.trim().toLowerCase()) {}

  schedule(
    primaryKey: string,
    delayMs: number,
    aliases: Array<string | undefined | null>,
    onFire: () => void,
    now: number = Date.now()
  ): number {
    const key = this.normalizeKey(primaryKey);
    this.cancel(key, ...aliases);

    const normalizedAliases = Array.from(
      new Set(
        [key, ...aliases.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).map((a) => this.normalizeKey(a))]
      )
    );

    const safeDelay = Math.max(0, Math.floor(delayMs));
    const timer = setTimeout(() => {
      const current = this.pending.get(key);
      if (!current || current.scheduledAt !== now) return;
      this.pending.delete(key);
      onFire();
    }, safeDelay);

    this.pending.set(key, {
      timer,
      scheduledAt: now,
      aliases: normalizedAliases,
    });
    return now;
  }

  cancel(...keys: Array<string | undefined | null>): boolean {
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

  clearAll(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
    }
    this.pending.clear();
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
