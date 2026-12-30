/** Where each kind of report goes, beside the address of the cron runs. */
export const ZEUS_ENDPOINT = {
  cronRuns: "cron-runs",
  callFailures: "external-call-failures",
  callRollups: "external-call-rollups",
} as const;

export const CRON_STATUS = {
  ok: "ok",
  failed: "failed",
  /** It ran and had nothing to do. */
  skipped: "skipped",
} as const;

/** The timed jobs, as Zeus lists them. */
export const CRON_JOB = {
  auditRetention: "audit-retention",
} as const;

/** What the API calls outside. One name for every managed host: which one it was never leaves the server. */
export const EXTERNAL_API = {
  sshHosts: "ssh-hosts",
} as const;
