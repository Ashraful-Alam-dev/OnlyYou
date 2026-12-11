import { decodeCursor, dhakaMidnightAfter, encodeCursor } from './cursor';

const id = '0b6c2a52-6f1e-4d1b-9a43-2f0f0b7d1e11';

describe('discover cursor', () => {
  it('round-trips and keeps microseconds', () => {
    const c = { c: '2026-12-11 10:20:30.123456+00', i: id };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
  });

  it.each([
    undefined,
    '',
    'not-base64-json',
    encodeCursor({ c: "2026-12-11'; DROP TABLE users;--", i: id }),
    encodeCursor({ c: '2026-12-11 10:20:30+00', i: 'nope' }),
    Buffer.from('{"c":1,"i":2}').toString('base64url'),
  ])('rejects %p', (raw) => {
    expect(decodeCursor(raw)).toBeNull();
  });

  it('Dhaka midnight is 18:00 UTC of the same day', () => {
    expect(new Date(dhakaMidnightAfter('2026-12-11') * 1000).toISOString()).toBe('2026-12-11T18:00:00.000Z');
  });
});
