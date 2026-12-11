// University email rule (D-006): an email is accepted when its domain, or a parent of it,
// is one of a university's domains in the `universities` table. So student.example.edu
// and g.example.ac.bd match example.edu and example.ac.bd.

/** Lower-cased domain after the last "@", or null if the address has none. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? domain : null;
}

/**
 * The domain and every parent with at least two labels, longest first:
 * "cse.student.uni.ac.bd" → ["cse.student.uni.ac.bd", "student.uni.ac.bd", "uni.ac.bd", "ac.bd"].
 * The query then asks: does any university list one of these? (`domains && $candidates`)
 * Bare public suffixes like "ac.bd" never match, because no university lists them.
 */
export function domainCandidates(email: string): string[] {
  const domain = emailDomain(email);
  if (!domain) return [];
  const labels = domain.split('.');
  const out: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) out.push(labels.slice(i).join('.'));
  return out;
}

/** Free email providers: never a university, so "request my university" makes no sense for them. */
const WEBMAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com',
  'yandex.com', 'zoho.com',
]);

export function isWebmail(domain: string | null): boolean {
  return domain !== null && WEBMAIL.has(domain);
}
