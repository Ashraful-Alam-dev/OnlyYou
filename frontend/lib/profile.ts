// Shapes of the profile api (backend/src/profiles). Shared by server pages and client forms.

export type Visibility = "only_me" | "matches" | "everyone";
export type Gender = "man" | "woman" | "nonbinary" | "prefer_not";
export type Objective = "long_term" | "casual" | "blind_date";
export type LocationScope = "anywhere" | "same_division" | "same_district" | "same_university";
export type LocationPriority = "must" | "high";
export type HideCampus = "off" | "my_department" | "my_university";
export type GroupKey = "photos" | "about" | "wants" | "identity" | "contact";

export type Photo = { id: string; position: number; thumb: string; full: string };
export type Completion = {
  total: number;
  rizz: string;
  groups: { key: GroupKey; score: number; max: number; missing: string[] }[];
};

export type MyProfile = {
  id: string;
  email: string;
  name: string;
  dob: string;
  age: number;
  gender: Gender | null;
  phone: string | null;
  /** E.164, e.g. +8801712345678 */
  whatsapp: string | null;
  /** Usernames without the @ */
  instagram: string | null;
  telegram: string | null;
  snapchat: string | null;
  university: { slug: string; name: string; shortName: string } | null;
  department: string | null;
  session: string | null;
  division: string | null;
  district: string | null;
  area: string | null;
  profession: string | null;
  bio: string | null;
  hobbies: string[];
  lifeThoughts: string | null;
  /** Zero to three; optional (D-030). */
  objectives: Objective[];
  interestedIn: Gender[];
  ageMin: number;
  ageMax: number;
  partnerPreferences: string | null;
  locationScope: LocationScope;
  locationPriority: LocationPriority;
  settings: {
    phoneVisibility: Visibility;
    emailVisibility: Visibility;
    /** WhatsApp, Instagram, Telegram and Snapchat together. Matches always see them. */
    socialVisibility: Visibility;
    areaVisibility: Visibility;
    paused: boolean;
    hideCampus: HideCampus;
  };
  photos: Photo[];
  completion: Completion;
};

export type ProfileOptions = {
  divisions: { key: string; label: string; districts: string[] }[];
};

/** Ring arcs and edit-page sections share these keys, so tapping an arc jumps to its section. */
export const GROUP_LABELS: Record<GroupKey, string> = {
  photos: "Photos",
  about: "About me",
  wants: "What I want",
  identity: "Identity & address",
  contact: "Contact",
};

export const GENDER_LABELS: Record<Gender, string> = {
  man: "Man",
  woman: "Woman",
  nonbinary: "Nonbinary",
  prefer_not: "Prefer not to say",
};

export const OBJECTIVES: { key: Objective; label: string; hint: string; emoji: string }[] = [
  { key: "long_term", label: "Long term", hint: "Someone to graduate with", emoji: "💍" },
  { key: "casual", label: "Casual", hint: "See where it goes", emoji: "☕" },
  { key: "blind_date", label: "Blind date", hint: "Photos stay blurred at first", emoji: "🙈" },
];

export const SCOPE_LABELS: Record<LocationScope, string> = {
  anywhere: "Anywhere in Bangladesh",
  same_division: "My division",
  same_district: "My district",
  same_university: "My university",
};

export const VISIBILITY_LABELS: Record<Visibility, { label: string; hint: string }> = {
  only_me: { label: "Only me", hint: "Nobody else sees it" },
  matches: { label: "My matches", hint: "Only people you matched with" },
  everyone: { label: "Everyone", hint: "Any verified student" },
};

export const HIDE_CAMPUS_LABELS: Record<HideCampus, { label: string; hint: string }> = {
  off: { label: "Off", hint: "Everyone can find me" },
  my_department: { label: "My department", hint: "Hide from my department" },
  my_university: { label: "My whole university", hint: "Only other universities" },
};

/** The ring wants labels; the api sends keys. */
export const ringGroups = (c: Completion) => c.groups.map((g) => ({ ...g, label: GROUP_LABELS[g.key] }));

/** GET /me/imports/:id: the worker's reading of a CV. Nothing is applied until the user picks. */
export type PdfImport = {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  method: "text" | "ocr" | null;
  error: string | null;
  pagesRead: number;
  fields: Partial<{
    name: string;
    email: string;
    phone: string;
    dob: string;
    department: string;
    profession: string;
    hobbies: string[];
    bio: string;
  }>;
  photo: { thumb: string; full: string } | null;
};
