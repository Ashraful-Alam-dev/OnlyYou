// The profile ring (spec §2): one arc per group, weights add up to 100.
// Pure function: the api stores the total on profiles.completion, the web draws the arcs.

export type CompletionInput = {
  name: string | null;
  dob: string | null;
  gender: string | null;
  department: string | null;
  division: string | null;
  district: string | null;
  session: string | null;
  phone: string | null;
  emailVerified: boolean;
  profession: string | null;
  hobbies: string[];
  bio: string | null;
  lifeThoughts: string | null;
  objective: string | null;
  interestedIn: string[];
  partnerPreferences: string | null;
  /** positions 0..4 that hold a ready photo; 0 is the profile photo */
  photoPositions: number[];
};

export type GroupKey = 'photos' | 'about' | 'wants' | 'identity' | 'contact';
export type GroupScore = { key: GroupKey; score: number; max: number; missing: string[] };
export type Completion = { total: number; groups: GroupScore[]; rizz: string };

const filled = (v: string | null | undefined, min = 1) => (v ?? '').trim().length >= min;

type Item = { label: string; points: number; done: boolean };

function group(key: GroupKey, items: Item[]): GroupScore {
  return {
    key,
    max: items.reduce((s, i) => s + i.points, 0),
    score: items.reduce((s, i) => s + (i.done ? i.points : 0), 0),
    missing: items.filter((i) => !i.done).map((i) => i.label),
  };
}

export function profileCompletion(p: CompletionInput): Completion {
  const extras = p.photoPositions.filter((n) => n >= 1 && n <= 4).length;
  const groups = [
    group('photos', [
      { label: 'Profile photo', points: 15, done: p.photoPositions.includes(0) },
      { label: 'At least 2 extra photos', points: 10, done: extras >= 2 },
    ]),
    group('about', [
      { label: 'Profession', points: 4, done: filled(p.profession) },
      { label: 'At least 3 hobbies', points: 6, done: p.hobbies.length >= 3 },
      { label: 'Bio (20+ characters)', points: 6, done: filled(p.bio, 20) },
      { label: 'Random thoughts about life', points: 4, done: filled(p.lifeThoughts, 10) },
    ]),
    group('wants', [
      { label: 'Objective', points: 8, done: filled(p.objective) },
      { label: 'Interested in', points: 7, done: p.interestedIn.length > 0 },
      { label: 'Partner preferences (10+ characters)', points: 10, done: filled(p.partnerPreferences, 10) },
    ]),
    group('identity', [
      { label: 'Name and date of birth', points: 5, done: filled(p.name, 2) && filled(p.dob) },
      { label: 'Gender', points: 5, done: filled(p.gender) },
      { label: 'Department', points: 3, done: filled(p.department) },
      { label: 'Session', points: 2, done: filled(p.session) },
      { label: 'Address (division and district)', points: 5, done: filled(p.division) && filled(p.district) },
    ]),
    group('contact', [
      { label: 'Verified university email', points: 5, done: p.emailVerified },
      { label: 'Phone number', points: 5, done: filled(p.phone) },
    ]),
  ];
  const total = groups.reduce((s, g) => s + g.score, 0);
  return { total, groups, rizz: rizzLabel(total) };
}

/** The funny label under the ring. */
export function rizzLabel(total: number): string {
  if (total >= 100) return 'Rizz level: Campus legend 👑';
  if (total >= 80) return `Rizz level: ${total}% · Main character energy ✨`;
  if (total >= 60) return `Rizz level: ${total}% · Ready to be discovered 💘`;
  if (total >= 30) return `Rizz level: ${total}% · Still loading… ⏳`;
  return `Rizz level: ${total}% · Mysterious, or just lazy? 🫣`;
}
