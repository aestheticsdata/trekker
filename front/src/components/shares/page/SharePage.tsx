"use client";

import { AuthCard, AuthNotice } from "@components/auth/auth-card";
import { ShareContents } from "@components/shares/page/ShareContents";
import { ShareUnlock } from "@components/shares/page/ShareUnlock";
import { messageOf, useSharedLink } from "@components/shares/page/useSharedLink";
import useTranslations from "@i18n/useTranslations";

interface SharePageProps {
  id: string;
}

/**
 * A share link, opened (TRE-170).
 *
 * A public link shows what it holds and a download at once. A protected one
 * shows only a password field; the names arrive with the right password, and
 * the download is a form post carrying it, so the browser saves the file
 * itself however large it is.
 */
export function SharePage({ id }: SharePageProps) {
  const t = useTranslations("shares").page;
  const { info, unlock } = useSharedLink(id);
  const contents = unlock.data ?? (info.data && !info.data.protected ? info.data : null);
  const failure = info.isError ? messageOf(info.error, t.unreachable) : null;

  return (
    <AuthCard
      title={t.title}
      subtitle={t.subtitle}
      failure={unlock.isError ? messageOf(unlock.error, t.unreachable) : null}
    >
      {info.isPending && <p className="text-ink-muted text-sm">{t.loading}</p>}
      {failure !== null && <AuthNotice tone="error">{failure}</AuthNotice>}
      {contents !== null && (
        <ShareContents
          id={id}
          contents={contents}
          password={unlock.variables ?? null}
        />
      )}
      {contents === null && info.data?.protected && (
        <ShareUnlock
          pending={unlock.isPending}
          onUnlock={(password) => unlock.mutate(password)}
        />
      )}
    </AuthCard>
  );
}
