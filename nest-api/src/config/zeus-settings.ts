import type { ZeusSettings } from "../zeus/interfaces/zeusTypes";

/**
 * Where the API reports its timed runs and its outside calls (TRE-173). All optional: an unset or
 * empty address or token means nothing is sent, and no address is assumed.
 */
export function readZeusSettings(env: NodeJS.ProcessEnv = process.env): ZeusSettings {
  return {
    ingestUrl: env.ZEUS_INGEST_URL || null,
    ingestToken: env.ZEUS_INGEST_TOKEN || null,
    appName: env.ZEUS_APP_NAME || "trekker",
  };
}
