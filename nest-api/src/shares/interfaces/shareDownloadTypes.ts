import type { ShareKind } from "@shares/interfaces/shareTypes";
import type { Readable } from "node:stream";

/** A share link opened for download: the bytes, what to call them, and the row to close after. */
export interface OpenedShare {
  stream: Readable;
  filename: string;
  kind: ShareKind;
  /** Bytes, for one file. Null for a zip, whose size is not known until it is sent. */
  size: number | null;
  settle: (bytes: number, outcome: "success" | "failure", detail?: string) => Promise<void>;
}

/** Who is asking for a public share route: the only two things known about them. */
export interface ShareVisitor {
  ip: string;
  userAgent?: string;
}
