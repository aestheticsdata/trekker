import type { WalkedEntry } from "@fs/tree-walk";

/** One root to archive and what the walk found under it (TRE-170). */
export interface ZipSource {
  root: string;
  entries: readonly WalkedEntry[];
}
