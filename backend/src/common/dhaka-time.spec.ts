import { ageOn, dhakaToday, isRealDate } from './dhaka-time';

describe('dhaka time', () => {
  it('today follows Dhaka, not UTC (UTC+6)', () => {
    expect(dhakaToday(new Date('2026-12-10T18:30:00Z'))).toBe('2026-12-11');
    expect(dhakaToday(new Date('2026-12-10T17:59:00Z'))).toBe('2026-12-10');
  });

  it('age turns on the birthday itself', () => {
    expect(ageOn('2008-12-11', '2026-12-10')).toBe(17);
    expect(ageOn('2008-12-11', '2026-12-11')).toBe(18);
    expect(ageOn('2008-02-29', '2026-02-28')).toBe(17);
    expect(ageOn('2008-02-29', '2026-03-01')).toBe(18);
  });

  it('only real calendar dates pass', () => {
    expect(isRealDate('2003-04-21')).toBe(true);
    expect(isRealDate('2003-02-30')).toBe(false);
    expect(isRealDate('21-04-2003')).toBe(false);
  });
});
