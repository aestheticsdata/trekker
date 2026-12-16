import { IsString, MaxLength, MinLength } from "class-validator";
import { MAX_SHARE_PASSWORD } from "@shares/share-rules";

/** The password a recipient typed (TRE-170). JSON from the page, form-encoded from the download form. */
export class UnlockShareDto {
  @IsString()
  @MinLength(1, { message: "Enter the password" })
  @MaxLength(MAX_SHARE_PASSWORD)
  password!: string;
}
