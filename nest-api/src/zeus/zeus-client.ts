import { Logger } from "@nestjs/common";
import { errorCode } from "./error-code";

import type { ZeusEndpoint, ZeusSettings } from "./interfaces/zeusTypes";

const TIMEOUT_MS = 2000;

/**
 * Sends reports to Zeus, the fleet's console (TRE-173). The contract is `docs/reporting/README.md` in
 * Zeus's repository: one try, two seconds, and a lost report never disturbs what it is about.
 * Without an address or a token, nothing is sent. Built by `zeus.module.ts` from the settings.
 */
export class ZeusClient {
  private readonly logger = new Logger(ZeusClient.name);
  private isFailing = false;

  constructor(private readonly settings: ZeusSettings) {}

  /** Never throws. */
  async send(endpoint: ZeusEndpoint, report: object): Promise<void> {
    const { ingestUrl, ingestToken, appName } = this.settings;
    if (ingestUrl === null || ingestToken === null) return;
    try {
      // The setting is the full address of the cron runs; the others are its neighbours.
      const response = await fetch(new URL(endpoint, ingestUrl), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${ingestToken}` },
        body: JSON.stringify({ app: appName, ...report }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.body?.cancel();
      if (response.ok) this.isFailing = false;
      else this.warn(`${endpoint} answered ${response.status}`);
    } catch (error) {
      this.warn(`${endpoint} did not answer (${errorCode(error)})`);
    }
  }

  /** Once per breakdown, not once per report. */
  private warn(reason: string): void {
    if (!this.isFailing) this.logger.warn(`Zeus takes no report: ${reason}`);
    this.isFailing = true;
  }
}
