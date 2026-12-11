// Seed: 1 admin + 40 verified SUST students with varied genders, objectives, departments
// and hobbies, so discover, best match and the admin demography have something to show.
// Safe to run twice: existing emails are skipped (ON CONFLICT DO NOTHING).
// `npm run db:seed -- --fresh` empties every table first (dev data only, never production).
import { sql } from 'drizzle-orm';
import { hashPassword } from '../auth/password';
import { profileCompletion } from '../profiles/completion';
import { createDb } from './client';
import { auditLogs, Gender, Objective, profiles, users } from './schema';

process.loadEnvFile('.env');

const DEPARTMENTS = [
  'CSE', 'EEE', 'Physics', 'Mathematics', 'Statistics', 'Chemistry', 'Economics', 'Sociology',
  'English', 'Architecture', 'IPE', 'CEE', 'Bangla', 'Political Studies', 'Public Administration',
  'Social Work', 'Anthropology', 'GEB', 'BMB', 'FET',
];
const SESSIONS = ['2019-20', '2020-21', '2021-22', '2022-23', '2023-24'];
const HOBBIES = [
  'football', 'cricket', 'tong cha', 'coding', 'photography', 'poetry', 'guitar', 'singing',
  'debate', 'hiking in Jaflong', 'reading', 'anime', 'cooking', 'chess', 'badminton',
  'gaming', 'drawing', 'tea garden walks', 'travel', 'movies', 'volunteering', 'gym',
];
const PROFESSIONS = [
  'Student', 'Student and part-time tutor', 'Student, junior developer', 'Research assistant',
  'Student and freelance designer', 'Lecturer', 'Student and content creator',
];
const BIOS = [
  'Golchattar regular. I will judge you by your cha order.',
  'Half my CGPA is caffeine, the other half is hope.',
  'I know every shortcut on campus and none in life.',
  'Probably at the library, pretending to study.',
  'I came to SUST for the degree and stayed for the rain.',
  'Will debate you about football, lose, and buy you tea anyway.',
  'Professional overthinker, amateur guitarist.',
  'Looking for someone to share singara and silence with.',
];
const THOUGHTS = [
  'Life is a group project where nobody read the brief.',
  'Every exam ends. Every rain in Sylhet does not.',
  'Be kind; everyone is fighting a lab report.',
  'The best plans are made on the way to Shahid Minar.',
  'Happiness is a free period and a full battery.',
];
const PREFERENCES = [
  'Someone kind and funny who likes long walks around campus.',
  'A person who reads, laughs loudly and answers texts.',
  'Someone ambitious but chill, who can handle my bad jokes.',
  'An adventurous person who is up for a Ratargul trip.',
  'Calm, honest and loves tea as much as I do.',
];

// [name, gender]
const PEOPLE: [string, Gender][] = [
  ['Rafi Ahmed', 'man'], ['Nusrat Jahan', 'woman'], ['Tanvir Hasan', 'man'], ['Sadia Islam', 'woman'],
  ['Arif Chowdhury', 'man'], ['Mim Akter', 'woman'], ['Shakib Rahman', 'man'], ['Farhana Yasmin', 'woman'],
  ['Imran Hossain', 'man'], ['Tasnim Ferdous', 'woman'], ['Mahmudul Karim', 'man'], ['Riya Das', 'woman'],
  ['Sabbir Alam', 'man'], ['Lamia Sultana', 'woman'], ['Jubayer Siddique', 'man'], ['Anika Tabassum', 'woman'],
  ['Nayeem Islam', 'man'], ['Sumaiya Rahman', 'woman'], ['Fahim Shahriar', 'man'], ['Raisa Chowdhury', 'woman'],
  ['Asif Iqbal', 'man'], ['Maliha Hossain', 'woman'], ['Rakib Hasan', 'man'], ['Jannatul Ferdous', 'woman'],
  ['Sajid Mahmud', 'man'], ['Prova Saha', 'woman'], ['Mehedi Hasan', 'man'], ['Tahmina Akter', 'woman'],
  ['Ornob Dey', 'man'], ['Nabila Karim', 'woman'], ['Zarif Hossain', 'man'], ['Afsana Mimi', 'woman'],
  ['Rifat Kabir', 'man'], ['Sharmin Sultana', 'woman'], ['Tamim Iqbal', 'man'], ['Ishrat Jahan', 'woman'],
  ['Arka Roy', 'nonbinary'], ['Nirjhor Paul', 'man'], ['Shuvra Das', 'woman'], ['Sami Rahman', 'prefer_not'],
];
const OBJECTIVES: Objective[] = ['long_term', 'casual', 'blind_date'];

const pick = <T>(list: T[], i: number, step = 1): T => list[(i * step) % list.length];

function dobFor(i: number): string {
  const age = 19 + (i % 8); // 19..26
  const d = new Date(Date.UTC(2026 - age, (i * 5) % 12, 1 + ((i * 7) % 27)));
  return d.toISOString().slice(0, 10);
}

function interestedIn(g: Gender, i: number): Gender[] {
  if (g === 'man') return i % 9 === 0 ? ['man'] : ['woman'];
  if (g === 'woman') return i % 11 === 0 ? ['woman', 'man'] : ['man'];
  return ['man', 'woman', 'nonbinary'];
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL missing in backend/.env');
  const { db, pool } = createDb(url);
  const fresh = process.argv.includes('--fresh');

  if (fresh) {
    console.log('Emptying every table (--fresh)…');
    // TRUNCATE is allowed on audit_logs; only UPDATE/DELETE are blocked (migration 0002).
    await db.execute(sql`TRUNCATE users, audit_logs, email_otps, job_runs, daily_stats RESTART IDENTITY CASCADE`);
  }

  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@sust.edu';
  const [admin] = await db
    .insert(users)
    .values({
      email: adminEmail,
      passwordHash: await hashPassword(process.env.SEED_ADMIN_PASSWORD ?? 'change-me'),
      role: 'admin',
      emailVerifiedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  if (admin) {
    await db.insert(profiles).values({ userId: admin.id, name: 'OnlyYou Admin', dob: '1995-01-01' });
    await db.insert(auditLogs).values({
      actorId: admin.id,
      actorRole: 'system',
      action: 'seed.admin_created',
      targetType: 'user',
      targetId: admin.id,
    });
  }
  console.log(admin ? `Admin created: ${adminEmail}` : `Admin exists: ${adminEmail}`);

  const userHash = await hashPassword(process.env.SEED_USER_PASSWORD ?? 'change-me');
  let created = 0;
  for (const [i, [name, g]] of PEOPLE.entries()) {
    const email = `${name.toLowerCase().replace(/[^a-z]+/g, '.')}${2019 + (i % 5)}@student.sust.edu`;
    const [u] = await db
      .insert(users)
      .values({ email, passwordHash: userHash, emailVerifiedAt: new Date() })
      .onConflictDoNothing()
      .returning();
    if (!u) continue;

    const hobbies = [pick(HOBBIES, i, 3), pick(HOBBIES, i + 5, 7), pick(HOBBIES, i + 2, 5)];
    const values = {
      name,
      dob: dobFor(i),
      gender: g,
      department: pick(DEPARTMENTS, i, 3),
      session: pick(SESSIONS, i),
      phone: i % 3 === 0 ? `017${String(10000000 + i * 1234567).slice(0, 8)}` : null,
      profession: pick(PROFESSIONS, i),
      hobbies: [...new Set(hobbies)],
      bio: pick(BIOS, i),
      lifeThoughts: pick(THOUGHTS, i),
      objective: pick(OBJECTIVES, i),
      interestedIn: interestedIn(g, i),
      ageMin: 18 + (i % 3),
      ageMax: 26 + (i % 5),
      partnerPreferences: pick(PREFERENCES, i),
      hideDepartment: i % 10 === 0,
    };
    const completion = profileCompletion({
      ...values,
      emailVerified: true,
      photoPositions: [], // photos arrive with signed uploads in C3
    }).total;
    await db.insert(profiles).values({ userId: u.id, ...values, completion });
    created++;
  }
  console.log(`Students created: ${created} (skipped ${PEOPLE.length - created} existing)`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
