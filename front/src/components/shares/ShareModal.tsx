"use client";

import { ShareCreated } from "@components/shares/ShareCreated";
import { ShareForm } from "@components/shares/ShareForm";
import { Overlay } from "@components/ui/overlay";
import { interpolate } from "@i18n/interpolate";
import useTranslations from "@i18n/useTranslations";
import { useState } from "react";

import type { ShareLink, ShareTarget } from "@lib/api/interfaces/shareTypes";

interface ShareModalProps {
  target: ShareTarget;
  onClose: () => void;
}

interface Created {
  link: ShareLink;
  /** The password as typed, kept only until the dialog closes so it can be copied once. */
  password: string | null;
}

/**
 * Making a share link (TRE-170): public or behind a password, until a chosen
 * date. Two faces in one dialog — the form, then the link it made — so the
 * link never has to travel through a toast.
 */
export function ShareModal({ target, onClose }: ShareModalProps) {
  const t = useTranslations("shares").modal;
  const [created, setCreated] = useState<Created | null>(null);
  const what =
    target.names.length === 1
      ? interpolate(t.one, { name: target.names[0] ?? "" })
      : interpolate(t.several, { count: target.names.length });

  return (
    <Overlay
      label={interpolate(t.dialog, { what })}
      onClosed={onClose}
      testId="share-modal"
      panelClassName="bg-app border-line-strong flex w-full max-w-md flex-col overflow-hidden rounded-sm border shadow-2xl"
    >
      {(close) =>
        created === null ? (
          <ShareForm
            target={target}
            what={what}
            close={close}
            onCreated={(link, password) => setCreated({ link, password })}
          />
        ) : (
          <ShareCreated
            link={created.link}
            password={created.password}
            close={close}
          />
        )
      }
    </Overlay>
  );
}
