import type { Metadata } from "next";
import { Suspense } from "react";
import { ChatShell } from "@/components/chat/chat-shell";
import { redirectAdmins } from "@/lib/session";

export const metadata: Metadata = { title: "Chats" };

export default function ChatsLayout({ children }: LayoutProps<"/chats">) {
  // usePathname() inside the shell needs its own boundary (cacheComponents).
  return (
    <Suspense fallback={<div className="h-[calc(100dvh-3.5rem)]" />}>
      <AdminsOut />
      <ChatShell>{children}</ChatShell>
    </Suspense>
  );
}

/** Admins don't chat: send them to /admin (reads the cookie, so it sits inside the boundary). */
async function AdminsOut() {
  await redirectAdmins();
  return null;
}
