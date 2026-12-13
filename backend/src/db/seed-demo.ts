// Demo data for trying C3–C4 by hand, on top of `npm run db:seed` (dev data only, never production):
// - a cartoon avatar photo (DiceBear, no real faces) for every student without a photo, so discover
//   and best match have people to show;
// - social handles on some students;
// - demo accounts (SEED_DEMO_PASSWORD, default in .env.example): Rafi and Nusrat are matched, Rafi also has a blind-date
//   match and three admirers; the dev admin (SEED_ADMIN_EMAIL, D-030) sees an auto-hidden profile, open reports and a
//   university request.
// Safe to run twice: everything is skipped when it is already there.
import { v2 as cloudinary } from 'cloudinary';
import { and, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { hashPassword } from '../auth/password';
import { profileCompletion } from '../profiles/completion';
import { createDb } from './client';
import { auditLogs, interests, matches, notifications, photos, profiles, reports, universityRequests, uploads, users } from './schema';

process.loadEnvFile('.env');

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} missing (backend/.env, see .env.example)`);
  return v;
};

const DEMO = {
  rafi: 'demo.rafi@du.ac.bd',
  nusrat: 'demo.nusrat@du.ac.bd',
};

async function main() {
  const { db, pool } = createDb(env('DATABASE_URL'));
  const folder = env('CLOUDINARY_FOLDER');
  cloudinary.config({ cloud_name: env('CLOUDINARY_CLOUD_NAME'), api_key: env('CLOUDINARY_API_KEY'), api_secret: env('CLOUDINARY_API_SECRET'), secure: true });
  // Dev-only demo password; the default matches .env.example.
  const hash = await hashPassword(process.env.SEED_DEMO_PASSWORD ?? 'onlyyou-demo-2026');

  // ---------- demo accounts ----------
  const account = async (email: string, role: 'user' | 'admin', profile: Partial<typeof profiles.$inferInsert> & { name: string; dob: string }) => {
    const [u] = await db.insert(users).values({ email, passwordHash: hash, role, emailVerifiedAt: new Date() }).onConflictDoNothing().returning({ id: users.id });
    if (u) await db.insert(profiles).values({ userId: u.id, ...profile });
    // An existing demo account gets the demo password and role back, so the documented login always works.
    else await db.update(users).set({ passwordHash: hash, role }).where(eq(users.email, email));
    const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    return row.id;
  };
  const common = {
    universitySlug: 'du', department: 'CSE', session: '2021-22', division: 'dhaka' as const, district: 'Dhaka', area: 'Dhanmondi',
    profession: 'Student', objectives: ['long_term' as const], ageMin: 19, ageMax: 27, locationScope: 'anywhere' as const, locationPriority: 'high' as const,
  };
  const rafi = await account(DEMO.rafi, 'user', {
    ...common, name: 'Rafi Ahmed', dob: '2002-03-14', gender: 'man', interestedIn: ['woman'],
    phone: '01711223344', phoneVisibility: 'only_me', whatsapp: '+8801711223344', instagram: 'rafi.clicks', socialVisibility: 'matches',
    hobbies: ['photography', 'football', 'tong cha'], bio: 'Weekend photographer, weekday debugger.',
    lifeThoughts: 'Small kindnesses add up.', partnerPreferences: 'Someone curious who likes long walks and longer conversations.',
  });
  const nusrat = await account(DEMO.nusrat, 'user', {
    ...common, name: 'Nusrat Jahan', dob: '2003-08-02', gender: 'woman', interestedIn: ['man'], department: 'English', area: 'Mirpur 10',
    phone: '01811223344', telegram: 'nusrat_reads', snapchat: 'nusrat.j', instagram: 'nusrat.reads', socialVisibility: 'matches',
    hobbies: ['reading', 'poetry', 'photography'], bio: 'Poetry, tea and too many tabs open.',
    lifeThoughts: 'Read widely, love loudly.', partnerPreferences: 'Kind, funny, and takes good photos of me.',
  });
  console.log('Demo accounts ready:', Object.values(DEMO).join(', '));


  // ---------- photos ----------
  const students = await db
    .select({ id: users.id, name: profiles.name, gender: profiles.gender })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(eq(users.role, 'user'), isNull(users.deletedAt), sql`NOT EXISTS (SELECT 1 FROM photos ph WHERE ph.user_id = ${users.id})`));
  let uploaded = 0;
  for (let i = 0; i < students.length; i += 6) {
    await Promise.all(
      students.slice(i, i + 6).map(async (s) => {
        const style = s.gender === 'man' ? 'notionists' : 'lorelei';
        const source = `https://api.dicebear.com/9.x/${style}/png?seed=${s.id}&size=512&backgroundColor=ffd5dc,c0aede,d1d4f9,b6e3f4,ffdfbf`;
        const publicId = `${folder}/photos/${randomUUID()}`;
        const r = await cloudinary.uploader.upload(source, { public_id: publicId, type: 'authenticated', resource_type: 'image' });
        await db.transaction(async (tx) => {
          const [up] = await tx
            .insert(uploads)
            .values({ userId: s.id, kind: 'photo', publicId, status: 'ready', bytes: r.bytes, format: r.format, confirmedAt: new Date() })
            .returning({ id: uploads.id });
          await tx.insert(photos).values({ userId: s.id, uploadId: up.id, position: 0 });
        });
        uploaded++;
      }),
    );
    process.stdout.write(`\rPhotos uploaded: ${uploaded}/${students.length}`);
  }
  if (students.length) process.stdout.write('\n');

  // ---------- social handles on some seeded students ----------
  const others = await db
    .select({ userId: profiles.userId, name: profiles.name, objectives: profiles.objectives, gender: profiles.gender, handled: sql<boolean>`${profiles.whatsapp} IS NOT NULL OR ${profiles.instagram} IS NOT NULL` })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId))
    // The same people every run (by name), so a rerun picks the same matches and reports.
    .where(and(eq(users.role, 'user'), isNull(users.deletedAt), notInArray(users.email, Object.values(DEMO)),
      // Only accounts seed.ts made (name + year, or the football pair), never a real signup.
      sql`${users.email} ~ '^[a-z.]+(20[0-9]{2}|\.football)@'`))
    .orderBy(profiles.name, profiles.userId);
  let handles = 0;
  for (const [i, p] of others.entries()) {
    if (i % 2 || p.handled) continue;
    const base = p.name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');
    await db
      .update(profiles)
      .set({ instagram: base.slice(0, 30), telegram: i % 4 === 0 ? `${base.replace(/\./g, '_')}_bd`.slice(0, 32) : null, whatsapp: i % 6 === 0 ? `+88017${String(10000000 + i * 7654321).slice(0, 8)}` : null })
      .where(eq(profiles.userId, p.userId));
    handles++;
  }
  console.log(`Social handles added: ${handles}`);

  // ---------- completion for everyone (photos changed it) ----------
  const all = await db.select().from(profiles);
  for (const p of all) {
    const [u] = await db.select({ v: users.emailVerifiedAt }).from(users).where(eq(users.id, p.userId));
    const ph = await db.select({ position: photos.position }).from(photos).where(eq(photos.userId, p.userId));
    const completion = profileCompletion({ ...p, emailVerified: Boolean(u?.v), photoPositions: ph.map((x) => x.position) }).total;
    if (completion !== p.completion) await db.update(profiles).set({ completion }).where(eq(profiles.userId, p.userId));
  }

  // ---------- matches, admirers ----------
  const pair = (a: string, b: string) => (a < b ? { userA: a, userB: b } : { userA: b, userB: a });
  const match = async (a: string, b: string) => {
    await db.insert(interests).values([{ fromId: a, toId: b }, { fromId: b, toId: a }]).onConflictDoNothing();
    const [m] = await db.insert(matches).values(pair(a, b)).onConflictDoNothing().returning({ id: matches.id });
    if (m) {
      await db.insert(notifications).values([
        { userId: a, type: 'match', actorId: b, data: { matchId: m.id } },
        { userId: b, type: 'match', actorId: a, data: { matchId: m.id } },
      ]);
    }
  };
  await match(rafi, nusrat);
  const women = others.filter((p) => p.gender === 'woman');
  const blind = women.find((p) => p.objectives.includes('blind_date'));
  if (blind) await match(rafi, blind.userId);
  const admirers = women.filter((p) => p.userId !== blind?.userId).slice(0, 3);
  for (const a of admirers) {
    const [s] = await db.insert(interests).values({ fromId: a.userId, toId: rafi }).onConflictDoNothing().returning();
    if (s) await db.insert(notifications).values({ userId: rafi, type: 'interest', actorId: a.userId, data: {} });
  }
  console.log(`Matches: Rafi + Nusrat${blind ? `, Rafi + ${blind.name} (blind date)` : ''}; admirers of Rafi: ${admirers.map((a) => a.name).join(', ')}`);

  // ---------- reports ----------
  const men = others.filter((p) => p.gender === 'man');
  const [hiddenOne, reportedOne] = men;
  const reporters = women.slice(3, 6);
  if (hiddenOne && reportedOne && reporters.length === 3) {
    const reasons = ['fake_profile', 'harassment', 'spam'] as const;
    for (const [i, r] of reporters.entries()) {
      await db.insert(reports).values({ reporterId: r.userId, reportedId: hiddenOne.userId, reason: reasons[i], details: i === 0 ? 'Photos look copied from someone else.' : null }).onConflictDoNothing();
    }
    await db.insert(reports).values({ reporterId: nusrat, reportedId: reportedOne.userId, reason: 'spam', details: 'Sent the same line to all my friends.' }).onConflictDoNothing();
    const [h] = await db.update(profiles).set({ hiddenAt: new Date() }).where(and(eq(profiles.userId, hiddenOne.userId), isNull(profiles.hiddenAt))).returning({ id: profiles.userId });
    if (h) {
      await db.insert(auditLogs).values({ actorRole: 'system', action: 'report.auto_hide', targetType: 'user', targetId: hiddenOne.userId, data: { reporters: 3 } });
      const admins = await db.select({ id: users.id }).from(users).where(eq(users.role, 'admin'));
      await db.insert(notifications).values(admins.map((a) => ({ userId: a.id, type: 'system' as const, actorId: hiddenOne.userId, data: { kind: 'auto_hide', reported: hiddenOne.userId } })));
    }
    console.log(`Reports: ${hiddenOne.name} auto-hidden (3 reporters), ${reportedOne.name} reported once`);
  }

  // ---------- a university request ----------
  await db.insert(universityRequests).values({ email: 'someone@student.ewu.edu', domain: 'student.ewu.edu', universityName: 'East West University (student mail)' }).onConflictDoNothing();
  const open = await db.select().from(universityRequests).where(inArray(universityRequests.status, ['open']));
  console.log(`Open university requests: ${open.length}`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
