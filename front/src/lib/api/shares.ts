import { API_ORIGIN, apiRequest } from "@lib/api/client";

import type { NewShare, ShareLink, SharePublic } from "@lib/api/interfaces/shareTypes";

/**
 * Share links (TRE-170). The issuer's three calls go through the session like
 * everything else; the recipient's go to `/api/s/…`, which has no session, and
 * mark themselves as credential checks so a wrong password's 401 is shown on
 * the page rather than sending a stranger to the sign-in screen.
 */

export const SHARE_STATE = { active: "active", expired: "expired", revoked: "revoked" } as const;

export const SHARE_KIND = { file: "file", zip: "zip" } as const;

export const MIN_SHARE_PASSWORD = 8;

export async function createShare(share: NewShare, csrfToken: string | null): Promise<ShareLink> {
  return (await apiRequest("/shares", { method: "POST", body: share, csrfToken })) as ShareLink;
}

export async function listShares(): Promise<ShareLink[]> {
  return (await apiRequest("/shares")) as ShareLink[];
}

export async function revokeShare(id: string, csrfToken: string | null): Promise<ShareLink> {
  return (await apiRequest(`/shares/${encodeURIComponent(id)}`, { method: "DELETE", csrfToken })) as ShareLink;
}

export async function readShare(id: string): Promise<SharePublic> {
  return (await apiRequest(`/s/${encodeURIComponent(id)}`, { credentialCheck: true })) as SharePublic;
}

export async function unlockShare(id: string, password: string): Promise<SharePublic> {
  return (await apiRequest(`/s/${encodeURIComponent(id)}/unlock`, {
    method: "POST",
    body: { password },
    credentialCheck: true,
  })) as SharePublic;
}

/** Where the browser goes to save the file: an anchor for a public link, a form's action for a protected one. */
export function shareDownloadUrl(id: string): string {
  return `${API_ORIGIN}/api/s/${encodeURIComponent(id)}/download`;
}
