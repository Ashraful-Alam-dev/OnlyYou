import { canSee, photoMode, ProfileReadModel, Relation, toPublicProfile } from './public-profile';

const base: ProfileReadModel = {
  userId: 'u1',
  name: 'Nabila Rahman',
  dob: '2003-04-21',
  gender: 'woman',
  email: 'nabila@du.ac.bd',
  emailVisibility: 'only_me',
  phone: '01712345678',
  phoneVisibility: 'only_me',
  university: { slug: 'du', name: 'University of Dhaka', shortName: 'DU' },
  department: 'CSE',
  session: '2021-22',
  division: 'dhaka',
  district: 'Dhaka',
  area: 'Mirpur 10',
  areaVisibility: 'only_me',
  profession: 'Student',
  bio: 'Canteen regular.',
  hobbies: ['chess'],
  lifeThoughts: null,
  objective: 'long_term',
  interestedIn: ['man'],
  ageMin: 20,
  ageMax: 28,
  partnerPreferences: null,
  completion: 70,
  paused: false,
  hidden: false,
  visible: true,
  photos: [
    { id: 'p2', publicId: 'onlyyou/photos/b', position: 1 },
    { id: 'p1', publicId: 'onlyyou/photos/a', position: 0 },
  ],
};
const urls = new Map([
  ['onlyyou/photos/a', { thumb: 'ta', full: 'fa' }],
  ['onlyyou/photos/b', { thumb: 'tb', full: 'fb' }],
]);
const view = (p: Partial<ProfileReadModel>, r: Relation) => toPublicProfile({ ...base, ...p }, r, urls, '2026-12-11');

describe('canSee', () => {
  it.each([
    ['only_me', 'self', true],
    ['only_me', 'match', false],
    ['only_me', 'stranger', false],
    ['matches', 'self', true],
    ['matches', 'match', true],
    ['matches', 'stranger', false],
    ['matches', 'admirer', false],
    ['only_me', 'admirer', false],
    ['everyone', 'admirer', true],
    ['everyone', 'stranger', true],
  ] as const)('%s seen by %s → %s', (v, r, expected) => {
    expect(canSee(v, r)).toBe(expected);
  });
});

describe('toPublicProfile', () => {
  it('sends the age, never the date of birth, settings or location preference', () => {
    const out = view({}, 'stranger') as unknown as Record<string, unknown>;
    expect(out.age).toBe(23);
    for (const key of ['dob', 'ageMin', 'ageMax', 'paused', 'hidden', 'phoneVisibility', 'visible']) {
      expect(out).not.toHaveProperty(key);
    }
    expect(JSON.stringify(out)).not.toContain('2003-04-21');
  });

  it('phone only_me: absent for strangers and matches', () => {
    expect(view({}, 'stranger')).not.toHaveProperty('phone');
    expect(view({}, 'match')).not.toHaveProperty('phone');
    expect(view({}, 'self').phone).toBe('01712345678');
  });

  it('phone matches: only matches see it', () => {
    expect(view({ phoneVisibility: 'matches' }, 'stranger')).not.toHaveProperty('phone');
    expect(view({ phoneVisibility: 'matches' }, 'match').phone).toBe('01712345678');
  });

  it('email and area follow their own visibility', () => {
    expect(view({ emailVisibility: 'everyone' }, 'stranger').email).toBe('nabila@du.ac.bd');
    expect(view({}, 'stranger')).not.toHaveProperty('email');
    expect(view({}, 'match')).not.toHaveProperty('area');
    expect(view({ areaVisibility: 'matches' }, 'match').area).toBe('Mirpur 10');
  });

  it('photos come sorted by position with their URLs', () => {
    expect(view({}, 'stranger').photos.map((p) => p.thumb)).toEqual(['ta', 'tb']);
  });

  it('blind-date photos are blurred for everyone but the owner', () => {
    expect(photoMode({ objective: 'blind_date' }, 'stranger')).toBe('blurred');
    expect(photoMode({ objective: 'blind_date' }, 'match')).toBe('blurred');
    expect(photoMode({ objective: 'blind_date' }, 'self')).toBe('clear');
    expect(photoMode({ objective: 'casual' }, 'stranger')).toBe('clear');
  });
});
