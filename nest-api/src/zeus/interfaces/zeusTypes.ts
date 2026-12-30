import type { CRON_JOB, CRON_STATUS, EXTERNAL_API, ZEUS_ENDPOINT } from "../zeus-names";

export type ZeusEndpoint = (typeof ZEUS_ENDPOINT)[keyof typeof ZEUS_ENDPOINT];
export type CronJob = (typeof CRON_JOB)[keyof typeof CRON_JOB];
export type CronStatus = (typeof CRON_STATUS)[keyof typeof CRON_STATUS];
export type ExternalApi = (typeof EXTERNAL_API)[keyof typeof EXTERNAL_API];

/** Null: not set, and nothing is sent. */
export interface ZeusSettings {
  ingestUrl: string | null;
  ingestToken: string | null;
  appName: string;
}

/** How a run ended. The summary leaves the server: counts and fixed words only. */
export interface CronOutcome {
  status: CronStatus;
  summary: string;
}

/** One call to the outside. `failure` is null when somebody answered, even to say no. */
export interface ExternalCall {
  api: ExternalApi;
  startedAt: Date;
  failure: string | null;
}

/** The calls to one service since the last count was sent. */
export interface CallCount {
  total: number;
  failed: number;
  sumMs: number;
  maxMs: number;
}
