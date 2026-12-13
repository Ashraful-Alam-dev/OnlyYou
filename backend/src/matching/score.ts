import { locationFit, type Division } from '../common/bangladesh';
import type { Objective } from '../db/schema';

/** One side of a pair, as the rerank needs it (numbers and places never come from vectors). */
export type Side = {
  age: number;
  ageMin: number;
  ageMax: number;
  objectives: Objective[];
  hobbies: string[];
  division: Division | null;
  district: string | null;
  universitySlug: string | null;
  department: string | null;
};

/** Cosine similarities from pgvector; null when either side has no embedding yet (fallback). */
export type Sims = { seekFit: number | null; selfFit: number | null };

/** Weights of system_design.md §4.6. Location is the largest non-vector term (D-022). */
export const WEIGHTS = { seekFit: 0.3, selfFit: 0.2, location: 0.2, objective: 0.1, hobbies: 0.1, age: 0.1 } as const;

/**
 * 0..1. Without vectors (the model is down or a profile isn't embedded yet) only the SQL terms
 * count, scaled back to 0..1, so the list still makes sense (system_design §10).
 */
export function matchScore(sims: Sims, me: Side, them: Side): number {
  const rest =
    WEIGHTS.location * locationFit(me, them) +
    WEIGHTS.objective * objectiveMatch(me.objectives, them.objectives) +
    WEIGHTS.hobbies * jaccard(me.hobbies, them.hobbies) +
    WEIGHTS.age * ageFit(me, them);
  if (sims.seekFit === null || sims.selfFit === null) {
    return rest / (WEIGHTS.location + WEIGHTS.objective + WEIGHTS.hobbies + WEIGHTS.age);
  }
  return WEIGHTS.seekFit * clamp01(sims.seekFit) + WEIGHTS.selfFit * clamp01(sims.selfFit) + rest;
}

/** Friendlier numbers: raw scores sit around 0.2–0.8, so stretch that to 0–100. */
export function compatPercent(score: number): number {
  return Math.round(100 * clamp01((score - 0.2) / 0.6));
}

/** 1 a shared objective; 0.5 when either side picked none or is up for a blind date; 0 otherwise. */
export function objectiveMatch(a: readonly Objective[], b: readonly Objective[]): number {
  if (!a.length || !b.length) return 0.5;
  if (a.some((o) => b.includes(o))) return 1;
  return a.includes('blind_date') || b.includes('blind_date') ? 0.5 : 0;
}

/** Shared hobbies over all hobbies, case and spacing ignored. */
export function jaccard(a: string[], b: string[]): number {
  const A = new Set(a.map(norm).filter(Boolean));
  const B = new Set(b.map(norm).filter(Boolean));
  if (A.size === 0 || B.size === 0) return 0;
  let shared = 0;
  for (const x of A) if (B.has(x)) shared++;
  return shared / (A.size + B.size - shared);
}

export function sharedHobbies(a: string[], b: string[]): string[] {
  const B = new Set(b.map(norm));
  const seen = new Set<string>();
  return a.filter((h) => {
    const k = norm(h);
    if (!k || !B.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * 1 when each is in the middle of the other's age range, falling to 0 at the range edges
 * (the hard filter already keeps everyone inside). The two directions are averaged.
 */
export function ageFit(me: Side, them: Side): number {
  return (inRange(them.age, me.ageMin, me.ageMax) + inRange(me.age, them.ageMin, them.ageMax)) / 2;
}

function inRange(age: number, min: number, max: number): number {
  if (age < min || age > max) return 0;
  const half = (max - min) / 2;
  if (half === 0) return 1;
  return 1 - Math.abs(age - (min + half)) / half;
}

// ---------- why we think so ----------

/** Common words that say nothing about a person. */
const STOP = new Set(
  `a about after all also am an and any are as at be because been being both but by can could did do does doing
  for from get got had has have having he her here him his how i i'd i'm if in into is it it's its just like love
  looking lot me more most my myself no not now of on one only or other our out over really she should so some
  someone something such than that the their them then there these they thing things this those through to too
  up us very want wants was way we well were what when where which while who whom why will with would you your
  partner who hobbies study studying share thoughts life work as be relationship long-term term casual blind date
  university department kind good person people much many make makes always never every`
    .split(/\s+/)
    .filter(Boolean),
);

/** Up to `max` meaningful words that appear in both texts (what I want ∩ who they are). */
export function overlapWords(mySeek: string, theirSelf: string, skip: string[] = [], max = 2): string[] {
  const skipped = new Set(skip.flatMap((s) => words(s)));
  const theirs = new Set(words(theirSelf));
  const out: string[] = [];
  for (const w of words(mySeek)) {
    if (theirs.has(w) && !skipped.has(w) && !out.includes(w)) out.push(w);
    if (out.length === max) break;
  }
  return out;
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}'-]+/u)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ''))
    .filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));

/** Reason chips for a card: place, campus, hobbies, objective, shared words. At most 4. */
export function reasons(
  me: Side,
  them: Side,
  texts?: { mySeek: string; theirSelf: string },
): string[] {
  const out: string[] = [];
  if (me.district && me.district === them.district) out.push(`Both in ${them.district}`);
  else if (me.division && me.division === them.division) out.push(`Same division`);
  if (me.universitySlug && me.universitySlug === them.universitySlug) {
    out.push(me.department && them.department && norm(me.department) === norm(them.department) ? 'Same department' : 'Same campus');
  }
  const hobbies = sharedHobbies(me.hobbies, them.hobbies);
  if (hobbies.length) out.push(`Both into ${hobbies.slice(0, 2).join(' & ')}`);
  const sharedObjective = me.objectives.find((o) => them.objectives.includes(o));
  if (sharedObjective) out.push(OBJECTIVE_REASON[sharedObjective]);
  if (texts && out.length < 4) {
    const w = overlapWords(texts.mySeek, texts.theirSelf, hobbies);
    if (w.length) out.push(`You both mention ${w.join(', ')}`);
  }
  return out.slice(0, 4);
}

const OBJECTIVE_REASON: Record<Objective, string> = {
  long_term: 'Both want long term',
  casual: 'Both keeping it casual',
  blind_date: 'Both up for a blind date',
};

/** The funny line under the percentage (system_design §4.6). */
export function verdict(percent: number): string {
  if (percent >= 90) return 'Bhai, eta destiny 💘';
  if (percent >= 75) return 'Cupid is already stretching his bow 🏹';
  if (percent >= 60) return 'Worth a cha date ☕';
  if (percent >= 40) return 'Could be fun, who knows 🤷';
  return 'Maybe just study partners 📚';
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
