import type { SHARE_KIND, SHARE_STATE } from "@lib/api/shares";

export type ShareState = (typeof SHARE_STATE)[keyof typeof SHARE_STATE];
export type ShareKind = (typeof SHARE_KIND)[keyof typeof SHARE_KIND];

/** A link as its issuer sees it. Mirrors `ShareView` in nest-api/src/shares/interfaces/shareTypes.ts. */
export interface ShareLink {
  id: string;
  url: string;
  hostId: string;
  hostLabel: string;
  filename: string;
  kind: ShareKind;
  names: string[];
  protected: boolean;
  state: ShareState;
  expiresAt: string;
  createdAt: string;
  downloads: number;
  lastUsedAt: string | null;
}

/** What the recipient's page is told. A protected link names nothing until it is unlocked. */
export interface SharePublic {
  protected: boolean;
  expiresAt: string;
  filename?: string;
  kind?: ShareKind;
  names?: string[];
}

export interface NewShare {
  hostId: string;
  paths: string[];
  /** ISO 8601. */
  expiresAt: string;
  /** Absent for a public link. */
  password?: string;
}

/** What the share dialog is aimed at: entries of one directory on one host. */
export interface ShareTarget {
  hostId: string;
  directory: string;
  names: string[];
  /** Whether the only entry is a file, which is the one case that is not a zip. */
  singleFile: boolean;
}
