import { RetentionService } from "@audit/retention.service";
import { CronRuns } from "@zeus/cron-runs";
import { ZeusClient } from "@zeus/zeus-client";

import type { PrismaService } from "../prisma/prisma.service";

interface FakeSnapshotRow {
  id: string;
  createdAt: Date;
}

function fakePrisma(rows: FakeSnapshotRow[]): PrismaService {
  return {
    activityLog: {
      findMany: () => Promise.resolve([]),
      deleteMany: () => Promise.resolve({ count: 0 }),
    },
    permissionSnapshots: {
      findMany: ({ where, take }: { where: { createdAt: { lt: Date } }; take: number }) =>
        Promise.resolve(
          rows
            .filter((row) => row.createdAt < where.createdAt.lt)
            .slice(0, take)
            .map((row) => ({ id: row.id })),
        ),
      deleteMany: ({ where }: { where: { id: { in: string[] } } }) => {
        const before = rows.length;
        const doomed = new Set(where.id.in);
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          if (doomed.has(rows[index].id)) rows.splice(index, 1);
        }
        return Promise.resolve({ count: before - rows.length });
      },
    },
  } as unknown as PrismaService;
}

const zeusSettings = { ingestUrl: null, ingestToken: null, appName: "trekker" };
const silentRuns = () => new CronRuns(new ZeusClient(zeusSettings));

describe("RetentionService — permission snapshots (TRE-75)", () => {
  it("removes a snapshot older than 30 days and keeps a recent one", async () => {
    const now = new Date("2026-08-24T00:00:00.000Z");
    const old = new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000);
    const recent = new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000);
    const rows: FakeSnapshotRow[] = [
      { id: "old-1", createdAt: old },
      { id: "recent-1", createdAt: recent },
    ];

    const service = new RetentionService(fakePrisma(rows), silentRuns());
    const result = await service.prune(now);

    expect(result.snapshots).toBe(1);
    expect(rows.map((row) => row.id)).toEqual(["recent-1"]);
  });

  it("removes nothing when every snapshot is within the window", async () => {
    const now = new Date("2026-08-24T00:00:00.000Z");
    const rows: FakeSnapshotRow[] = [{ id: "recent-1", createdAt: new Date(now.getTime() - 24 * 60 * 60 * 1000) }];

    const service = new RetentionService(fakePrisma(rows), silentRuns());
    const result = await service.prune(now);

    expect(result.snapshots).toBe(0);
    expect(rows).toHaveLength(1);
  });
});

describe("RetentionService — its timed runs, for Zeus (TRE-173)", () => {
  const OLD = new Date("2020-01-01T00:00:00.000Z");
  const FIRST_RUN_MS = 5 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  /** The service with its timers running, and the reports its runs send. */
  function started(prisma: PrismaService) {
    const zeus = new ZeusClient(zeusSettings);
    const send = jest.spyOn(zeus, "send").mockResolvedValue();
    const service = new RetentionService(prisma, new CronRuns(zeus));
    service.onModuleInit();
    return { service, reports: () => send.mock.calls.map(([, report]) => report) };
  }

  it("reports what the first run removed, then a day with nothing to do as skipped", async () => {
    const { service, reports } = started(fakePrisma([{ id: "old-1", createdAt: OLD }]));
    await jest.advanceTimersByTimeAsync(FIRST_RUN_MS);
    const summary = "0 audit rows and 1 permission snapshots removed";
    expect(reports()).toEqual([expect.objectContaining({ cron: "audit-retention", status: "ok", summary })]);

    await jest.advanceTimersByTimeAsync(DAY_MS);
    expect(reports()).toHaveLength(2);
    expect(reports()[1]).toMatchObject({ status: "skipped", summary: "nothing past its retention" });
    service.onModuleDestroy();
  });

  it("reports a step that swallowed its error as failed, without the error's words", async () => {
    const prisma = fakePrisma([{ id: "old-1", createdAt: OLD }]);
    prisma.activityLog.findMany = (() => Promise.reject(new Error("db.example is gone"))) as never;
    const { service, reports } = started(prisma);
    await jest.advanceTimersByTimeAsync(FIRST_RUN_MS);
    const summary = "2 of 3 steps failed; 0 audit rows and 1 permission snapshots removed";
    expect(reports()).toEqual([expect.objectContaining({ status: "failed", summary })]);
    service.onModuleDestroy();
  });
});
