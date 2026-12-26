export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

export function isValidString(value: unknown, minLen: number, maxLen: number): value is string {
  return typeof value === 'string' && value.length >= minLen && value.length <= maxLen;
}

export function isValidInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function isValidNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export interface IntFieldRule {
  key: string;
  min: number;
  max: number;
}

export const BOT_CONFIG_INT_RULES: readonly IntFieldRule[] = [
  { key: 'maxWords', min: 8, max: 300 },
  { key: 'replyDelayMs', min: 0, max: 15000 },
  { key: 'unansweredReplyDelayMin', min: 0, max: 60 },
  { key: 'quietHoursTimezoneOffset', min: -12, max: 14 },
  { key: 'duplicateWindowSec', min: 0, max: 300 },
];

export function validateIntRules(
  raw: Record<string, unknown>,
  rules: readonly IntFieldRule[] = BOT_CONFIG_INT_RULES,
  prefix = 'config'
): ValidationResult<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const { key, min, max } of rules) {
    if (key in raw && raw[key] !== undefined) {
      if (!isValidInt(raw[key], min, max)) {
        return {
          ok: false,
          error: `${prefix}.${key} must be an integer between ${min} and ${max}.`,
        };
      }
      out[key] = raw[key];
    }
  }
  return { ok: true, value: out };
}
