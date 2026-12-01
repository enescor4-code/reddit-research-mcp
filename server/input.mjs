// Input validation shared by both backends.

export class InputError extends Error {}

export const TIME = ['hour', 'day', 'week', 'month', 'year', 'all'];

export function subredditName(input) {
  const raw = String(input ?? '').trim();
  const m = raw.match(/(?:reddit\.com)?\/?r\/([A-Za-z0-9_]+)/i);
  const name = (m ? m[1] : raw).replace(/^\/+|\/+$/g, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_]{1,20}$/.test(name)) {
    throw new InputError(`"${raw}" is not a valid subreddit name.`);
  }
  return name;
}

export const isShareLink = (raw) => /reddit\.com\/r\/[^/]+\/s\/[A-Za-z0-9]+/i.test(raw);

/** Extract a post ID from a URL or ID. Share links must be resolved first. */
export function parsePostId(input) {
  const raw = String(input ?? '').trim();
  const patterns = [
    /comments\/([a-z0-9]{4,12})/i,
    /redd\.it\/([a-z0-9]{4,12})/i,
    /^t3_([a-z0-9]{4,12})$/i,
    /^([a-z0-9]{4,12})$/i,
  ];
  for (const p of patterns) {
    const m = raw.match(p);
    if (m) return m[1].toLowerCase();
  }
  throw new InputError(`Could not find a post ID in "${input}". Pass a post URL or an ID like "1abcde2".`);
}

export function clamp(v, def, min, max) {
  const given = v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v));
  const n = given ? Math.trunc(Number(v)) : def;
  return Math.min(Math.max(n, min), max);
}

export function oneOf(v, allowed, def) {
  return allowed.includes(v) ? v : def;
}

export function requireText(v, field) {
  const s = String(v ?? '').trim();
  if (!s) throw new InputError(`${field} is required.`);
  return s;
}
