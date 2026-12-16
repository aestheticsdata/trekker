import { randomBytes } from "node:crypto";

import type { ShareKind, ShareState, ShareTimes } from "@shares/interfaces/shareTypes";

/**
 * The parts of a share link (TRE-170) that are a function of their inputs, kept
 * apart from the service so each can be tried in a unit test.
 */

export const SHARE_STATE = { active: "active", expired: "expired", revoked: "revoked" } as const;

export const SHARE_KIND = { file: "file", zip: "zip" } as const;

/** A minute. Shorter than this is a link that expires while it is being pasted. */
export const MIN_SHARE_SECONDS = 60;

/** A year. A link meant to outlive that is a folder somebody should have an account for. */
export const MAX_SHARE_SECONDS = 365 * 24 * 60 * 60;

/** At most this many entries in one link, the same bound the context menu can select comfortably. */
export const MAX_SHARE_PATHS = 200;

/** bcrypt's own input limit is 72 bytes; refusing more says so instead of silently ignoring the tail. */
export const MAX_SHARE_PASSWORD = 72;

export const MIN_SHARE_PASSWORD = 8;

const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** 128 random bits, base64url: the URL's whole secret for a public link. */
export function newShareId(): string {
  return randomBytes(16).toString("base64url");
}

/** Checked before any database read, so a garbage id costs nothing. */
export function isShareId(value: string): boolean {
  return ID_PATTERN.test(value);
}

export function shareState(times: ShareTimes, now: Date): ShareState {
  if (times.revokedAt !== null) return SHARE_STATE.revoked;
  if (times.expiresAt.getTime() <= now.getTime()) return SHARE_STATE.expired;
  return SHARE_STATE.active;
}

/** Null when the expiry is acceptable, otherwise the sentence that refuses it. */
export function expiryProblem(expiresAt: Date, now: Date): string | null {
  if (Number.isNaN(expiresAt.getTime())) return "expiresAt is not a date.";
  const seconds = (expiresAt.getTime() - now.getTime()) / 1000;
  if (seconds < MIN_SHARE_SECONDS) return "A share link has to live for at least a minute.";
  if (seconds > MAX_SHARE_SECONDS) return "A share link can live for a year at most.";
  return null;
}

export function basename(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

/**
 * The name two entries would share at the top of the archive, if any.
 *
 * Selected from one directory they cannot collide, but the paths stored are
 * the resolved ones, and two symlinks can resolve to two files with one name.
 */
export function duplicateName(paths: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const path of paths) {
    const name = basename(path);
    if (seen.has(name)) return name;
    seen.add(name);
  }
  return null;
}

/**
 * What the recipient's download is called, and whether it is a zip.
 *
 * One file is itself. One directory is `<name>.zip`, as the signed-in download
 * names it. Several entries are named after the first, with how many follow.
 */
export function downloadShape(paths: readonly string[], firstIsFile: boolean): { filename: string; kind: ShareKind } {
  const first = basename(paths[0] ?? "share");
  if (paths.length === 1 && firstIsFile) return { filename: first, kind: SHARE_KIND.file };
  if (paths.length === 1) return { filename: `${first}.zip`, kind: SHARE_KIND.zip };
  return { filename: `${stem(first)}-and-${paths.length - 1}-more.zip`, kind: SHARE_KIND.zip };
}

function stem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? name : name.slice(0, dot);
}
