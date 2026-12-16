import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from "@nestjs/common";
import { Audited } from "@audit/audited.decorator";
import { LIMITS } from "@audit/limits";
import { CreateShareDto } from "@shares/dto/create-share.dto";
import { SharesService } from "@shares/shares.service";
import { CsrfGuard } from "@users/guards/csrf.guard";
import { type AuthenticatedRequest, SessionAuthGuard } from "@users/guards/session-auth.guard";

import type { ShareView } from "@shares/interfaces/shareTypes";
import type { Request } from "express";

/**
 * The issuer's side of share links (TRE-170): make one, list them, withdraw one.
 * Session on every route, CSRF on the two that change something. The public
 * side is `PublicShareController`, whose routes carry no session at all.
 */
@Controller("shares")
@UseGuards(SessionAuthGuard)
export class SharesController {
  constructor(private readonly shares: SharesService) {}

  @Get()
  list(@Req() req: Request): Promise<ShareView[]> {
    return this.shares.list(userIdOf(req));
  }

  /**
   * Destructive in the audit log's sense, as minting a signed link is: nothing
   * is deleted, but this hands a copy of files to whoever holds a URL. The long
   * retention window is the one "who shared what, and when" deserves.
   */
  @Post()
  @UseGuards(CsrfGuard)
  @HttpCode(HttpStatus.CREATED)
  @Audited({
    kind: "share.created",
    destructive: true,
    limit: LIMITS.shareCreate,
    describe: (request) => {
      const body = request.body as { hostId?: string; paths?: string[]; expiresAt?: string; password?: string };
      const paths = body.paths ?? [];
      return {
        summary: `share link for ${paths.length === 1 ? (paths[0]?.split("/").at(-1) ?? "?") : `${paths.length} entries`}`,
        tag: body.password ? "password" : "public",
        hostId: body.hostId,
        paths,
        // Never the password: whether there is one is all the log needs.
        payload: { expiresAt: body.expiresAt, protected: Boolean(body.password) },
      };
    },
  })
  create(@Req() req: Request, @Body() dto: CreateShareDto): Promise<ShareView> {
    return this.shares.create(userIdOf(req), dto);
  }

  @Delete(":id")
  @UseGuards(CsrfGuard)
  @HttpCode(HttpStatus.OK)
  @Audited({
    kind: "share.revoked",
    describe: () => ({ summary: "share link withdrawn", tag: "link" }),
  })
  revoke(@Req() req: Request, @Param("id") id: string): Promise<ShareView> {
    return this.shares.revoke(userIdOf(req), id);
  }
}

function userIdOf(req: Request): string {
  return (req as AuthenticatedRequest).user.id;
}
