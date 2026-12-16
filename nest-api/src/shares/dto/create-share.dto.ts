import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";
import { MAX_SHARE_PASSWORD, MAX_SHARE_PATHS, MIN_SHARE_PASSWORD } from "@shares/share-rules";

/** A share link asked for (TRE-170): what, until when, and behind which password if any. */
export class CreateShareDto {
  @IsString()
  @MinLength(1, { message: "hostId is required" })
  hostId!: string;

  @IsArray()
  @ArrayMinSize(1, { message: "Share at least one entry" })
  @ArrayMaxSize(MAX_SHARE_PATHS, { message: `A link holds at most ${MAX_SHARE_PATHS} entries` })
  @IsString({ each: true })
  @Matches(/^\//, { each: true, message: "every path must be absolute" })
  paths!: string[];

  /** ISO 8601. Checked against now in the service: a minute to a year. */
  @IsISO8601({ strict: true }, { message: "expiresAt must be an ISO 8601 date" })
  expiresAt!: string;

  /** Absent for a public link. */
  @IsOptional()
  @IsString()
  @MinLength(MIN_SHARE_PASSWORD, { message: `The password needs at least ${MIN_SHARE_PASSWORD} characters` })
  @MaxLength(MAX_SHARE_PASSWORD, { message: `The password can be at most ${MAX_SHARE_PASSWORD} characters` })
  password?: string;
}
