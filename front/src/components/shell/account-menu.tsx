"use client";

import { useAuth } from "@auth/context/AuthContext";
import { LOGIN_PATH } from "@auth/paths";
import { SharedLinksModal } from "@components/shares/SharedLinksModal";
import { ContextMenu } from "@components/ui/context-menu";
import { useToast } from "@components/ui/toast";
import useTranslations from "@i18n/useTranslations";
import { ApiError } from "@lib/api/client";
import { logout } from "@lib/api/users";
import { useRef, useState } from "react";

import type { MenuRow } from "@components/shell/actions";
import type { Point } from "@helpers/menu";

/**
 * Who is signed in, and the way out (TRE-90).
 *
 * In the top bar's right corner rather than in the sidebar, which is `hidden`
 * below `panes:` — the one control that ends a session cannot be the one that
 * disappears at 899px — and rather than in the status bar, which is 24px of
 * `text-2xs` already carrying a clipboard `✕` and the size stepper.
 *
 * It reuses `ContextMenu` for the reason that component's own note gives: it
 * takes a `MenuRow` precisely so a menu that is not about a selection can have
 * this panel, this keyboard and this disabled treatment instead of a second
 * menu written beside it. There is no dropdown library in this app and this
 * ticket does not add one.
 *
 * One row today. A change-password form does not exist yet, and the rule this
 * app follows is the sidebar's — hide a panel rather than fake it — so there is
 * no greyed-out promise here. The menu grows a second row the day it lands.
 */

/** The one id this menu dispatches. Local to the file: no registry has it. */
// It is also the row's handle on screen: `ContextMenu` writes each row's id
// as `data-action`, so the door out is `menu-item[data-action="account.signOut"]`.
const SIGN_OUT = "account.signOut";
const SHARED_LINKS = "account.sharedLinks";

/**
 * How long a click is ignored after the panel closes.
 *
 * `ContextMenu` closes on an outside pointer press, and that press is also the
 * one that lands on this chip — so without this, clicking the open chip closes
 * the panel and immediately reopens it, and the menu cannot be dismissed by the
 * control that opened it.
 */
const REOPEN_GRACE_MS = 250;

export function AccountMenu({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const { user, csrfToken } = useAuth();
  const t = useTranslations("shell").account;
  const shareText = useTranslations("shares").list;
  const [sharesOpen, setSharesOpen] = useState(false);
  const { push } = useToast();
  /** Where the menu is, or null when it is closed. */
  const [point, setPoint] = useState<Point | null>(null);
  const [leaving, setLeaving] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const closedAt = useRef(0);

  // The private layout redirects without a session, so this is only ever null
  // in the moment a type demands and never in the product.
  if (!user) return null;

  const open = (next: Point | null) => {
    setPoint(next);
    onOpenChange?.(next !== null);
  };

  const close = () => {
    closedAt.current = performance.now();
    open(null);
    // `ContextMenu` gives focus back to whatever held it when it opened
    // (TRE-109), which here is the chip — in the browsers that focus a button
    // when it is clicked. Still named, because the ones that do not would drop
    // a Tab stop on every open and close, and because the menu's usual trigger
    // is a right-click with nothing to return to at all.
    trigger.current?.focus();
  };

  /**
   * The request first, then the door.
   *
   * The POST needs the CSRF token this context is holding, so it goes before
   * anything drops it — and nothing drops it. `clearAuth` is not called and
   * neither is `queryClient.clear()`: the navigation below is a hard one, and
   * `lib/api/client.ts` already states what that means — it discards the auth
   * context, the query cache and this React tree, and re-runs the server guard.
   * Emptying them by hand first would only repaint the explorer with a null
   * account for one frame before the browser leaves. The same call a sibling
   * app makes, for the same stated reason.
   *
   * A failure keeps us here, with the door still offered. Most of the fleet
   * leaves regardless, because stranding someone on a screen they asked to
   * leave is worse — but this app holds SSH credentials for a fleet, and a
   * failed logout leaves both the session (rolling, twelve hours) and any sudo
   * window open on it. Saying so is the honest answer; the toast's own action
   * is how somebody who wants out anyway still gets out.
   */
  const signOut = async () => {
    setLeaving(true);
    try {
      await logout(csrfToken);
    } catch (error) {
      setLeaving(false);
      push({
        tone: "danger",
        message: t.signOutFailed.message,
        detail: error instanceof ApiError ? error.message : t.signOutFailed.noAnswer,
        action: {
          label: t.signOutFailed.leaveAnyway,
          title: t.signOutFailed.leaveAnywayHint,
          onClick: () => window.location.replace(LOGIN_PATH),
        },
      });
      return;
    }

    window.location.replace(LOGIN_PATH);
  };

  const rows: readonly MenuRow[] = [
    // Not `danger`. Signing out loses nothing and one more sign-in undoes it —
    // and this menu's red is `rm`'s, which should never come to look routine.
    { id: SHARED_LINKS, label: shareText.menu },
    { id: SIGN_OUT, label: t.signOut },
  ];

  return (
    <>
      {/* A rule between the two, as the one further left separates the host
          from the views: ⌘K is a thing this app does, and the chip after it is
          who is doing it. Rendered here rather than in the bar so that it
          cannot be left behind by the guard above. */}
      <span
        aria-hidden
        className="bg-line h-4 w-px flex-none"
      />

      <button
        ref={trigger}
        type="button"
        // `onClick`, not `onPointerDown`: ↵ and Space raise a click and never a
        // pointer event, and the only control that ends a session has to be
        // reachable from the keyboard that reached everything else.
        onClick={(event) => {
          if (performance.now() - closedAt.current < REOPEN_GRACE_MS) return;
          const box = event.currentTarget.getBoundingClientRect();
          // `box.right`, so `placeMenu`'s per-axis flip right-aligns the panel
          // under a chip that is itself against the right edge.
          open({ x: box.right, y: box.bottom + 3 });
        }}
        aria-haspopup="menu"
        aria-expanded={point !== null}
        // Named because its text is the address until it is `signing out…`,
        // and `aria-expanded` flips with the panel.
        data-testid="account-menu-trigger"
        className="border-line-strong text-ink-muted hover:bg-raised flex h-5.5 max-w-40 items-center gap-1.5 rounded-sm border px-2 font-mono text-xs"
      >
        {/* The address, not a name: it is what was typed to get in, and it is
            what tells two accounts apart on a shared machine. Truncated rather
            than shortened to the local part, so the domain survives where there
            is room for it. */}
        <span className="truncate">{leaving ? t.signingOut : user.email}</span>
      </button>

      {point && (
        <ContextMenu
          point={point}
          label={user.email}
          rows={rows}
          onClose={close}
          onChoose={(id) => {
            close();
            if (id === SIGN_OUT) void signOut();
            if (id === SHARED_LINKS) setSharesOpen(true);
          }}
        />
      )}

      {sharesOpen && <SharedLinksModal onClose={() => setSharesOpen(false)} />}
    </>
  );
}
