import { Injectable } from "@nestjs/common";
import { errorCode } from "./error-code";
import { ZeusClient } from "./zeus-client";
import { CRON_STATUS, ZEUS_ENDPOINT } from "./zeus-names";

import type { CronJob, CronOutcome } from "./interfaces/zeusTypes";

/**
 * Reports each run of a timed job to Zeus, once it has ended. The job never waits for the report.
 *
 * No `schedule` is sent: the jobs here are intervals counted from the boot, and a cron expression
 * would have Zeus expect them at a time they never promised.
 */
@Injectable()
export class CronRuns {
  constructor(private readonly zeus: ZeusClient) {}

  async run(cron: CronJob, work: () => Promise<CronOutcome>): Promise<void> {
    const startedAt = new Date();
    const report = (outcome: CronOutcome) =>
      void this.zeus.send(ZEUS_ENDPOINT.cronRuns, {
        cron,
        ...outcome,
        startedAt: startedAt.toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
      });

    try {
      report(await work());
    } catch (error) {
      report({ status: CRON_STATUS.failed, summary: errorCode(error) });
      throw error;
    }
  }
}
