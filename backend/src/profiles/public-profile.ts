// The privacy filter (system_design.md §8): every endpoint that shows one user to another goes
// through toPublicProfile(). Pure: it never reads the database, so it is easy to test.
import { ageOn } from '../common/dhaka-time';
import type { Visibility } from '../db/schema';

/**
 * How the viewer is related to the profile owner. `admirer`: the owner shot their shot at the
 * viewer (D-025). It opens the profile, but `matches`-only fields stay hidden until it's mutual.
 */
export type Relation = 'self' | 'match' | 'admirer' | 'stranger';

/**
 * Everything about one user that any viewer might be allowed to see, before the privacy filter.
 * This is what the `profile:{id}` cache holds; it must never be sent to a client as it is.
 */
export type ProfileReadModel = {
  userId: string;
  name: string;
  dob: string;
  gender: string | null;
  email: string;
  emailVisibility: Visibility;
  phone: string | null;
  phoneVisibility: Visibility;
  socials: Socials;
  socialVisibility: Visibility;
  university: { slug: string; name: string; shortName: string } | null;
  department: string | null;
  session: string | null;
  division: string | null;
  district: string | null;
  area: string | null;
  areaVisibility: Visibility;
  profession: string | null;
  bio: string | null;
  hobbies: string[];
  lifeThoughts: string | null;
  objectives: string[];
  interestedIn: string[];
  ageMin: number;
  ageMax: number;
  partnerPreferences: string | null;
  completion: number;
  paused: boolean;
  hidden: boolean;
  /** false when deleted, suspended or unverified: nobody else may see this profile */
  visible: boolean;
  photos: { id: string; publicId: string; position: number }[];
};

export type PhotoUrls = { thumb: string; full: string };

export const SOCIALS = ['whatsapp', 'instagram', 'telegram', 'snapchat'] as const;
export type Social = (typeof SOCIALS)[number];
export type Socials = Record<Social, string | null>;

export type PublicProfile = {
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
  objectives: string[];
  interestedIn: string[];
  partnerPreferences: string | null;
  phone?: string;
  email?: string;
  whatsapp?: string;
  instagram?: string;
  telegram?: string;
  snapchat?: string;
  completion: number;
  /** blurred = a blind-date profile: blurred for everyone but the owner (D-018, D-029) */
  photoMode: PhotoMode;
  photos: ({ id: string; position: number } & PhotoUrls)[];
};

export type PhotoMode = 'clear' | 'blurred';

/** May `relation` see a field with this visibility? */
export function canSee(visibility: Visibility, relation: Relation): boolean {
  if (visibility === 'everyone') return true;
  if (visibility === 'matches') return relation === 'self' || relation === 'match';
  return relation === 'self';
}

/**
 * Contact details (phone, email, socials) are how matched people get in touch (D-029):
 * a mutual match always sees them, whatever the setting. The setting only decides whether
 * strangers and admirers see them too (`everyone`).
 */
export function canSeeContact(visibility: Visibility, relation: Relation): boolean {
  return relation === 'self' || relation === 'match' || visibility === 'everyone';
}

/** Blind-date profiles stay blurred to everyone but the owner, matches included (D-029). */
export function photoMode(p: Pick<ProfileReadModel, 'objectives'>, relation: Relation): PhotoMode {
  return p.objectives.includes('blind_date') && relation !== 'self' ? 'blurred' : 'clear';
}

/**
 * The profile as `relation` may see it: age instead of date of birth; area only when its visibility
 * allows; contacts always for a match, otherwise only when set to everyone; never settings, status or the location preference.
 * `urls` holds the already-signed URLs for each photo, in the mode photoMode() chose.
 */
export function toPublicProfile(
  p: ProfileReadModel,
  relation: Relation,
  urls: Map<string, PhotoUrls>,
  today: string,
): PublicProfile {
  const out: PublicProfile = {
    id: p.userId,
    name: p.name,
    age: ageOn(p.dob, today),
    gender: p.gender,
    university: p.university ? { name: p.university.name, shortName: p.university.shortName } : null,
    department: p.department,
    session: p.session,
    division: p.division,
    district: p.district,
    profession: p.profession,
    bio: p.bio,
    hobbies: p.hobbies,
    lifeThoughts: p.lifeThoughts,
    objectives: p.objectives,
    interestedIn: p.interestedIn,
    partnerPreferences: p.partnerPreferences,
    completion: p.completion,
    photoMode: photoMode(p, relation),
    photos: p.photos
      .filter((ph) => urls.has(ph.publicId))
      .sort((a, b) => a.position - b.position)
      .map((ph) => ({ id: ph.id, position: ph.position, ...urls.get(ph.publicId)! })),
  };
  // Optional fields are added only when allowed, so a hidden value is absent, not null.
  if (p.area && canSee(p.areaVisibility, relation)) out.area = p.area;
  if (p.phone && canSeeContact(p.phoneVisibility, relation)) out.phone = p.phone;
  if (canSeeContact(p.emailVisibility, relation)) out.email = p.email;
  if (canSeeContact(p.socialVisibility, relation)) {
    for (const k of SOCIALS) if (p.socials[k]) out[k] = p.socials[k]!;
  }
  return out;
}
