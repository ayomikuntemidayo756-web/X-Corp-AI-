import { ThinkingLevel } from '@google/genai';

export const PRIMARY_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const SECONDARY_GEMINI_MODEL = 'gemini-4-hydrogen';
export const TERTIARY_GEMINI_MODEL = 'gemini-3.5-flash';

export const TRACKED_GEMINI_MODELS = [
  PRIMARY_GEMINI_MODEL,
  SECONDARY_GEMINI_MODEL,
  TERTIARY_GEMINI_MODEL,
] as const;

export interface ModelHealthRecord {
  consecutiveFailures: number;
  cooldownUntil: number;
  totalSuccesses: number;
  totalFailures: number;
  lastError?: string;
  lastFailureAt: number;
}

export interface AiHealthSnapshotEntry {
  model: string;
  status: 'healthy' | 'cooldown';
  cooldownSecondsRemaining: number;
  consecutiveFailures: number;
  totalSuccesses: number;
  totalFailures: number;
  lastError?: string;
}

export interface AiHealthSnapshot {
  primaryModel: string;
  quotaPressureActive: boolean;
  models: AiHealthSnapshotEntry[];
}

export function isTransientGeminiError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('fetch failed') ||
    msg.includes('socket hang up') ||
    msg.includes('network timeout') ||
    msg.includes('AbortError') ||
    msg.includes('aborted')
  );
}

export function formatReadableAiError(raw: unknown): string {
  if (!raw) return 'Unknown error';
  const rawStr = raw instanceof Error ? raw.message : String(raw);

  let extracted = rawStr;
  try {
    const jsonMatch = rawStr.match(/\{[\s\S]*"message"\s*:\s*"([^"]+)"[\s\S]*\}/);
    if (jsonMatch && jsonMatch[1]) {
      extracted = jsonMatch[1];
    } else {
      const parsed = JSON.parse(rawStr);
      if (parsed?.error?.message) extracted = parsed.error.message;
    }
  } catch {
    // not JSON
  }

  if (rawStr.includes('503') || rawStr.includes('high demand') || rawStr.includes('UNAVAILABLE')) {
    return 'Google AI servers experiencing high traffic; automatic failover engaged.';
  }
  if (rawStr.includes('429') || rawStr.includes('RESOURCE_EXHAUSTED')) {
    return 'Google AI quota rate limit reached; retrying with backoff.';
  }
  if (
    rawStr.includes('ECONNRESET') ||
    rawStr.includes('ETIMEDOUT') ||
    rawStr.includes('fetch failed') ||
    rawStr.includes('network timeout') ||
    rawStr.includes('aborted')
  ) {
    return 'Network timeout reaching Google AI servers; retried.';
  }
  return extracted.slice(0, 200);
}

export function resolveModelThinkingLevel(
  model: string,
  requested?: ThinkingLevel,
  isFallback = false,
  underPressure = false
): ThinkingLevel {
  if (underPressure || isFallback) {
    if (model === 'gemini-3.5-flash-lite' && requested === ThinkingLevel.MINIMAL) {
      return ThinkingLevel.MINIMAL;
    }
    return ThinkingLevel.LOW;
  }
  if (model === 'gemini-4-hydrogen') {
    if (!requested || requested === ThinkingLevel.MINIMAL) {
      return ThinkingLevel.MEDIUM;
    }
    return requested;
  }
  if (model === 'gemini-3.5-flash') {
    return requested === ThinkingLevel.HIGH ? ThinkingLevel.MEDIUM : (requested ?? ThinkingLevel.LOW);
  }
  return requested ?? ThinkingLevel.LOW;
}

export class AiHealthTracker {
  private readonly records = new Map<string, ModelHealthRecord>();

  getRecord(model: string): ModelHealthRecord {
    let rec = this.records.get(model);
    if (!rec) {
      rec = {
        consecutiveFailures: 0,
        cooldownUntil: 0,
        totalSuccesses: 0,
        totalFailures: 0,
        lastFailureAt: 0,
      };
      this.records.set(model, rec);
    }
    return rec;
  }

  recordOutcome(model: string, ok: boolean, errMsg?: string, now: number = Date.now()): void {
    const rec = this.getRecord(model);
    if (ok) {
      rec.consecutiveFailures = 0;
      rec.cooldownUntil = 0;
      rec.totalSuccesses += 1;
      rec.lastError = undefined;
      return;
    }
    rec.consecutiveFailures += 1;
    rec.totalFailures += 1;
    rec.lastFailureAt = now;
    const raw = errMsg || '';
    if (raw) rec.lastError = formatReadableAiError(raw);
    const isRateLimit =
      raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED') || raw.includes('quota');
    const isUnavailable =
      raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand');
    const isTimeout =
      raw.includes('ETIMEDOUT') || raw.includes('aborted') || raw.includes('timeout');
    if (isRateLimit) {
      const cooldownMs = Math.min(
        300_000,
        60_000 * Math.pow(2, Math.max(0, rec.consecutiveFailures - 1))
      );
      rec.cooldownUntil = Math.max(rec.cooldownUntil, now + cooldownMs);
    } else if ((isUnavailable || isTimeout) && rec.consecutiveFailures >= 2) {
      const baseMs = isUnavailable ? 25_000 : 35_000;
      const cooldownMs = Math.min(
        180_000,
        baseMs * Math.pow(2, Math.max(0, rec.consecutiveFailures - 2))
      );
      rec.cooldownUntil = Math.max(rec.cooldownUntil, now + cooldownMs);
    }
  }

  isQuotaPressureActive(now: number = Date.now()): boolean {
    for (const model of TRACKED_GEMINI_MODELS) {
      const rec = this.records.get(model);
      if (!rec) continue;
      if (rec.cooldownUntil > now) return true;
      if (rec.lastFailureAt > 0 && now - rec.lastFailureAt < 90_000 && rec.consecutiveFailures > 0) {
        return true;
      }
    }
    return false;
  }

  orderModelsByHealth(chain: string[], now: number = Date.now()): string[] {
    const healthy = chain.filter((m) => this.getRecord(m).cooldownUntil <= now);
    const cooled = chain
      .filter((m) => this.getRecord(m).cooldownUntil > now)
      .sort((a, b) => this.getRecord(a).cooldownUntil - this.getRecord(b).cooldownUntil);
    return healthy.length > 0 ? [...healthy, ...cooled] : cooled;
  }

  getSnapshot(now: number = Date.now()): AiHealthSnapshot {
    return {
      primaryModel: PRIMARY_GEMINI_MODEL,
      quotaPressureActive: this.isQuotaPressureActive(now),
      models: TRACKED_GEMINI_MODELS.map((model) => {
        const rec = this.getRecord(model);
        const remainingMs = Math.max(0, rec.cooldownUntil - now);
        return {
          model,
          status: remainingMs > 0 ? ('cooldown' as const) : ('healthy' as const),
          cooldownSecondsRemaining: Math.ceil(remainingMs / 1000),
          consecutiveFailures: rec.consecutiveFailures,
          totalSuccesses: rec.totalSuccesses,
          totalFailures: rec.totalFailures,
          ...(rec.lastError ? { lastError: rec.lastError } : {}),
        };
      }),
    };
  }

  reset(): void {
    this.records.clear();
  }
}

export const defaultAiHealthTracker = new AiHealthTracker();
