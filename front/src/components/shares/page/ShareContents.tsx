"use client";

import { interpolate } from "@i18n/interpolate";
import useTranslations from "@i18n/useTranslations";
import { SHARE_KIND, shareDownloadUrl } from "@lib/api/shares";
import { formatShareDate } from "@lib/shares/shareExpiry";

import type { SharePublic } from "@lib/api/interfaces/shareTypes";

interface ShareContentsProps {
  id: string;
  contents: SharePublic;
  /** The password that unlocked it, posted with the download. Null for a public link. */
  password: string | null;
}

/** How many names are listed before "and N more". */
const LISTED = 8;

const BUTTON =
  "border-accent text-ink hover:bg-accent/20 block rounded-xs border py-1.5 text-center text-sm tracking-caps";

/** What the link holds, and the button that saves it. */
export function ShareContents({ id, contents, password }: ShareContentsProps) {
  const t = useTranslations("shares").page;
  const names = contents.names ?? [];
  const hidden = names.length - LISTED;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-ink text-base font-semibold break-all">{contents.filename}</span>
        <span className="text-ink-faint text-xs">
          {interpolate(t.expires, { date: formatShareDate(contents.expiresAt) })}
          {contents.kind === SHARE_KIND.zip ? ` ${t.zip}` : ""}
        </span>
      </div>

      {contents.kind === SHARE_KIND.zip && names.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-ink-faint text-xs tracking-label">{t.contains}</span>
          <ul className="text-ink-muted font-mono text-xs/[1.6]">
            {names.slice(0, LISTED).map((name) => (
              <li
                key={name}
                className="truncate"
              >
                {name}
              </li>
            ))}
            {hidden > 0 && <li className="text-ink-faint">{interpolate(t.andMore, { count: hidden })}</li>}
          </ul>
        </div>
      )}

      {password === null ? (
        <a
          href={shareDownloadUrl(id)}
          data-testid="share-page-download"
          className={BUTTON}
        >
          {t.download}
        </a>
      ) : (
        // A plain form, not a fetch: the browser streams the response to disk
        // itself, where a fetch would have to hold the whole file first.
        <form
          method="post"
          action={shareDownloadUrl(id)}
        >
          <input
            type="hidden"
            name="password"
            value={password}
          />
          <button
            type="submit"
            data-testid="share-page-download"
            className={`${BUTTON} w-full`}
          >
            {t.download}
          </button>
        </form>
      )}
    </div>
  );
}
