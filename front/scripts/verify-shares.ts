/**
 * The share dialog's expiry and password helpers (TRE-170), put through node.
 *
 *   node scripts/verify-shares.ts        (or: pnpm verify:shares)
 */

import { EXPIRY_PRESET, expiryDate, generatePassword, MAX_SHARE_MS } from "../src/lib/shares/shareExpiry.ts";

let failures = 0;
let checks = 0;

function check(what: string, held: boolean) {
  checks += 1;
  if (!held) {
    failures += 1;
    console.log(`FAIL ${what}`);
  }
}

const now = new Date("2026-12-16T12:00:00Z");
const hour = 60 * 60 * 1000;

check("1 hour", expiryDate(EXPIRY_PRESET.hour, "", now)?.getTime() === now.getTime() + hour);
check("1 day", expiryDate(EXPIRY_PRESET.day, "", now)?.getTime() === now.getTime() + 24 * hour);
check("7 days", expiryDate(EXPIRY_PRESET.week, "", now)?.getTime() === now.getTime() + 7 * 24 * hour);
check("30 days", expiryDate(EXPIRY_PRESET.month, "", now)?.getTime() === now.getTime() + 30 * 24 * hour);
check("custom, empty", expiryDate(EXPIRY_PRESET.custom, "", now) === null);
check("custom, past", expiryDate(EXPIRY_PRESET.custom, "2026-12-15T12:00", now) === null);
check("custom, nonsense", expiryDate(EXPIRY_PRESET.custom, "soon", now) === null);
const tooFar = new Date(now.getTime() + MAX_SHARE_MS + 24 * hour).toISOString();
check("custom, past a year", expiryDate(EXPIRY_PRESET.custom, tooFar, now) === null);
const nextWeek = new Date(now.getTime() + 7 * 24 * hour).toISOString();
check("custom, next week", expiryDate(EXPIRY_PRESET.custom, nextWeek, now)?.toISOString() === nextWeek);

let seed = 0;
const counting = (size: number) => Uint8Array.from({ length: size }, () => seed++);
const password = generatePassword(counting);
check("password shape", /^[a-zA-Z2-9]{4}(-[a-zA-Z2-9]{4}){3}$/.test(password));
check("password long enough for the server", password.length >= 8);
check("no look-alikes", !/[01lIoO]/.test(password));

console.log(`\n${checks - failures}/${checks} assertions held.`);
if (failures > 0) process.exit(1);
