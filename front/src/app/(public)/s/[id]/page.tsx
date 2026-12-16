import { SharePage } from "@components/shares/page/SharePage";

import type { Metadata } from "next";

/** The recipient's side of a share link (TRE-170). No session, no explorer: a card with a download. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

interface SharedRouteProps {
  params: Promise<{ id: string }>;
}

export default async function SharedRoute({ params }: SharedRouteProps) {
  const { id } = await params;
  return <SharePage id={id} />;
}
