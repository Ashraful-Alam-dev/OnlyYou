// The database itself refuses bad data, even if the code has a bug.
import { sql } from 'drizzle-orm';
import { auditLogs, matches, profiles, users } from '../src/db/schema';
import { resetDb, testDb } from './helpers';

const { db, pool } = testDb();

async function newUser(email: string) {
  const [u] = await db.insert(users).values({ email, passwordHash: 'x' }).returning();
  return u;
}

/** drizzle wraps the driver error; the PostgreSQL message is on .cause */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    const e = err as { message: string; cause?: { message?: string } };
    return e.cause?.message ?? e.message;
  }
  throw new Error('expected the database to reject this');
}

describe('schema rules', () => {
  beforeEach(() => resetDb(db));
  afterAll(() => pool.end());

  it('emails are case-insensitive unique (citext)', async () => {
    await newUser('Rafi@du.ac.bd');
    expect(await pgError(newUser('rafi@DU.AC.BD'))).toMatch(/duplicate key/);
  });

  it('rejects a profile younger than 18', async () => {
    const u = await newUser('kid@buet.ac.bd');
    const dob = new Date(Date.now() - 17 * 365.25 * 86400e3).toISOString().slice(0, 10);
    expect(await pgError(db.insert(profiles).values({ userId: u.id, name: 'Kid', dob }))).toMatch(
      /profiles_adult/,
    );
  });

  it('rejects a bad phone and a bad age range', async () => {
    const u = await newUser('a@northsouth.edu');
    const base = { userId: u.id, name: 'A', dob: '2000-01-01' };
    expect(await pgError(db.insert(profiles).values({ ...base, phone: '12345' }))).toMatch(
      /profiles_phone/,
    );
    expect(
      await pgError(db.insert(profiles).values({ ...base, ageMin: 30, ageMax: 20 })),
    ).toMatch(/profiles_age_range/);
  });

  it('a district needs a division; the university must exist', async () => {
    const u = await newUser('b@du.ac.bd');
    const base = { userId: u.id, name: 'B', dob: '2000-01-01' };
    expect(await pgError(db.insert(profiles).values({ ...base, district: 'Gazipur' }))).toMatch(
      /profiles_district_needs_division/,
    );
    expect(await pgError(db.insert(profiles).values({ ...base, universitySlug: 'nope' }))).toMatch(
      /foreign key/,
    );
    await db.insert(profiles).values({
      ...base,
      universitySlug: 'du',
      division: 'dhaka',
      district: 'Gazipur',
      locationScope: 'same_district',
      locationPriority: 'must',
    });
  });

  it('a match pair is stored once, smaller id first', async () => {
    const [a, b] = [await newUser('x@ru.ac.bd'), await newUser('y@cu.ac.bd')];
    const [lo, hi] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    expect(await pgError(db.insert(matches).values({ userA: hi, userB: lo }))).toMatch(
      /matches_ordered/,
    );
    await db.insert(matches).values({ userA: lo, userB: hi });
    expect(await pgError(db.insert(matches).values({ userA: lo, userB: hi }))).toMatch(
      /duplicate key/,
    );
  });

  it('audit_logs is append-only', async () => {
    const [row] = await db.insert(auditLogs).values({ action: 'test.event' }).returning();
    expect(await pgError(db.execute(sql`UPDATE audit_logs SET action = 'x' WHERE id = ${row.id}`))).toMatch(
      /append-only/,
    );
    expect(await pgError(db.execute(sql`DELETE FROM audit_logs WHERE id = ${row.id}`))).toMatch(
      /append-only/,
    );
  });

  it('pgvector is installed and computes cosine distance', async () => {
    const res = await db.execute(sql`SELECT '[1,0]'::vector <=> '[0,1]'::vector AS d`);
    expect(Number(res.rows[0].d)).toBeCloseTo(1);
  });
});
