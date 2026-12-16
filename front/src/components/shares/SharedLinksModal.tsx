"use client";

import { CopyButton } from "@components/shares/CopyButton";
import { useShareLinks } from "@components/shares/hooks/useShareLinks";
import { Overlay } from "@components/ui/overlay";
import { Tooltip } from "@components/ui/tooltip";
import { interpolate } from "@i18n/interpolate";
import useTranslations from "@i18n/useTranslations";
import { SHARE_STATE } from "@lib/api/shares";
import { formatShareDate } from "@lib/shares/shareExpiry";

import type { ShareLink } from "@lib/api/interfaces/shareTypes";

interface SharedLinksModalProps {
  onClose: () => void;
}

interface ShareRowProps {
  link: ShareLink;
  revoking: boolean;
  onRevoke: (id: string) => void;
}

const STATE_CLASS = {
  [SHARE_STATE.active]: "text-accent",
  [SHARE_STATE.expired]: "text-ink-faint",
  [SHARE_STATE.revoked]: "text-danger-soft",
} as const;

/** Every link this account has made, newest first, each with copy and revoke (TRE-170). */
export function SharedLinksModal({ onClose }: SharedLinksModalProps) {
  const t = useTranslations("shares").list;
  const { links, revoke } = useShareLinks();
  const rows = links.data ?? [];

  return (
    <Overlay
      label={t.dialog}
      onClosed={onClose}
      testId="shared-links-modal"
      panelClassName="bg-app border-line-strong flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-sm border shadow-2xl"
    >
      {(close) => (
        <>
          <header className="bg-line border-line-strong flex h-topbar flex-none items-center gap-2.25 border-b px-3">
            <span className="text-ink font-mono text-xs font-semibold tracking-label">{t.title}</span>
            <div className="flex-1" />
            <button
              type="button"
              onClick={close}
              data-testid="shared-links-close"
              className="text-ink-dim font-mono text-2xs"
            >
              {t.close}
            </button>
          </header>
          <div className="overflow-y-auto">
            {links.isPending && <p className="text-ink-muted px-3.5 py-4 font-mono text-xs">{t.loading}</p>}
            {links.isError && <p className="text-danger-soft px-3.5 py-4 font-mono text-xs">{t.failed}</p>}
            {links.isSuccess && rows.length === 0 && (
              <p className="text-ink-muted px-3.5 py-4 font-mono text-xs">{t.empty}</p>
            )}
            <ul>
              {rows.map((link) => (
                <ShareRow
                  key={link.id}
                  link={link}
                  revoking={revoke.isPending && revoke.variables === link.id}
                  onRevoke={(id) => revoke.mutate(id)}
                />
              ))}
            </ul>
          </div>
        </>
      )}
    </Overlay>
  );
}

function ShareRow({ link, revoking, onRevoke }: ShareRowProps) {
  const t = useTranslations("shares").list;
  const active = link.state === SHARE_STATE.active;
  const when = interpolate(link.state === SHARE_STATE.expired ? t.expired : t.expires, {
    date: formatShareDate(link.expiresAt),
  });

  return (
    <li
      data-testid="shared-link-row"
      className="border-line flex items-center gap-3 border-b px-3.5 py-2.25"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Tooltip content={link.names.join(", ")}>
          <span className="text-ink truncate font-mono text-xs/none">{link.filename}</span>
        </Tooltip>
        <span className="text-ink-dim flex flex-wrap gap-x-2.5 font-mono text-2xs/none">
          <span className={STATE_CLASS[link.state]}>{t.states[link.state]}</span>
          <span>{link.protected ? t.protected : t.public}</span>
          <span>{link.hostLabel}</span>
          <span>{when}</span>
          <span>{interpolate(t.downloads, { count: link.downloads })}</span>
        </span>
      </div>
      {active && (
        <>
          <CopyButton
            value={link.url}
            label={t.copy}
          />
          <button
            type="button"
            disabled={revoking}
            onClick={() => onRevoke(link.id)}
            data-testid="shared-link-revoke"
            className="border-danger text-danger-soft hover:bg-danger-wash border px-2.5 py-1.5 font-mono text-2xs/none disabled:cursor-not-allowed disabled:opacity-60"
          >
            {revoking ? t.revoking : t.revoke}
          </button>
        </>
      )}
    </li>
  );
}
