import { GoneException, HttpException, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { hashSync } from "bcryptjs";
import { Readable } from "node:stream";
import { SHARE_KIND } from "@shares/share-rules";
import { SharesService } from "@shares/shares.service";

import type { AuditService } from "@audit/audit.service";
import type { RateLimitService } from "@audit/rate-limit.service";
import type { DownloadPlan, DownloadService } from "@fs/download.service";
import type { PrismaService } from "../prisma/prisma.service";

/** TRE-170 — the service's refusals, with the database, the host and the limiter faked. */

const ID = "AAAAAAAAAAAAAAAAAAAAAA";
const VISITOR = { ip: "203.0.113.9" };
const PASSWORD = "correct horse";
const HASH = hashSync(PASSWORD, 4);

interface Row {
  id: string;
  userId: string;
  hostId: string;
  paths: unknown;
  filename: string;
  kind: string;
  passwordHash: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  downloads: number;
  lastUsedAt: Date | null;
  createdAt: Date;
}

function row(change: Partial<Row> = {}): Row {
  return {
    id: ID,
    userId: "user-1",
    hostId: "host-1",
    paths: ["/srv/dd50/report.pdf"],
    filename: "report.pdf",
    kind: SHARE_KIND.file,
    passwordHash: null,
    expiresAt: new Date(Date.now() + 3_600_000),
    revokedAt: null,
    downloads: 0,
    lastUsedAt: null,
    createdAt: new Date(),
    ...change,
  };
}

function serviceWith(stored: Row | null, allowed = true) {
  const prisma = {
    shareLinks: {
      findUnique: jest.fn().mockResolvedValue(stored),
      update: jest.fn().mockResolvedValue(stored),
    },
  } as unknown as PrismaService;
  const plan: DownloadPlan = {
    realPath: "/srv/dd50/report.pdf",
    filename: "report.pdf",
    kind: "file",
    size: 5,
  } as DownloadPlan;
  const planFn = jest.fn().mockResolvedValue(plan);
  const bundleFn = jest.fn().mockResolvedValue(Readable.from(["zip"]));
  const download = {
    plan: planFn,
    stream: jest.fn().mockResolvedValue(Readable.from(["hello"])),
    bundle: bundleFn,
  } as unknown as DownloadService;
  const limits = {
    consume: jest.fn().mockResolvedValue({ allowed, resetSeconds: 60 }),
  } as unknown as RateLimitService;
  const auditOpen = jest.fn().mockResolvedValue("row-1");
  const audit = {
    open: auditOpen,
    settle: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditService;
  return { service: new SharesService(prisma, download, limits, audit), planFn, bundleFn, auditOpen };
}

describe("public view", () => {
  it("says only that a protected link exists, never what it holds", async () => {
    const { service } = serviceWith(row({ passwordHash: HASH }));
    const view = await service.publicView(ID, VISITOR);
    expect(view.protected).toBe(true);
    expect(view.names).toBeUndefined();
    expect(view.filename).toBeUndefined();
  });

  it("names what a public link holds", async () => {
    const { service } = serviceWith(row());
    expect((await service.publicView(ID, VISITOR)).names).toEqual(["report.pdf"]);
  });

  it("refuses an unknown id, an expired link and a withdrawn one", async () => {
    await expect(serviceWith(null).service.publicView(ID, VISITOR)).rejects.toBeInstanceOf(NotFoundException);
    await expect(serviceWith(row()).service.publicView("not-an-id", VISITOR)).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      serviceWith(row({ expiresAt: new Date(Date.now() - 1000) })).service.publicView(ID, VISITOR),
    ).rejects.toBeInstanceOf(GoneException);
    await expect(serviceWith(row({ revokedAt: new Date() })).service.publicView(ID, VISITOR)).rejects.toBeInstanceOf(
      GoneException,
    );
  });

  it("refuses once the per-IP limit is spent", async () => {
    await expect(serviceWith(row(), false).service.publicView(ID, VISITOR)).rejects.toBeInstanceOf(HttpException);
  });
});

describe("password", () => {
  it("unlocks with the right one and names the contents", async () => {
    const { service } = serviceWith(row({ passwordHash: HASH }));
    expect((await service.unlock(ID, PASSWORD, VISITOR)).names).toEqual(["report.pdf"]);
  });

  it("refuses a wrong one, and never opens the file", async () => {
    const { service, planFn, auditOpen } = serviceWith(row({ passwordHash: HASH }));
    await expect(service.unlock(ID, "wrong", VISITOR)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.open(ID, "wrong", VISITOR)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.open(ID, null, VISITOR)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(planFn).not.toHaveBeenCalled();
    expect(auditOpen).not.toHaveBeenCalled();
  });
});

describe("download", () => {
  it("re-plans with the issuer's id, audits against the issuer, and serves one file as itself", async () => {
    const { service, planFn, auditOpen } = serviceWith(row());
    const opened = await service.open(ID, null, VISITOR);
    expect(planFn).toHaveBeenCalledWith("user-1", "host-1", "/srv/dd50/report.pdf", { charge: false });
    expect(auditOpen).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-1", kind: "share.used" }));
    expect(opened.kind).toBe(SHARE_KIND.file);
    expect(opened.size).toBe(5);
  });

  it("bundles several entries into one zip", async () => {
    const { service, bundleFn } = serviceWith(
      row({ paths: ["/srv/a", "/srv/b"], filename: "a-and-1-more.zip", kind: SHARE_KIND.zip }),
    );
    const opened = await service.open(ID, null, VISITOR);
    expect(bundleFn).toHaveBeenCalled();
    expect(opened.kind).toBe(SHARE_KIND.zip);
    expect(opened.size).toBeNull();
  });
});
