"use client";

import { useCreateShare } from "@components/shares/hooks/useCreateShare";
import { Tooltip } from "@components/ui/tooltip";
import { joinPath } from "@helpers/listing";
import { PRESS, SELECTED } from "@helpers/press";
import { interpolate } from "@i18n/interpolate";
import useTranslations from "@i18n/useTranslations";
import { ApiError } from "@lib/api/client";
import { MIN_SHARE_PASSWORD } from "@lib/api/shares";
import { EXPIRY_PRESET, expiryDate, generatePassword, MAX_SHARE_MS, toLocalInput } from "@lib/shares/shareExpiry";
import { useState } from "react";

import type { ShareLink, ShareTarget } from "@lib/api/interfaces/shareTypes";
import type { ExpiryPreset } from "@lib/shares/shareExpiry";

interface ShareFormProps {
  target: ShareTarget;
  /** "report.pdf" or "4 entries", already worded. */
  what: string;
  close: () => void;
  onCreated: (link: ShareLink, password: string | null) => void;
}

const ACCESS = { public: "public", private: "private" } as const;
type Access = (typeof ACCESS)[keyof typeof ACCESS];

const PRESETS: readonly ExpiryPreset[] = [
  EXPIRY_PRESET.hour,
  EXPIRY_PRESET.day,
  EXPIRY_PRESET.week,
  EXPIRY_PRESET.month,
  EXPIRY_PRESET.custom,
];

const LABEL = "text-ink-faint font-sans text-3xs/none font-medium tracking-[0.12em] uppercase";
const SEGMENT = "border-line-strong flex items-center border-l px-2.25 py-1.25 font-mono text-2xs first:border-l-0";

/** Who may open the link, and until when. */
export function ShareForm({ target, what, close, onCreated }: ShareFormProps) {
  const t = useTranslations("shares").modal;
  const create = useCreateShare();
  const [access, setAccess] = useState<Access>(ACCESS.public);
  const [password, setPassword] = useState("");
  const [preset, setPreset] = useState<ExpiryPreset>(EXPIRY_PRESET.week);
  const [custom, setCustom] = useState("");

  const now = new Date();
  const expires = expiryDate(preset, custom, now);
  const passwordShort = access === ACCESS.private && password.length < MIN_SHARE_PASSWORD;
  const ready = expires !== null && !passwordShort && !create.isPending;
  const failure = create.error ? (create.error instanceof ApiError ? create.error.message : t.failure) : null;

  const submit = () => {
    if (expires === null) return;
    const secret = access === ACCESS.private ? password : null;
    create.mutate(
      {
        hostId: target.hostId,
        paths: target.names.map((name) => joinPath(target.directory, name)),
        expiresAt: expires.toISOString(),
        ...(secret === null ? {} : { password: secret }),
      },
      { onSuccess: (link) => onCreated(link, secret) },
    );
  };

  return (
    <>
      <header className="bg-line border-line-strong flex h-topbar flex-none items-center gap-2.25 border-b px-3">
        <span className="text-ink font-mono text-xs font-semibold tracking-label">{t.title}</span>
        <Tooltip content={what}>
          <span className="text-ink-dim min-w-0 truncate font-mono text-2xs">{what}</span>
        </Tooltip>
      </header>

      <div className="flex flex-col gap-3.5 px-3.5 pt-3.25 pb-3">
        <p className="text-ink-muted font-mono text-2xs/[1.5]">{target.singleFile ? t.fileNote : t.zipNote}</p>

        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>{t.access}</span>
          <fieldset
            aria-label={t.access}
            className="border-line-strong flex w-fit overflow-hidden rounded-sm border"
          >
            {[ACCESS.public, ACCESS.private].map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={access === option}
                data-testid={`share-access-${option}`}
                onClick={() => setAccess(option)}
                className={`${SEGMENT} ${access === option ? `${SELECTED} font-medium` : "text-ink-muted"}`}
              >
                {option === ACCESS.public ? t.public : t.private}
              </button>
            ))}
          </fieldset>
          <span className="text-ink-dim font-mono text-2xs/none">
            {access === ACCESS.public ? t.publicHint : t.privateHint}
          </span>
        </div>

        {access === ACCESS.private && (
          <div className="flex flex-col gap-1.25">
            <div className="flex items-baseline justify-between gap-2">
              <span className={LABEL}>{t.password}</span>
              <span
                role="alert"
                className="text-danger-soft font-mono text-2xs/none"
              >
                {password !== "" && passwordShort ? interpolate(t.passwordTooShort, { min: MIN_SHARE_PASSWORD }) : " "}
              </span>
            </div>
            <div className="flex gap-1.5">
              <input
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-label={t.password}
                autoComplete="new-password"
                spellCheck={false}
                data-testid="share-password-input"
                className="bg-chrome text-ink border-accent min-w-0 flex-1 border px-2.25 py-1.75 font-mono text-xs/none"
              />
              <button
                type="button"
                onClick={() => setPassword(generatePassword((size) => crypto.getRandomValues(new Uint8Array(size))))}
                data-testid="share-generate"
                className="border-line-strong text-ink-soft hover:bg-raised border px-3 font-mono text-xs/none"
              >
                {t.generate}
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>{t.expiry}</span>
          <fieldset
            aria-label={t.expiry}
            className="border-line-strong flex w-fit overflow-hidden rounded-sm border"
          >
            {PRESETS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={preset === option}
                data-testid={`share-expiry-${option}`}
                onClick={() => setPreset(option)}
                className={`${SEGMENT} ${preset === option ? `${SELECTED} font-medium` : "text-ink-muted"}`}
              >
                {option === EXPIRY_PRESET.custom ? t.custom : t.presets[option]}
              </button>
            ))}
          </fieldset>
          {preset === EXPIRY_PRESET.custom && (
            <input
              type="datetime-local"
              value={custom}
              min={toLocalInput(new Date(now.getTime() + 60_000))}
              max={toLocalInput(new Date(now.getTime() + MAX_SHARE_MS))}
              onChange={(event) => setCustom(event.target.value)}
              aria-label={t.customLabel}
              data-testid="share-expiry-date"
              className="bg-chrome text-ink border-line-strong w-fit border px-2.25 py-1.5 font-mono text-xs/none"
            />
          )}
        </div>
      </div>

      {failure && (
        <div className="bg-danger-wash border-danger text-danger-soft mx-3.5 mb-2.5 border px-2.5 py-1.75 font-mono text-cmd/[1.5]">
          {failure}
        </div>
      )}

      <footer className="bg-chrome border-line flex h-11 flex-none items-center gap-2 border-t px-3.5">
        <div className="flex-1" />
        <button
          type="button"
          onClick={close}
          data-testid="share-cancel"
          className="border-line-strong text-ink-soft border px-3.5 py-1.75 font-mono text-xs/none"
        >
          {t.cancel}
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={!ready}
          data-testid="share-submit"
          className={`${PRESS} disabled:bg-line disabled:text-ink-faint px-3.5 py-1.75 font-mono text-xs/none font-medium disabled:cursor-not-allowed`}
        >
          {create.isPending ? t.creating : t.create}
        </button>
      </footer>
    </>
  );
}
