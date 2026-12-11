import { CompletionInput, profileCompletion, rizzLabel } from './completion';

const empty: CompletionInput = {
  name: 'Rafi',
  dob: '2003-05-01',
  gender: null,
  department: null,
  session: null,
  phone: null,
  emailVerified: false,
  profession: null,
  hobbies: [],
  bio: null,
  lifeThoughts: null,
  objective: null,
  interestedIn: [],
  partnerPreferences: null,
  photoPositions: [],
};

const full: CompletionInput = {
  ...empty,
  gender: 'man',
  department: 'CSE',
  session: '2021-22',
  phone: '01712345678',
  emailVerified: true,
  profession: 'Student',
  hobbies: ['football', 'tong cha', 'coding'],
  bio: 'Golchattar regular, terrible at singing.',
  lifeThoughts: 'Life is a group project.',
  objective: 'long_term',
  interestedIn: ['woman'],
  partnerPreferences: 'Kind, funny, likes long walks to Shahid Minar.',
  photoPositions: [0, 1, 2],
};

describe('profileCompletion', () => {
  it('weights add up to 100', () => {
    const { groups } = profileCompletion(empty);
    expect(groups.reduce((s, g) => s + g.max, 0)).toBe(100);
  });

  it('a fresh sign-up only has name + dob', () => {
    const c = profileCompletion(empty);
    expect(c.total).toBe(5);
    expect(c.groups.find((g) => g.key === 'photos')?.missing).toEqual([
      'Profile photo',
      'At least 2 extra photos',
    ]);
  });

  it('a full profile is 100', () => {
    expect(profileCompletion(full).total).toBe(100);
  });

  it('extra photos without a profile photo do not count as the profile photo', () => {
    const c = profileCompletion({ ...full, photoPositions: [1, 2, 3, 4] });
    expect(c.total).toBe(85);
  });

  it('short texts do not count', () => {
    const c = profileCompletion({ ...full, bio: 'hi', partnerPreferences: 'nice' });
    expect(c.total).toBe(82);
  });

  it('rizz labels by band', () => {
    expect(rizzLabel(100)).toContain('legend');
    expect(rizzLabel(60)).toContain('Ready');
    expect(rizzLabel(10)).toContain('Mysterious');
  });
});
