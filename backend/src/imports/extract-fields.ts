// PDF autofill: turns the text of a CV (from the text layer or OCR) into profile suggestions.
// Plain rules, no AI (D-010): labelled lines ("Name: …"), known section headings
// ("Hobbies", "Career Objective", …) and patterns for email, Bangladeshi phone numbers and dates.
// Pure function: the worker calls it, the unit tests feed it text directly.

export type SuggestedFields = {
  name?: string;
  email?: string;
  phone?: string;
  dob?: string;
  department?: string;
  profession?: string;
  hobbies?: string[];
  bio?: string;
};

/** Section headings, lowercased, mapped to the field they fill. */
const HEADINGS: Record<string, keyof SuggestedFields | 'other'> = {
  name: 'name',
  'full name': 'name',
  email: 'email',
  'e-mail': 'email',
  phone: 'phone',
  mobile: 'phone',
  contact: 'phone',
  'contact no': 'phone',
  'date of birth': 'dob',
  dob: 'dob',
  birthday: 'dob',
  department: 'department',
  dept: 'department',
  profession: 'profession',
  occupation: 'profession',
  designation: 'profession',
  'current position': 'profession',
  hobbies: 'hobbies',
  interests: 'hobbies',
  'hobbies and interests': 'hobbies',
  'hobbies & interests': 'hobbies',
  'extra-curricular activities': 'hobbies',
  'about me': 'bio',
  about: 'bio',
  summary: 'bio',
  profile: 'bio',
  'career objective': 'bio',
  objective: 'bio',
  // Headings that end the section before them, but fill nothing.
  education: 'other',
  experience: 'other',
  'work experience': 'other',
  skills: 'other',
  projects: 'other',
  references: 'other',
  reference: 'other',
  languages: 'other',
  certifications: 'other',
  achievements: 'other',
  'personal information': 'other',
  'personal details': 'other',
  address: 'other',
  'present address': 'other',
  'permanent address': 'other',
  nationality: 'other',
  religion: 'other',
  gender: 'other',
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NOT_A_NAME = /\b(curriculum|vitae|resume|résumé|cv|profile|contact|address|email|phone|objective|university)\b/i;

type Line = { heading?: keyof SuggestedFields | 'other'; value: string };

/** "Hobbies: chess" → heading + value; "HOBBIES" → heading; anything else → plain text. */
function parseLine(raw: string): Line {
  // A bullet separates list items ("• Football • Photography" → "Football, Photography").
  const line = raw.replace(/\s*[•▪●◦·]\s*/g, ', ').replace(/\s+/g, ' ').replace(/^,\s*/, '').trim();
  const m = /^([A-Za-z][A-Za-z &.\-]{1,40}?)\s*[:：\-–]\s*(.*)$/.exec(line);
  if (m) {
    const key = m[1].toLowerCase().replace(/\.$/, '').trim();
    if (key in HEADINGS) return { heading: HEADINGS[key], value: m[2].trim() };
  }
  const bare = line.toLowerCase().replace(/[:.]$/, '').trim();
  if (bare in HEADINGS) return { heading: HEADINGS[bare], value: '' };
  return { value: line };
}

/** Every labelled value, plus the lines that follow a heading until the next heading. */
function sections(text: string): Map<keyof SuggestedFields, string[]> {
  const out = new Map<keyof SuggestedFields, string[]>();
  let current: keyof SuggestedFields | 'other' | null = null;
  let blank = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = parseLine(raw);
    if (line.heading) {
      current = line.heading;
      blank = 0;
      if (current !== 'other' && line.value) {
        push(out, current, line.value);
        // "Hobbies: chess, tea" is the whole answer; only a bare heading opens a block of lines.
        current = null;
      }
      continue;
    }
    if (!line.value) {
      // Two blank lines end a section (OCR text often has one between wrapped lines).
      if (++blank >= 2) current = null;
      continue;
    }
    blank = 0;
    if (current && current !== 'other') push(out, current, line.value);
  }
  return out;
}

function push(map: Map<keyof SuggestedFields, string[]>, key: keyof SuggestedFields, value: string) {
  map.set(key, [...(map.get(key) ?? []), value]);
}

/** 01712345678, +8801712345678, 01712-345678 → 01712345678. */
export function findPhone(text: string): string | undefined {
  const m = /(?:\+?88[\s-]?)?(01[3-9](?:[\s-]?\d){8})(?!\d)/.exec(text);
  return m ? m[1].replace(/\D/g, '') : undefined;
}

export function findEmail(text: string): string | undefined {
  return /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(text)?.[0].toLowerCase();
}

/** 2003-04-21, 21/04/2003, 21-04-2003, 21.04.2003, 21 April 2003, April 21, 2003 → 2003-04-21. */
export function parseDate(text: string): string | undefined {
  const t = text.replace(/(\d)(st|nd|rd|th)\b/gi, '$1');
  let y: number, m: number, d: number;
  let r = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(t);
  if (r) [y, m, d] = [+r[1], +r[2], +r[3]];
  else if ((r = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/.exec(t))) [d, m, y] = [+r[1], +r[2], +r[3]];
  else if ((r = /\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/.exec(t))) [d, m, y] = [+r[1], month(r[2]), +r[3]];
  else if ((r = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/.exec(t))) [m, d, y] = [month(r[1]), +r[2], +r[3]];
  else return undefined;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso && y >= 1950 ? iso : undefined;
}
const month = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;

/** "Rafi Ahmed": 2–4 words of letters, no CV words. */
function looksLikeName(s: string): boolean {
  const words = s.split(' ');
  return (
    words.length >= 2 &&
    words.length <= 4 &&
    s.length <= 40 &&
    /^[\p{L}][\p{L} .'-]+$/u.test(s) &&
    !NOT_A_NAME.test(s)
  );
}

const titleCase = (s: string) =>
  s === s.toUpperCase() ? s.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : s;

function department(text: string, labelled?: string): string | undefined {
  const pick = (s: string) => s.replace(/[,;(].*$/, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (labelled) return pick(labelled.replace(/^(department|dept\.?)\s+of\s+/i, ''));
  const m =
    /\b(?:department|dept\.?)\s+of\s+([A-Z][A-Za-z&\s]{2,80}?)(?:[,\n]|$|\s{2})/im.exec(text) ??
    /\bB\.?\s?Sc\.?(?:\s*\(?Engg?\.?\)?)?\s+in\s+([A-Z][A-Za-z&\s]{2,80}?)(?:[,\n(]|$)/m.exec(text) ??
    /\bB\.?A\.?\s+(?:\(Hons\.?\)\s+)?in\s+([A-Z][A-Za-z&\s]{2,80}?)(?:[,\n(]|$)/m.exec(text);
  return m ? pick(m[1]) : undefined;
}

function hobbyList(lines: string[]): string[] | undefined {
  const items = lines
    .join(', ')
    .split(/[,;|/]|\s{2,}|\band\b/)
    .map((h) => h.replace(/^[\s\-–*]+|[\s.]+$/g, '').trim())
    .filter((h) => h.length >= 2 && h.length <= 30);
  const seen = new Set<string>();
  const out = items.filter((h) => !seen.has(h.toLowerCase()) && seen.add(h.toLowerCase())).slice(0, 15);
  return out.length ? out : undefined;
}

/** Best-effort suggestions; a field is left out when nothing convincing was found. */
export function extractFields(text: string): SuggestedFields {
  const s = sections(text);
  const first = (k: keyof SuggestedFields) => s.get(k)?.[0];
  const out: SuggestedFields = {};

  const labelledName = first('name');
  const topLine = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 5)
    .find(looksLikeName);
  const name = labelledName && looksLikeName(labelledName) ? labelledName : topLine;
  if (name) out.name = titleCase(name);

  const email = findEmail(first('email') ?? '') ?? findEmail(text);
  if (email) out.email = email;
  const phone = findPhone(first('phone') ?? '') ?? findPhone(text);
  if (phone) out.phone = phone;
  const dob = parseDate(first('dob') ?? '');
  if (dob) out.dob = dob;

  const dept = department(text, first('department'));
  if (dept) out.department = dept;
  const profession = first('profession');
  if (profession) out.profession = profession.slice(0, 80);
  const hobbies = s.get('hobbies') && hobbyList(s.get('hobbies')!);
  if (hobbies) out.hobbies = hobbies;
  const bio = s.get('bio')?.join(' ').replace(/\s+/g, ' ').trim();
  if (bio && bio.length >= 10) out.bio = bio.length > 500 ? `${bio.slice(0, 497).replace(/\s+\S*$/, '')}…` : bio;
  return out;
}
