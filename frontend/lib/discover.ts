// Shapes of the discover / shots / notifications api (backend/src/discover).
import type { Objective, Photo } from "./profile";

export type PhotoMode = "clear" | "blurred";
export type Near = "district" | "division" | "university";

export type Card = {
  id: string;
  name: string;
  age: number;
  gender: string | null;
  university: string | null;
  department: string | null;
  division: string | null;
  district: string | null;
  objectives: Objective[];
  hobbies: string[];
  bio: string | null;
  photoMode: PhotoMode;
  photo: string;
  /** how many photos they have; the card shows the first */
  photoCount: number;
  shot: boolean;
  admirer: boolean;
};

export type DiscoverPage = { items: Card[]; nextCursor: string | null; nearYou: Card[] };
export type ShotResult = { matched: boolean; matchId: string | null; shotsLeft: number };

export type MiniUser = { id: string; name: string; photoMode: PhotoMode; photo: string | null };

export type AppNotification = {
  id: number;
  type: "interest" | "match" | "message" | "ocr_done" | "cupid_drop" | "birthday" | "system";
  read: boolean;
  createdAt: string;
  data: Record<string, unknown>;
  actor: MiniUser | null;
};

export type Relation = "self" | "match" | "admirer" | "stranger";

/** GET /users/:id */
export type ProfileView = {
  relation: Relation;
  shot: boolean;
  /** set for an active match: opens /chats/[matchId] */
  matchId?: string | null;
  profile: {
    id: string;
    name: string;
    age: number;
    gender: string | null;
    university: { name: string; shortName: string } | null;
    department: string | null;
    session: string | null;
    division: string | null;
    district: string | null;
    area?: string;
    profession: string | null;
    bio: string | null;
    hobbies: string[];
    lifeThoughts: string | null;
    objectives: Objective[];
    partnerPreferences: string | null;
    phone?: string;
    email?: string;
    whatsapp?: string;
    instagram?: string;
    telegram?: string;
    snapchat?: string;
    photoMode: PhotoMode;
    photos: Photo[];
  };
};

/** POST /reports reasons (backend reportReason enum) with their labels. */
export const REPORT_REASONS = [
  { key: "fake_profile", label: "Fake profile or catfish" },
  { key: "harassment", label: "Harassment or threats" },
  { key: "inappropriate_photo", label: "Inappropriate photo" },
  { key: "spam", label: "Spam or scam" },
  { key: "underage", label: "Under 18" },
  { key: "other", label: "Something else" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["key"];

export const cap = (s: string | null | undefined) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

/** "Dhaka, Dhaka" → "Dhaka"; "Sylhet division" when only the division is known. */
export function placeLabel(c: { district: string | null; division: string | null }): string | null {
  if (c.district) return c.district;
  return c.division ? `${cap(c.division)} division` : null;
}

/** POST /match/best: a discover card plus why we think so. */
export type BestMatch = Card & { compat: number; reasons: string[]; verdict: string };
export type BestMatchResult = {
  items: BestMatch[];
  /** semantic = vectors + rerank; basic = my profile isn't embedded yet */
  mode: "semantic" | "basic";
  computedAt: string;
  cached: boolean;
};
