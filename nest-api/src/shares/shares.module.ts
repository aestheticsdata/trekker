import { Module } from "@nestjs/common";
import { FsModule } from "@fs/fs.module";
import { PublicShareController } from "@shares/public-share.controller";
import { SharesController } from "@shares/shares.controller";
import { SharesService } from "@shares/shares.service";

/** Share links (TRE-170). AuditModule and the rate limiter are global; downloads come from FsModule. */
@Module({
  imports: [FsModule],
  controllers: [SharesController, PublicShareController],
  providers: [SharesService],
})
export class SharesModule {}
