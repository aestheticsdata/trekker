import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req, Res } from "@nestjs/common";
import { NotAudited } from "@audit/audited.decorator";
import { contentDisposition, DOWNLOAD_CONTENT_TYPE, DOWNLOAD_CSP } from "@fs/download-headers";
import { sendDownload } from "@fs/download-response";
import { UnlockShareDto } from "@shares/dto/unlock-share.dto";
import { SHARE_KIND } from "@shares/share-rules";
import { SharesService } from "@shares/shares.service";

import type { OpenedShare, ShareVisitor } from "@shares/interfaces/shareDownloadTypes";
import type { SharePublicView } from "@shares/interfaces/shareTypes";
import type { Request, Response } from "express";

/**
 * The recipient's side of share links (TRE-170). No guards, which is the
 * feature: whoever opens the page has no account. Everything that makes these
 * routes safe is in the service — an id with 128 random bits, a bcrypt check,
 * a per-IP limit on every route and a per-link limit on password attempts, and
 * the issuer's access re-checked on every download.
 *
 * A separate controller from `SharesController` for the reason `LinkController`
 * is separate from `FsController`: that class puts a session guard on every
 * route, and these must have none.
 */
@Controller("s")
export class PublicShareController {
  constructor(private readonly shares: SharesService) {}

  @Get(":id")
  view(@Req() req: Request, @Param("id") id: string): Promise<SharePublicView> {
    return this.shares.publicView(id, visitorOf(req));
  }

  @Post(":id/unlock")
  @HttpCode(HttpStatus.OK)
  @NotAudited(
    "A password check by somebody with no account: there is no user for the row's foreign key. Each " +
      "attempt is rate limited per IP and per link, wrong ones are logged with the IP, and the download it " +
      "leads to writes its own share.used row against the issuer.",
  )
  unlock(@Req() req: Request, @Param("id") id: string, @Body() dto: UnlockShareDto): Promise<SharePublicView> {
    return this.shares.unlock(id, dto.password, visitorOf(req));
  }

  /** A public link, fetched by an anchor. A protected one refuses here and is fetched by the form below. */
  @Get(":id/download")
  async downloadPublic(@Req() req: Request, @Res() res: Response, @Param("id") id: string): Promise<void> {
    return send(res, await this.shares.open(id, null, visitorOf(req)));
  }

  /**
   * A protected link, fetched by a plain form post carrying the password, so
   * the browser saves the response itself — a fetch would have to hold the
   * whole file in memory before it could offer it.
   */
  @Post(":id/download")
  @HttpCode(HttpStatus.OK)
  @NotAudited(
    "Opens its own share.used audit row, attributed to the account that issued the link, before the " +
      "first byte — the interceptor's row needs a session user, and the visitor has none.",
  )
  async downloadProtected(
    @Req() req: Request,
    @Res() res: Response,
    @Param("id") id: string,
    @Body() dto: UnlockShareDto,
  ): Promise<void> {
    return send(res, await this.shares.open(id, dto.password, visitorOf(req)));
  }
}

function send(res: Response, opened: OpenedShare): Promise<void> {
  const headers: Record<string, string> = {
    "Content-Type": DOWNLOAD_CONTENT_TYPE,
    "Content-Disposition": contentDisposition(opened.filename),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": DOWNLOAD_CSP,
    "Accept-Ranges": "none",
    // Shareable URL: a proxy that cached it would serve the files after the
    // link was withdrawn.
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex, nofollow",
  };
  if (opened.kind === SHARE_KIND.file && opened.size !== null) headers["Content-Length"] = String(opened.size);
  return sendDownload(
    res,
    { stream: opened.stream, settle: opened.settle },
    { status: HttpStatus.OK, headers, expectBytes: opened.size },
  );
}

/** `trust proxy` is set, so `req.ip` is already resolved from the forwarding header. */
function visitorOf(req: Request): ShareVisitor {
  return { ip: req.ip ?? req.socket.remoteAddress ?? "unknown", userAgent: req.headers["user-agent"] };
}
