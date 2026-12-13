// Seed: 1 admin + 101 verified students (incl. a football pair for best match) from 12 universities across Bangladesh, with varied
// genders, objectives, departments, hobbies, addresses and location preferences, so discover,
// best match and the admin demography have something to show.
// Safe to run twice: existing emails are skipped (ON CONFLICT DO NOTHING).
// `npm run db:seed -- --fresh` empties every table first (dev data only, never production).
import { sql } from 'drizzle-orm';
import { hashPassword } from '../auth/password';
import { profileCompletion } from '../profiles/completion';
import { createDb } from './client';
import type { Division } from '../common/bangladesh';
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
  'debate', 'hiking', 'reading', 'anime', 'cooking', 'chess', 'badminton',
  'gaming', 'drawing', 'long walks', 'travel', 'movies', 'volunteering', 'gym',
];
const PROFESSIONS = [
  'Student', 'Student and part-time tutor', 'Student, junior developer', 'Research assistant',
  'Student and freelance designer', 'Lecturer', 'Student and content creator',
];
const BIOS = [
  'Canteen regular. I will judge you by your cha order.',
  'Half my CGPA is caffeine, the other half is hope.',
  'I know every shortcut on campus and none in life.',
  'Probably at the library, pretending to study.',
  'I came to campus for the degree and stayed for the adda.',
  'Will debate you about football, lose, and buy you tea anyway.',
  'Professional overthinker, amateur guitarist.',
  'Looking for someone to share singara and silence with.',
];
const THOUGHTS = [
  'Life is a group project where nobody read the brief.',
  'Every exam ends. Every traffic jam does not.',
  'Be kind; everyone is fighting a lab report.',
  'The best plans are made on the way to the canteen.',
  'Happiness is a free period and a full battery.',
];
const PREFERENCES = [
  'Someone kind and funny who likes long walks around campus.',
  'A person who reads, laughs loudly and answers texts.',
  'Someone ambitious but chill, who can handle my bad jokes.',
  'An adventurous person who is up for a weekend trip.',
  'Calm, honest and loves tea as much as I do.',
];

// [name, gender]
// 15 hand-picked students first (their emails stay stable), then enough more that every discover
// tab has more than one page (20 cards) for each gender.
const MEN = [
  'Nafis Ahmed', 'Sabbir Alam', 'Mahmudul Karim', 'Jubayer Siddique', 'Nayeem Islam', 'Fahim Shahriar',
  'Rakib Hasan', 'Sajid Mahmud', 'Ornob Dey', 'Zarif Hossain', 'Rifat Kabir', 'Nirjhor Paul',
  'Shihab Uddin', 'Rasel Mia', 'Ahnaf Tahmid', 'Sakib Al Hasan', 'Fardin Khan', 'Rizwan Haque',
  'Tahmid Chowdhury', 'Abrar Faiyaz', 'Mushfiq Rahim', 'Tawsif Ahmed', 'Ashik Mahmud', 'Ridwan Kabir',
  'Saif Hossain', 'Emon Saha', 'Hasib Rahman', 'Junaid Ahsan', 'Labib Hasan', 'Mahir Faisal',
  'Nahid Islam', 'Omar Faruk', 'Pritom Das', 'Rudro Sen', 'Siam Ahmed', 'Turjo Roy',
  'Wasif Karim', 'Yasir Arafat', 'Zubair Hossain', 'Anik Barua', 'Badhon Sarkar', 'Dipto Ghosh',
];
const WOMEN = [
  'Riya Das', 'Lamia Sultana', 'Sumaiya Rahman', 'Raisa Chowdhury', 'Maliha Hossain', 'Jannatul Ferdous',
  'Prova Saha', 'Tahmina Akter', 'Nabila Karim', 'Shuvra Das', 'Nusaiba Islam', 'Fariha Tasnim',
  'Mehjabin Haque', 'Samiha Rahman', 'Tasfia Ahmed', 'Anushka Roy', 'Bushra Khan', 'Disha Paul',
  'Elma Chowdhury', 'Fabiha Noor', 'Ghazal Hossain', 'Habiba Sultana', 'Ifra Karim', 'Jarin Tasnim',
  'Kashfia Alam', 'Lubaba Haque', 'Mahira Islam', 'Nazia Ferdous', 'Orpa Dey', 'Purba Saha',
  'Rumana Akter', 'Sanjida Mim', 'Tanjila Rahman', 'Umme Habiba', 'Warisha Khan', 'Zerin Sultana',
  'Adrita Sen', 'Barsha Ghosh', 'Chandrima Barua', 'Debolina Sarkar', 'Ishita Roy', 'Jui Akter',
];
const PEOPLE: [string, Gender][] = [
  ['Tanvir Hasan', 'man'], ['Sadia Islam', 'woman'], ['Arif Chowdhury', 'man'], ['Mim Akter', 'woman'],
  ['Shakib Rahman', 'man'], ['Farhana Yasmin', 'woman'], ['Imran Hossain', 'man'], ['Tasnim Ferdous', 'woman'],
  ['Asif Iqbal', 'man'], ['Anika Tabassum', 'woman'], ['Mehedi Hasan', 'man'], ['Ishrat Jahan', 'woman'],
  ['Tamim Iqbal', 'man'], ['Afsana Mimi', 'woman'], ['Sharmin Sultana', 'woman'],
  ...MEN.flatMap((m, k): [string, Gender][] => [[m, 'man'], [WOMEN[k], 'woman']]),
];
const OBJECTIVES: Objective[] = ['long_term', 'casual', 'blind_date'];

/**
 * Two football fans written for each other: best match should rank them in each other's top 3
 * (docs/plan.md C3 part C). Same campus, long term, ages inside each other's range.
 */
const FOOTBALL_PAIR = [
  {
    email: 'tahsin.football@du.ac.bd',
    name: 'Tahsin Rahman',
    gender: 'man' as Gender,
    interestedIn: ['woman'] as Gender[],
    dob: '2003-04-12',
    department: 'Economics',
    bio: 'Captain of the department football team. I never miss a Premier League weekend.',
    partnerPreferences: 'Loves football, can argue about Messi and Ronaldo for hours, and comes to my matches.',
  },
  {
    email: 'oishi.football@du.ac.bd',
    name: 'Oishi Haque',
    gender: 'woman' as Gender,
    interestedIn: ['man'] as Gender[],
    dob: '2004-02-20',
    department: 'Physics',
    bio: "Striker in the women's inter-hall football league. Football is my whole weekend.",
    partnerPreferences: 'Plays or watches football, follows the Premier League and stays up for the World Cup.',
  },
];

// [label, email domain, division, district, areas] of the campuses the seed users come from.
const CAMPUSES: [string, string, Division, string, string[]][] = [
  ['du', 'du.ac.bd', 'dhaka', 'Dhaka', ['Nilkhet', 'Shahbag', 'Dhanmondi']],
  ['buet', 'buet.ac.bd', 'dhaka', 'Dhaka', ['Palashi', 'Azimpur']],
  ['nsu', 'northsouth.edu', 'dhaka', 'Dhaka', ['Bashundhara', 'Badda']],
  ['bracu', 'g.bracu.ac.bd', 'dhaka', 'Dhaka', ['Mohakhali', 'Gulshan']],
  ['diu', 'diu.edu.bd', 'dhaka', 'Dhaka', ['Ashulia', 'Savar']],
  ['ju', 'juniv.edu', 'dhaka', 'Dhaka', ['Savar']],
  ['cu', 'cu.ac.bd', 'chattogram', 'Chattogram', ['Hathazari', 'GEC Circle']],
  ['ru', 'ru.ac.bd', 'rajshahi', 'Rajshahi', ['Binodpur', 'Kazla']],
  ['kuet', 'kuet.ac.bd', 'khulna', 'Khulna', ['Fulbarigate']],
  ['sust', 'student.sust.edu', 'sylhet', 'Sylhet', ['Akhalia', 'Zindabazar']],
  ['bau', 'bau.edu.bd', 'mymensingh', 'Mymensingh', ['Shesh More']],
  ['brur', 'brur.ac.bd', 'rangpur', 'Rangpur', ['Park More']],
];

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

  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@onlyyou.com';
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
    const [slug, domain, division, district, areas] = pick(CAMPUSES, i);
    const email = `${name.toLowerCase().replace(/[^a-z]+/g, '.')}${2019 + (i % 5)}@${domain}`;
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
      universitySlug: slug,
      department: pick(DEPARTMENTS, i, 3),
      division,
      district,
      area: pick(areas, i),
      areaVisibility: i % 4 === 0 ? ('matches' as const) : ('only_me' as const),
      session: pick(SESSIONS, i),
      phone: i % 3 === 0 ? `017${String(10000000 + i * 1234567).slice(0, 8)}` : null,
      profession: pick(PROFESSIONS, i),
      hobbies: [...new Set(hobbies)],
      bio: pick(BIOS, i),
      lifeThoughts: pick(THOUGHTS, i),
      objectives: i % 3 === 0 ? [pick(OBJECTIVES, i), pick(OBJECTIVES, i + 1)] : [pick(OBJECTIVES, i)],
      interestedIn: interestedIn(g, i),
      ageMin: 18,
      ageMax: 30,
      partnerPreferences: pick(PREFERENCES, i),
      locationScope: 'anywhere' as const,
      locationPriority: 'high' as const,
      hideCampus: i % 10 === 0 ? ('my_department' as const) : ('off' as const),
    };
    const completion = profileCompletion({
      ...values,
      emailVerified: true,
      photoPositions: [], // photos arrive with signed uploads in C2
    }).total;
    await db.insert(profiles).values({ userId: u.id, ...values, completion });
    created++;
  }
  for (const f of FOOTBALL_PAIR) {
    const [u] = await db
      .insert(users)
      .values({ email: f.email, passwordHash: userHash, emailVerifiedAt: new Date() })
      .onConflictDoNothing()
      .returning();
    if (!u) continue;
    const { email: _email, ...rest } = f;
    const values = {
      ...rest,
      universitySlug: 'du',
      division: 'dhaka' as const,
      district: 'Dhaka',
      session: '2021-22',
      phone: null,
      profession: 'Student',
      hobbies: ['football', 'tong cha', 'gym'],
      lifeThoughts: 'Every match ends; the next one is always the important one.',
      objectives: ['long_term' as const],
      ageMin: 19,
      ageMax: 26,
      locationScope: 'same_division' as const,
      locationPriority: 'high' as const,
    };
    const completion = profileCompletion({ ...values, emailVerified: true, photoPositions: [] }).total;
    await db.insert(profiles).values({ userId: u.id, ...values, completion });
    created++;
  }
  console.log(`Students created: ${created} (skipped ${PEOPLE.length + FOOTBALL_PAIR.length - created} existing)`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
