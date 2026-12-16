import type { SHARE_KIND, SHARE_STATE } from "@shares/share-rules";

export type ShareState = (typeof SHARE_STATE)[keyof typeof SHARE_STATE];
export type ShareKind = (typeof SHARE_KIND)[keyof typeof SHARE_KIND];

/** The fields of a stored link the rules read. */
export interface ShareTimes {
  expiresAt: Date;
  revokedAt: Date | null;
}

/** A link as its issuer sees it in the list. Never the password, never its hash. */
export interface ShareView {
  id: string;
  url: string;
  hostId: string;
  hostLabel: string;
  filename: string;
  kind: ShareKind;
  /** The shared entries' names, in the order they were selected. */
  names: string[];
  protected: boolean;
  state: ShareState;
  expiresAt: string;
  createdAt: string;
  downloads: number;
  lastUsedAt: string | null;
}

/**
 * What the public page is told about a link.
 *
 * A protected link says only that it exists and when it expires until the
 * password has been given; the names of the files are part of what the
 * password protects.
 */
export interface SharePublicView {
  protected: boolean;
  expiresAt: string;
  filename?: string;
  kind?: ShareKind;
  names?: string[];
}
