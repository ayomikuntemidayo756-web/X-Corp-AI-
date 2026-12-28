export const DEFAULT_ADMIN_EMAILS: string[] = [
  'ayomikuntemidayo756@gmail.com',
  'ayomidetemidayo625@gmail.com',
];

export const DEFAULT_ADMIN_PHONES: string[] = ['2348060007253', '2349037016012'];

export interface DailyAiUsageState {
  date: string;
  count: number;
  mediaCount: number;
}

export interface QuotaTarget {
  dailyAiUsage: DailyAiUsageState;
  isAdminAccount: boolean;
}

export interface QuotaConsumptionResult {
  allowed: boolean;
  used: number;
  limit: number;
  resetsAtUtc: string;
}

export interface QuotaSnapshot {
  usedToday: number;
  limitToday: number;
  mediaUsedToday: number;
  mediaLimitToday: number;
  resetsAtUtc: string;
  isAdmin: boolean;
  quotaExhausted: boolean;
}

export function normalizeAdminPhone(raw: string | undefined | null): string {
  if (typeof raw !== 'string') return '';
  const withoutDomain = raw.split('@')[0]?.split(':')[0] ?? '';
  return withoutDomain.replace(/\D/g, '');
}

export function parseAdminEmails(envValue?: string): Set<string> {
  const source = envValue?.trim() ? envValue.split(',') : DEFAULT_ADMIN_EMAILS;
  return new Set(source.map((e) => e.trim().toLowerCase()).filter(Boolean));
}

export function parseAdminPhones(envValue?: string): Set<string> {
  const source = envValue?.trim() ? envValue.split(',') : DEFAULT_ADMIN_PHONES;
  return new Set(source.map((p) => normalizeAdminPhone(p)).filter(Boolean));
}

export function isAdminPhone(
  phoneOrJid: string | undefined | null,
  adminPhones: Set<string>
): boolean {
  const digits = normalizeAdminPhone(phoneOrJid);
  if (!digits) return false;
  return adminPhones.has(digits);
}

export function clampDailyLimit(raw: string | number | undefined, fallback: number, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

export function isAdminEmail(
  email: string | undefined | null,
  emailVerified: boolean | undefined,
  adminEmails: Set<string>
): boolean {
  if (!emailVerified || typeof email !== 'string') return false;
  return adminEmails.has(email.trim().toLowerCase());
}

export function getUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(now: Date = new Date()): string {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)
  );
  return next.toISOString();
}

export function ensureDailyAiUsageCurrent(target: QuotaTarget, now: Date = new Date()): void {
  const today = getUtcDateKey(now);
  if (!target.dailyAiUsage || target.dailyAiUsage.date !== today) {
    target.dailyAiUsage = { date: today, count: 0, mediaCount: 0 };
  }
}

export function consumeDailyAiQuota(
  target: QuotaTarget,
  kind: 'text' | 'media',
  limits: { text: number; media: number },
  now: Date = new Date()
): QuotaConsumptionResult {
  ensureDailyAiUsageCurrent(target, now);
  const resetsAtUtc = getNextUtcMidnightIso(now);
  const limit = kind === 'media' ? limits.media : limits.text;
  const current = kind === 'media' ? target.dailyAiUsage.mediaCount : target.dailyAiUsage.count;
  if (target.isAdminAccount) {
    if (kind === 'media') target.dailyAiUsage.mediaCount += 1;
    else target.dailyAiUsage.count += 1;
    return { allowed: true, used: current + 1, limit, resetsAtUtc };
  }
  if (current >= limit) {
    return { allowed: false, used: current, limit, resetsAtUtc };
  }
  if (kind === 'media') target.dailyAiUsage.mediaCount += 1;
  else target.dailyAiUsage.count += 1;
  return { allowed: true, used: current + 1, limit, resetsAtUtc };
}

export function buildQuotaSnapshot(
  target: QuotaTarget,
  limits: { text: number; media: number },
  now: Date = new Date()
): QuotaSnapshot {
  ensureDailyAiUsageCurrent(target, now);
  return {
    usedToday: target.dailyAiUsage.count,
    limitToday: limits.text,
    mediaUsedToday: target.dailyAiUsage.mediaCount,
    mediaLimitToday: limits.media,
    resetsAtUtc: getNextUtcMidnightIso(now),
    isAdmin: target.isAdminAccount,
    quotaExhausted: !target.isAdminAccount && target.dailyAiUsage.count >= limits.text,
  };
}
