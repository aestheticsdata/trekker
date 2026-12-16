"use client";

import { ApiError } from "@lib/api/client";
import { readShare, unlockShare } from "@lib/api/shares";
import { QUERY_KEYS } from "@lib/query/keys";
import { useMutation, useQuery } from "@tanstack/react-query";

/** What the recipient's page knows about a link, and the password check that reveals the rest. */
export function useSharedLink(id: string) {
  const info = useQuery({
    queryKey: [QUERY_KEYS.SHARE_PUBLIC, id],
    queryFn: () => readShare(id),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const unlock = useMutation({ mutationFn: (password: string) => unlockShare(id, password), throwOnError: false });
  return { info, unlock };
}

export function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}
