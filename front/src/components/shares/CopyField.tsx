"use client";

import { CopyButton } from "@components/shares/CopyButton";
import useTranslations from "@i18n/useTranslations";

interface CopyFieldProps {
  label: string;
  value: string;
  testId: string;
}

/**
 * A value to hand on, with a button that puts it in the clipboard.
 *
 * Shown rather than only copied, unlike TRE-66's signed links: the issuer asked
 * for this link in a dialog of its own and is about to paste it somewhere, and
 * a password nobody can read back is one they cannot say over the phone.
 */
export function CopyField({ label, value, testId }: CopyFieldProps) {
  const t = useTranslations("shares").modal;

  return (
    <div className="flex flex-col gap-1.25">
      <span className="text-ink-faint font-sans text-3xs/none font-medium tracking-[0.12em] uppercase">{label}</span>
      <div className="flex gap-1.5">
        <input
          readOnly
          value={value}
          aria-label={label}
          data-testid={testId}
          onFocus={(event) => event.currentTarget.select()}
          className="bg-chrome text-ink border-line-strong min-w-0 flex-1 border px-2.25 py-1.75 font-mono text-xs/none"
        />
        <CopyButton
          value={value}
          label={t.copy}
        />
      </div>
    </div>
  );
}
