import { profileToText, sourceHash, type TextSource } from './profile-text';

const full: TextSource = {
  department: 'CSE',
  university: 'University of Dhaka',
  profession: 'software engineer',
  hobbies: ['football', 'coding'],
  bio: 'I play every Friday',
  lifeThoughts: 'Be kind',
  objectives: ['long_term'],
  partnerPreferences: 'Loves football and long walks',
};

describe('profileToText', () => {
  it('builds both texts from a full profile', () => {
    const t = profileToText(full);
    expect(t.self).toBe(
      'I study CSE at University of Dhaka. I work as / want to be software engineer. Hobbies: football, coding. ' +
        'I play every Friday. Thoughts on life: Be kind. Looking for a long-term relationship.',
    );
    expect(t.seek).toBe(
      'I want a partner who loves football and long walks. Looking for a long-term relationship. ' +
        "Hobbies I'd love to share: football, coding.",
    );
  });

  it('drops the sentences of empty fields (never "null")', () => {
    const t = profileToText({
      department: null,
      university: 'BUET',
      profession: null,
      hobbies: [' ', ''],
      bio: '   ',
      lifeThoughts: null,
      objectives: [],
      partnerPreferences: null,
    });
    expect(t.self).toBe('I study at BUET.');
    expect(t.seek).toBe('');
    expect(t.self).not.toMatch(/null|undefined/);
  });

  it('keeps names like "BRAC" capitalised in the partner sentence', () => {
    expect(profileToText({ ...full, partnerPreferences: 'BRAC student, kind.' }).seek).toMatch(/^I want a partner who BRAC student, kind\./);
  });
});

describe('sourceHash', () => {
  it('changes with the text or the model, not otherwise', () => {
    const t = profileToText(full);
    expect(sourceHash('m', t)).toBe(sourceHash('m', profileToText({ ...full })));
    expect(sourceHash('m', t)).not.toBe(sourceHash('m', profileToText({ ...full, bio: 'Changed' })));
    expect(sourceHash('m', t)).not.toBe(sourceHash('other', t));
  });
});
