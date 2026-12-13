// Types and helpers for chat (backend: src/chat). Sending is over the socket; reading is REST.

export type ChatPerson = { id: string; name: string; photo: string | null; photoMode: "clear" | "blurred" };

export type ChatMessage = {
  id: number;
  matchId: string;
  senderId: string;
  clientId: string;
  body: string;
  createdAt: string;
};

export type ChatListItem = {
  matchId: string;
  other: ChatPerson;
  blind: boolean;
  lastMessage: { id: number; body: string; senderId: string; createdAt: string } | null;
  unread: number;
  online: boolean;
  matchedAt: string;
};

export type ChatInfo = {
  matchId: string;
  other: ChatPerson;
  online: boolean;
  blind: boolean;
  theirLastReadId: number;
  icebreakers: string[];
};

export type HistoryPage = { items: ChatMessage[]; nextBefore: number | null; more: boolean };

export const MAX_BODY = 2000;

/** "14:05", "Yesterday", "Mon", "12 Dec" — like every messenger. */
export function shortTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = (day(now) - day(d)) / 86_400_000;
  if (diff === 0) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (diff === 1) return "Yesterday";
  if (diff < 7) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}

/** The separator between days in a conversation. */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, now)) return "Today";
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (same(d, y)) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}
