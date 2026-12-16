"use client";

import useTranslations from "@i18n/useTranslations";
import { useState } from "react";

interface ShareUnlockProps {
  pending: boolean;
  onUnlock: (password: string) => void;
}

/** The password field of a protected link. */
export function ShareUnlock({ pending, onUnlock }: ShareUnlockProps) {
  const t = useTranslations("shares").page;
  const [password, setPassword] = useState("");

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (password !== "") onUnlock(password);
      }}
    >
      <p className="text-ink-muted text-sm">{t.protected}</p>
      <label className="flex flex-col gap-1.5">
        <span className="text-ink-faint text-xs tracking-label">{t.password}</span>
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="off"
          data-testid="share-page-password"
          className="bg-chrome text-ink border-line-strong focus:border-accent border px-2.5 py-1.75 font-mono text-sm"
        />
      </label>
      <button
        type="submit"
        disabled={pending || password === ""}
        data-testid="share-page-unlock"
        className="border-accent text-ink hover:bg-accent/20 rounded-xs border py-1.5 text-sm tracking-caps disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? t.unlocking : t.unlock}
      </button>
    </form>
  );
}
