import { domainCandidates, emailDomain, isWebmail } from './email-domain';
import { DISTRICTS, DIVISIONS, isDistrictOf, locationFit } from './bangladesh';

describe('emailDomain', () => {
  it('lower-cases the part after the last @', () => {
    expect(emailDomain('Rafi@Student.Uni.AC.BD')).toBe('student.uni.ac.bd');
  });
  it('rejects addresses without a real domain', () => {
    expect(emailDomain('rafi')).toBeNull();
    expect(emailDomain('@du.ac.bd')).toBeNull();
    expect(emailDomain('rafi@localhost')).toBeNull();
    expect(emailDomain('rafi@du.ac.bd ')).toBe('du.ac.bd');
  });
});

describe('domainCandidates', () => {
  it('lists the domain and its parents, longest first', () => {
    expect(domainCandidates('a@cse.student.uni.ac.bd')).toEqual([
      'cse.student.uni.ac.bd',
      'student.uni.ac.bd',
      'uni.ac.bd',
      'ac.bd',
    ]);
  });
  it('a two-label domain is its own only candidate', () => {
    expect(domainCandidates('a@northsouth.edu')).toEqual(['northsouth.edu']);
  });
  it('nothing for a broken address', () => {
    expect(domainCandidates('nope')).toEqual([]);
  });
});

describe('bangladesh', () => {
  it('has 8 divisions and 64 districts, no duplicates', () => {
    expect(DIVISIONS).toHaveLength(8);
    const all = Object.values(DISTRICTS).flat();
    expect(all).toHaveLength(64);
    expect(new Set(all).size).toBe(64);
  });
  it('checks a district against its division', () => {
    expect(isDistrictOf('sylhet', 'Moulvibazar')).toBe(true);
    expect(isDistrictOf('dhaka', 'Moulvibazar')).toBe(false);
  });
  it('location fit: district > division > elsewhere', () => {
    const dhaka = { division: 'dhaka' as const, district: 'Dhaka' };
    expect(locationFit(dhaka, dhaka)).toBe(1);
    expect(locationFit(dhaka, { division: 'dhaka', district: 'Gazipur' })).toBe(0.6);
    expect(locationFit(dhaka, { division: 'khulna', district: 'Khulna' })).toBe(0.15);
    expect(locationFit(dhaka, { division: null, district: null })).toBe(0.3);
  });
});

describe('isWebmail', () => {
  it('knows free providers and nothing else', () => {
    expect(isWebmail('gmail.com')).toBe(true);
    expect(isWebmail('du.ac.bd')).toBe(false);
    expect(isWebmail(null)).toBe(false);
  });
});
