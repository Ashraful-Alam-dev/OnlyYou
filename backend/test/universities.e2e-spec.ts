// University email rule against the real reference data (migration 0003).
import { count } from 'drizzle-orm';
import { universities } from '../src/db/schema';
import { findUniversityByEmail } from '../src/universities/university-lookup';
import { testDb } from './helpers';

const { db, pool } = testDb();

describe('universities', () => {
  afterAll(() => pool.end());

  it('reference data is loaded for every division', async () => {
    const [{ n }] = await db.select({ n: count() }).from(universities);
    expect(n).toBeGreaterThanOrEqual(39);
    const divisions = await db.selectDistinct({ d: universities.division }).from(universities);
    expect(divisions).toHaveLength(8);
  });

  it.each([
    ['rafi@du.ac.bd', 'du'],
    ['RAFI@BUET.AC.BD', 'buet'],
    ['nusrat@student.sust.edu', 'sust'], // subdomain of a listed domain
    ['tanvir@g.bracu.ac.bd', 'bracu'],
    ['mim@northsouth.edu', 'nsu'],
    ['sami@diu.edu.bd', 'diu'],
  ])('%s → %s', async (email, slug) => {
    expect((await findUniversityByEmail(db, email))?.slug).toBe(slug);
  });

  it.each([
    'someone@gmail.com',
    'someone@ac.bd', // a public suffix alone is not a university
    'someone@fake-du.ac.bd', // an unlisted .ac.bd domain
    'someone@du.ac.bd.evil.com', // look-alike suffix
    'someone@education.com',
    'not-an-email',
  ])('%s is refused', async (email) => {
    expect(await findUniversityByEmail(db, email)).toBeNull();
  });
});
