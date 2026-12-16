"use client";

import { CopyField } from "@components/shares/CopyField";
import { PRESS } from "@helpers/press";
import { interpolate } from "@i18n/interpolate";
import useTranslations from "@i18n/useTranslations";
import { formatShareDate } from "@lib/shares/shareExpiry";

import type { ShareLink } from "@lib/api/interfaces/shareTypes";

interface ShareCreatedProps {
  link: ShareLink;
  password: string | null;
  close: () => void;
}

/** The link the form made, ready to copy — and the password beside it, once. */
export function ShareCreated({ link, password, close }: ShareCreatedProps) {
  const t = useTranslations("shares").modal;

  return (
    <>
      <header className="bg-line border-line-strong flex h-topbar flex-none items-center gap-2.25 border-b px-3">
        <span className="text-ink font-mono text-xs font-semibold tracking-label">{t.created}</span>
      </header>
      <div className="flex flex-col gap-3 px-3.5 pt-3.25 pb-3">
        <CopyField
          label={t.link}
          value={link.url}
          testId="share-url"
        />
        {password !== null && (
          <>
            <CopyField
              label={t.password}
              value={password}
              testId="share-password"
            />
            <p className="text-warning font-mono text-2xs/[1.5]">{t.sendSeparately}</p>
          </>
        )}
        <p className="text-ink-muted font-mono text-2xs/[1.5]">
          {interpolate(t.expiresOn, { date: formatShareDate(link.expiresAt) })}
        </p>
      </div>
      <footer className="bg-chrome border-line flex h-11 flex-none items-center gap-2 border-t px-3.5">
        <div className="flex-1" />
        <button
          type="button"
          onClick={close}
          data-testid="share-done"
          className={`${PRESS} px-3.5 py-1.75 font-mono text-xs/none font-medium`}
        >
          {t.close}
        </button>
      </footer>
    </>
  );
}
