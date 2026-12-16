import {
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { compare, hash } from "bcryptjs";
import { AuditService } from "@audit/audit.service";
import { LIMITS } from "@audit/limits";
import { RateLimitService } from "@audit/rate-limit.service";
import { DownloadService } from "@fs/download.service";
import {
  basename,
  downloadShape,
  duplicateName,
  expiryProblem,
  isShareId,
  newShareId,
  SHARE_KIND,
  SHARE_STATE,
  shareState,
} from "@shares/share-rules";
import { PrismaService } from "../prisma/prisma.service";

import type { DownloadPlan } from "@fs/download.service";
import type { CreateShareDto } from "@shares/dto/create-share.dto";
import type { OpenedShare, ShareVisitor } from "@shares/interfaces/shareDownloadTypes";
import type { ShareKind, SharePublicView, ShareView } from "@shares/interfaces/shareTypes";

const BCRYPT_ROUNDS = 10;

/** The list shows this many, newest first. Older links still work; they are just off the page. */
const LIST_LIMIT = 200;

interface ShareRow {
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

/**
 * Share links (TRE-170): a file, several files or a directory, handed to
 * somebody with no account, publicly or behind a password, until a date the
 * issuer chose.
 *
 * The signed links of TRE-66 stay as they are — one file, a day at most, no
 * state. These are their stored counterpart, and they reuse everything that
 * reads a file: `DownloadService.plan` is the whole access check, run with the
 * issuer's id at creation and again on every download, so a narrowed root, a
 * denylisted path or a removed account refuses a link that was valid when it
 * was made.
 */
@Injectable()
export class SharesService {
  private readonly logger = new Logger(SharesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly download: DownloadService,
    private readonly limits: RateLimitService,
    private readonly audit: AuditService,
  ) {}

  async create(userId: string, dto: CreateShareDto): Promise<ShareView> {
    const now = new Date();
    const expiresAt = new Date(dto.expiresAt);
    const problem = expiryProblem(expiresAt, now);
    if (problem !== null) throw new UnprocessableEntityException(problem);

    // Every entry planned with the issuer's id before a row exists: a link may
    // only be made for what this account could download right now.
    const plans: DownloadPlan[] = [];
    for (const path of dto.paths) {
      plans.push(await this.download.plan(userId, dto.hostId, path, { charge: false }));
    }
    const paths = plans.map((plan) => plan.realPath);

    const clash = duplicateName(paths);
    if (clash !== null) {
      throw new UnprocessableEntityException(`Two of these entries are both called ${clash}; share them separately.`);
    }

    const shape = downloadShape(paths, plans[0]?.kind === "file");
    const row = await this.prisma.shareLinks.create({
      data: {
        id: newShareId(),
        userId,
        hostId: dto.hostId,
        paths,
        filename: shape.filename,
        kind: shape.kind,
        passwordHash: dto.password ? await hash(dto.password, BCRYPT_ROUNDS) : null,
        expiresAt,
      },
      include: { host: { select: { label: true } } },
    });
    return this.view(row, row.host.label, now);
  }

  async list(userId: string): Promise<ShareView[]> {
    const now = new Date();
    const rows = await this.prisma.shareLinks.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: LIST_LIMIT,
      include: { host: { select: { label: true } } },
    });
    return rows.map((row) => this.view(row, row.host.label, now));
  }

  /** Another account's id reads as 404, as bookmarks do. Revoking twice is not an error. */
  async revoke(userId: string, id: string): Promise<ShareView> {
    const found = isShareId(id)
      ? await this.prisma.shareLinks.findFirst({ where: { id, userId }, select: { id: true, revokedAt: true } })
      : null;
    if (found === null) throw new NotFoundException("No such share link.");
    const row = await this.prisma.shareLinks.update({
      where: { id },
      data: { revokedAt: found.revokedAt ?? new Date() },
      include: { host: { select: { label: true } } },
    });
    return this.view(row, row.host.label, new Date());
  }

  /** What the public page shows before anything is unlocked. */
  async publicView(id: string, visitor: ShareVisitor): Promise<SharePublicView> {
    await this.spendAccess(visitor);
    const row = await this.live(id);
    if (row.passwordHash !== null) return { protected: true, expiresAt: row.expiresAt.toISOString() };
    return this.contents(row);
  }

  /** The password checked, and what it was protecting. */
  async unlock(id: string, password: string, visitor: ShareVisitor): Promise<SharePublicView> {
    await this.spendAccess(visitor);
    const row = await this.live(id);
    await this.checkPassword(row, password, visitor);
    return this.contents(row);
  }

  /**
   * Everything that can refuse, then the bytes.
   *
   * The password is checked again here even though the page checked it a
   * moment ago: the download is its own request, and nothing about the first
   * one is remembered between them.
   */
  async open(id: string, password: string | null, visitor: ShareVisitor): Promise<OpenedShare> {
    await this.spendAccess(visitor);
    const row = await this.live(id);
    if (row.passwordHash !== null) await this.checkPassword(row, password ?? "", visitor);

    const paths = pathsOf(row.paths);
    const plans: DownloadPlan[] = [];
    for (const path of paths) {
      plans.push(await this.download.plan(row.userId, row.hostId, path, { charge: false }));
    }
    const single = plans.length === 1 ? plans[0] : undefined;
    const asFile = single !== undefined && single.kind === "file";

    // Written before the first byte, attributed to whoever issued the link —
    // the account that handed the URL out is the one accountable for where it
    // went. The IP is what tells one use from another.
    const rowId = await this.audit.open({
      userId: row.userId,
      hostId: row.hostId,
      kind: "share.used",
      summary: `share link used for ${row.filename}`,
      tag: row.passwordHash === null ? "public" : "password",
      destructive: false,
      payload: { paths, link: row.id, ip: visitor.ip, userAgent: visitor.userAgent?.slice(0, 120) },
    });
    const started = Date.now();

    await this.prisma.shareLinks.update({
      where: { id: row.id },
      data: { downloads: { increment: 1 }, lastUsedAt: new Date() },
    });

    const stream = single !== undefined ? await this.download.stream(single) : await this.download.bundle(plans);
    return {
      stream,
      filename: row.filename,
      kind: asFile ? SHARE_KIND.file : SHARE_KIND.zip,
      size: asFile ? (single.size ?? 0) : null,
      settle: (bytes, outcome, detail) => this.audit.settle(rowId, outcome, Date.now() - started, { bytes }, detail),
    };
  }

  private async live(id: string): Promise<ShareRow> {
    const row = isShareId(id) ? await this.prisma.shareLinks.findUnique({ where: { id } }) : null;
    if (row === null) throw new NotFoundException("This link does not exist.");
    const state = shareState(row, new Date());
    if (state === SHARE_STATE.revoked) throw new GoneException("This link has been withdrawn by whoever shared it.");
    if (state === SHARE_STATE.expired)
      throw new GoneException("This link has expired. Ask whoever sent it for a new one.");
    return row;
  }

  private async checkPassword(row: ShareRow, password: string, visitor: ShareVisitor): Promise<void> {
    if (row.passwordHash === null) return;
    const verdict = await this.limits.consume(LIMITS.sharePassword, row.id);
    if (!verdict.allowed) {
      throw new HttpException(
        RateLimitService.describe(LIMITS.sharePassword, verdict.resetSeconds),
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (!(await compare(password, row.passwordHash))) {
      // The only trace a guesser leaves; a run of these is visible here.
      this.logger.warn(`Wrong password for share link ${row.id.slice(0, 6)}… from ${visitor.ip}`);
      throw new UnauthorizedException("Wrong password.");
    }
  }

  private async spendAccess(visitor: ShareVisitor): Promise<void> {
    const verdict = await this.limits.consume(LIMITS.shareAccess, visitor.ip);
    if (!verdict.allowed) {
      throw new HttpException(
        RateLimitService.describe(LIMITS.shareAccess, verdict.resetSeconds),
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private contents(row: ShareRow): SharePublicView {
    return {
      protected: row.passwordHash !== null,
      expiresAt: row.expiresAt.toISOString(),
      filename: row.filename,
      kind: kindOf(row.kind),
      names: pathsOf(row.paths).map(basename),
    };
  }

  private view(row: ShareRow, hostLabel: string, now: Date): ShareView {
    return {
      id: row.id,
      url: shareUrl(row.id),
      hostId: row.hostId,
      hostLabel,
      filename: row.filename,
      kind: kindOf(row.kind),
      names: pathsOf(row.paths).map(basename),
      protected: row.passwordHash !== null,
      state: shareState(row, now),
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      downloads: row.downloads,
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    };
  }
}

/** The page the recipient opens. On the front, not the API: it has a form on it. */
export function shareUrl(id: string): string {
  return `${process.env.FRONTEND_URL ?? ""}/s/${id}`;
}

function pathsOf(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((path) => typeof path === "string")) {
    // A row this service wrote always holds strings. One that does not was
    // edited by hand, and serving whatever it says would be the wrong answer.
    throw new ForbiddenException("This link is damaged.");
  }
  return value;
}

function kindOf(value: string): ShareKind {
  return value === SHARE_KIND.file ? SHARE_KIND.file : SHARE_KIND.zip;
}
