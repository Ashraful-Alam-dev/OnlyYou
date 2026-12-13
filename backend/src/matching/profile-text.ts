import { createHash } from 'node:crypto';
import type { Objective } from '../db/schema';

/** The profile fields that go into the two texts (system_design.md §4.6). */
export type TextSource = {
  department: string | null;
  university: string | null;
  profession: string | null;
  hobbies: string[];
  bio: string | null;
  lifeThoughts: string | null;
  objectives: Objective[];
  partnerPreferences: string | null;
};

export type ProfileTexts = { self: string; seek: string };

const OBJECTIVE_TEXT: Record<Objective, string> = {
  long_term: 'a long-term relationship',
  casual: 'something casual',
  blind_date: 'a blind date',
};

/**
 * "Who I am" and "what I want" as two short texts, one vector each (D-008). Age, gender,
 * objective filters and location are NOT trusted to the vectors: they are SQL filters and score
 * terms. Empty fields drop their sentence, so a half-filled profile doesn't embed "null".
 */
export function profileToText(p: TextSource): ProfileTexts {
  const hobbies = p.hobbies.map((h) => h.trim()).filter(Boolean).join(', ');
  const looking = p.objectives.length ? `Looking for ${p.objectives.map((o) => OBJECTIVE_TEXT[o]).join(' or ')}.` : '';

  const study =
    p.department && p.university
      ? `I study ${p.department} at ${p.university}.`
      : p.department
        ? `I study ${p.department}.`
        : p.university
          ? `I study at ${p.university}.`
          : '';
  const self = [
    study,
    p.profession && `I work as / want to be ${p.profession}.`,
    hobbies && `Hobbies: ${hobbies}.`,
    sentence(p.bio),
    p.lifeThoughts && `Thoughts on life: ${sentence(p.lifeThoughts)}`,
    looking,
  ];

  const seek = [
    p.partnerPreferences && `I want a partner who ${lowerFirst(sentence(p.partnerPreferences))}`,
    looking,
    hobbies && `Hobbies I'd love to share: ${hobbies}.`,
  ];

  return { self: join(self), seek: join(seek) };
}

/**
 * sha256 of the model and both texts: the worker skips the model when nothing that goes into
 * the vectors changed (a photo or a privacy setting doesn't re-embed), and a model switch
 * (D-009, one env var) re-embeds everyone.
 */
export function sourceHash(model: string, t: ProfileTexts): string {
  return createHash('sha256').update(`${model}\n${t.self}\n${t.seek}`).digest('hex');
}

function sentence(s: string | null): string {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  return /[.!?…]$/.test(t) ? t : `${t}.`;
}

const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

const join = (parts: (string | null | undefined | false)[]) =>
  parts
    .filter((x): x is string => Boolean(x))
    .join(' ')
    .trim();
