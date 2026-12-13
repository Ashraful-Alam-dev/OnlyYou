import { MessageCircleHeart } from "lucide-react";

/** Desktop: the right pane before a chat is picked. Phones show the list instead. */
export default function ChatsPage() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <span className="flex size-16 items-center justify-center rounded-full bg-primary/10">
        <MessageCircleHeart className="size-8 text-primary" />
      </span>
      <p className="text-lg font-semibold">Your messages</p>
      <p className="max-w-xs text-sm text-muted-foreground">Pick a match on the left to start chatting. Only people you matched with can message you.</p>
    </div>
  );
}
