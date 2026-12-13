"use client";

import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { ChatList } from "./chat-list";

/**
 * Messenger layout: list and conversation side by side from md up; on a phone you see one at a
 * time (the list at /chats, the conversation at /chats/[id] with a back arrow). The list stays
 * mounted while you switch chats, so it never reloads or loses its scroll.
 */
export function ChatShell({ children }: { children: React.ReactNode }) {
  const inChat = usePathname().startsWith("/chats/");
  return (
    <div className="mx-auto flex h-[calc(100dvh-3.5rem)] w-full max-w-6xl overflow-hidden md:border-x">
      <aside
        className={cn(
          "w-full shrink-0 border-r md:block md:w-80 lg:w-96",
          inChat && "hidden",
        )}
      >
        <ChatList />
      </aside>
      <section className={cn("min-w-0 flex-1", !inChat && "hidden md:block")}>
        {children}
      </section>
    </div>
  );
}
