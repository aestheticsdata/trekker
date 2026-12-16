/**
 * The expiry choices of the share dialog (TRE-170), and turning one into a date.
 * Pure, so `scripts/verify-shares.ts` can put it through node.
 */

export const EXPIRY_PRESET = { hour: "hour", day: "day", week: "week", month: "month", custom: "custom" } as const;

export type ExpiryPreset = (typeof EXPIRY_PRESET)[keyof typeof EXPIRY_PRESET];

const HOUR_MS = 60 * 60 * 1000;

const PRESET_MS: Readonly<Record<Exclude<ExpiryPreset, typeof EXPIRY_PRESET.custom>, number>> = {
  [EXPIRY_PRESET.hour]: HOUR_MS,
  [EXPIRY_PRESET.day]: 24 * HOUR_MS,
  [EXPIRY_PRESET.week]: 7 * 24 * HOUR_MS,
  [EXPIRY_PRESET.month]: 30 * 24 * HOUR_MS,
};

/** A year, the server's own ceiling. */
export const MAX_SHARE_MS = 365 * 24 * HOUR_MS;

/**
 * The date a choice means, or null when a custom date is missing, past, or
 * further than a year out. `custom` is a `datetime-local` value, read in the
 * browser's own time zone.
 */
export function expiryDate(preset: ExpiryPreset, custom: string, now: Date): Date | null {
  if (preset !== EXPIRY_PRESET.custom) return new Date(now.getTime() + PRESET_MS[preset]);
  if (custom === "") return null;
  const date = new Date(custom);
  const ahead = date.getTime() - now.getTime();
  if (Number.isNaN(ahead) || ahead < 60_000 || ahead > MAX_SHARE_MS) return null;
  return date;
}

/** A `datetime-local` value for a date, in local time: what the input's `min` and `max` want. */
export function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Four words from a 54-character alphabet with no look-alikes: about 90 bits, readable over the phone. */
export function generatePassword(random: (size: number) => Uint8Array): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = random(16);
  const chars = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]);
  return [0, 4, 8, 12].map((at) => chars.slice(at, at + 4).join("")).join("-");
}

/** How every share date is written: day, month, year and the time, in the reader's own zone. */
export function formatShareDate(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}
