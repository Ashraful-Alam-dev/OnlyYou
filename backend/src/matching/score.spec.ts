import { WEIGHTS, ageFit, compatPercent, jaccard, matchScore, objectiveMatch, overlapWords, reasons, verdict, type Side } from './score';

const base: Side = {
  age: 22,
  ageMin: 20,
  ageMax: 24,
  objectives: ['long_term'],
  hobbies: ['Football', 'coding'],
  division: 'dhaka',
  district: 'Dhaka',
  universitySlug: 'du',
  department: 'CSE',
};
const sims = { seekFit: 0.6, selfFit: 0.6 };

describe('matchScore', () => {
  it('ranks same district > same division > another division when vectors are equal', () => {
    const district = matchScore(sims, base, { ...base, universitySlug: 'buet' });
    const division = matchScore(sims, base, { ...base, district: 'Gazipur', universitySlug: 'buet' });
    const other = matchScore(sims, base, { ...base, division: 'sylhet', district: 'Sylhet', universitySlug: 'sust' });
    expect(district).toBeGreaterThan(division);
    expect(division).toBeGreaterThan(other);
  });

  it('location has the largest non-vector weight (D-022)', () => {
    const { seekFit, selfFit, location, ...others } = WEIGHTS;
    expect(Math.max(...Object.values(others))).toBeLessThan(location);
    expect(seekFit + selfFit + location + Object.values(others).reduce((x: number, y) => x + y, 0)).toBeCloseTo(1);
  });

  it('is 0..1, and falls back to the SQL terms without vectors', () => {
    const perfect = matchScore({ seekFit: 1, selfFit: 1 }, base, base);
    expect(perfect).toBeCloseTo(1, 5);
    expect(matchScore({ seekFit: null, selfFit: null }, base, base)).toBeCloseTo(1, 5);
    const worst = matchScore({ seekFit: -0.5, selfFit: 0 }, base, { ...base, division: 'sylhet', district: null, objectives: ['casual'], hobbies: [], age: 20, ageMin: 30, ageMax: 40 });
    expect(worst).toBeGreaterThanOrEqual(0);
  });
});

describe('terms', () => {
  it('objectiveMatch', () => {
    expect(objectiveMatch(['long_term'], ['long_term'])).toBe(1);
    expect(objectiveMatch(['blind_date'], ['casual'])).toBe(0.5);
    expect(objectiveMatch(['long_term'], ['casual'])).toBe(0);
  });

  it('jaccard ignores case and spaces', () => {
    expect(jaccard(['Football', ' coding'], ['football', 'chess'])).toBeCloseTo(1 / 3);
    expect(jaccard([], ['x'])).toBe(0);
  });

  it('ageFit is 1 in the middle of both ranges and 0 at the edges', () => {
    expect(ageFit(base, base)).toBe(1);
    expect(ageFit(base, { ...base, age: 20, ageMin: 22, ageMax: 22 })).toBe(0.5); // edge of mine (0), my age fits a 1-year range (1)
    expect(ageFit(base, { ...base, age: 30 })).toBe(0.5);
  });

  it('compatPercent stretches 0.2–0.8 to 0–100', () => {
    expect(compatPercent(0.2)).toBe(0);
    expect(compatPercent(0.5)).toBe(50);
    expect(compatPercent(0.9)).toBe(100);
  });

  it('verdict bands', () => {
    expect(verdict(95)).toMatch(/destiny/);
    expect(verdict(10)).toMatch(/study partners/);
  });
});

describe('reasons', () => {
  it('names place, campus, hobbies and objective', () => {
    expect(reasons(base, { ...base, hobbies: ['football'] })).toEqual([
      'Both in Dhaka',
      'Same department',
      'Both into Football',
      'Both want long term',
    ]);
    expect(reasons(base, { ...base, district: 'Gazipur', universitySlug: 'buet', hobbies: [], objectives: ['casual'] })).toEqual(['Same division']);
  });

  it('adds shared meaningful words, skipping hobbies already named', () => {
    const r = reasons(
      { ...base, district: null, division: null, universitySlug: null, objectives: [], hobbies: [] },
      { ...base, district: null, division: null, universitySlug: null, hobbies: [] },
      { mySeek: 'I want a partner who loves photography and travelling.', theirSelf: 'Weekend photography, travelling with friends.' },
    );
    expect(r).toEqual(['You both mention photography, travelling']);
  });

  it('overlapWords skips stop words and short words', () => {
    expect(overlapWords('I want someone who is kind and funny', 'I am kind and very funny')).toEqual(['funny']);
  });
});
