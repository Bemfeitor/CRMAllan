import type { Metadata } from "next";

import { ChatDaEquipeClient } from "@/components/team-chat/ChatDaEquipeClient";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Chat da equipe" };

export default function ChatDaEquipePage() {
  return <ChatDaEquipeClient />;
}
