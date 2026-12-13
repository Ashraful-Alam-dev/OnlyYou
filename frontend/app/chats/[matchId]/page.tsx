import { Suspense } from "react";
import { Conversation } from "@/components/chat/conversation";

export default function ChatPage({ params }: PageProps<"/chats/[matchId]">) {
  return (
    <Suspense fallback={null}>
      <Loader params={params} />
    </Suspense>
  );
}

async function Loader({ params }: { params: PageProps<"/chats/[matchId]">["params"] }) {
  const { matchId } = await params;
  // key: switching chats starts from a clean state (no messages of the previous one).
  return <Conversation key={matchId} matchId={matchId} />;
}
