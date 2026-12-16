"use client";

import useTranslations from "@i18n/useTranslations";
import { useState } from "react";

interface CopyButtonProps {
  value: string;
  label: string;
}

/** A button that puts one value in the clipboard and says so. */
export function CopyButton({ value, label }: CopyButtonProps) {
  const t = useTranslations("shares").modal;
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="border-line-strong text-ink-soft hover:bg-raised border px-2.5 py-1.5 font-mono text-2xs/none"
    >
      {copied ? t.copied : label}
    </button>
  );
}
