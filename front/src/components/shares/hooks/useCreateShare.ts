"use client";

import { useAuth } from "@auth/context/AuthContext";
import { createShare } from "@lib/api/shares";
import { QUERY_KEYS } from "@lib/query/keys";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { NewShare } from "@lib/api/interfaces/shareTypes";

/** Creating a share link, and marking the list stale so it shows the new one. */
export function useCreateShare() {
  const { csrfToken } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (share: NewShare) => createShare(share, csrfToken),
    throwOnError: false,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [QUERY_KEYS.SHARES] }),
  });
}
