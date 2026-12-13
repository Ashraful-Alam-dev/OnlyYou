import type { Metadata } from "next";
import { Suspense } from "react";
import { ChatShell } from "@/components/chat/chat-shell";

export const metadata: Metadata = { title: "Chats" };

export default function ChatsLayout({ children }: LayoutProps<"/chats">) {
  // usePathname() inside the shell needs its own boundary (cacheComponents).
  return (
    <Suspense fallback={<div className="h-[calc(100dvh-3.5rem)]" />}>
      <ChatShell>{children}</ChatShell>
    </Suspense>
  );
}
