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
  objective: string | null;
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
  objective: string | null;
  interestedIn: string[];
  partnerPreferences: string | null;
  phone?: string;
  email?: string;
  completion: number;
  /** blurred = blind-date photos the viewer hasn't unlocked yet (D-018; unlock in C4) */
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

/** Blind-date profiles show blurred photos to everyone but the owner (C4 adds the 10-message unlock). */
export function photoMode(p: Pick<ProfileReadModel, 'objective'>, relation: Relation): PhotoMode {
  return p.objective === 'blind_date' && relation !== 'self' ? 'blurred' : 'clear';
}

/**
 * The profile as `relation` may see it: age instead of date of birth; phone, email and area only
 * when their visibility allows; never settings, status or the location preference.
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
    objective: p.objective,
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
  if (p.phone && canSee(p.phoneVisibility, relation)) out.phone = p.phone;
  if (canSee(p.emailVisibility, relation)) out.email = p.email;
  return out;
}
