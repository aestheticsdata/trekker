/** One of the prune's three deletions. `failed`: it stopped on an error, after `removed` rows. */
export interface PruneStep {
  removed: number;
  failed: boolean;
}

/** What one prune removed, and how many of its three deletions could not finish. */
export interface PruneResult {
  ordinary: number;
  destructive: number;
  snapshots: number;
  failedSteps: number;
}
