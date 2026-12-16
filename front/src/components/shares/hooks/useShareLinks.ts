"use client";

import { useAuth } from "@auth/context/AuthContext";
import { useToast } from "@components/ui/toast";
import useTranslations from "@i18n/useTranslations";
import { ApiError } from "@lib/api/client";
import { listShares, revokeShare } from "@lib/api/shares";
import { QUERY_KEYS } from "@lib/query/keys";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

/** The account's share links, and withdrawing one (TRE-170). */
export function useShareLinks() {
  const t = useTranslations("shares").list;
  const { csrfToken } = useAuth();
  const { push } = useToast();
  const queryClient = useQueryClient();

  const links = useQuery({ queryKey: [QUERY_KEYS.SHARES], queryFn: listShares });

  const revoke = useMutation({
    mutationFn: (id: string) => revokeShare(id, csrfToken),
    throwOnError: false,
    onSuccess: (link) => {
      void queryClient.invalidateQueries({ queryKey: [QUERY_KEYS.SHARES] });
      push({ tone: "success", message: t.revoked, detail: link.filename });
    },
    onError: (error) => {
      push({ tone: "danger", message: t.revokeFailed, detail: error instanceof ApiError ? error.message : undefined });
    },
  });

  return { links, revoke };
}
