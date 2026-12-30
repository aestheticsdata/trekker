import { readZeusSettings } from "@config/zeus-settings";
import { Module } from "@nestjs/common";
import { CronRuns } from "./cron-runs";
import { ExternalCalls } from "./external-calls";
import { ZeusClient } from "./zeus-client";

/**
 * What the API tells Zeus, the fleet's console (TRE-173): its timed runs and its calls to the
 * outside. Imported by the modules that have some.
 */
@Module({
  providers: [{ provide: ZeusClient, useFactory: () => new ZeusClient(readZeusSettings()) }, CronRuns, ExternalCalls],
  exports: [CronRuns, ExternalCalls],
})
export class ZeusModule {}
