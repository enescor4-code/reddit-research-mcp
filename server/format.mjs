// Compact text formatting shared by both backends. Input objects use Reddit's field names.

export const num = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : '?');
export const date = (utc) => (utc ? new Date(utc * 1000).toISOString().slice(0, 10) : '?');

export function truncate(text, max) {
  const t = String(text ?? '').replace(/\n{3,}/g, '\n\n').trim();
  if (!t || max <= 0) return '';
  return t.length > max ? `${t.slice(0, max).trimEnd()}… [${num(t.length - max)} more chars]` : t;
}

export function indent(text, pad) {
  return text.split('\n').map((l) => pad + l).join('\n');
}

export function formatPost(p, i, maxBody) {
  const lines = [`${i !== null ? `[${i}] ` : ''}${p.title}`];
  const meta = [
    `r/${p.subreddit}`,
    `u/${p.author}`,
    `${num(p.score)} points${typeof p.upvote_ratio === 'number' ? ` (${Math.round(p.upvote_ratio * 100)}% upvoted)` : ''}`,
    `${num(p.num_comments)} comments`,
    date(p.created_utc),
  ];
  if (p.link_flair_text) meta.push(`flair: ${p.link_flair_text}`);
  if (p.over_18) meta.push('NSFW');
  if (p.stickied) meta.push('pinned');
  lines.push(meta.join(' · '));
  lines.push(`id: ${p.id} · https://www.reddit.com${p.permalink}`);
  if (!p.is_self && p.url && !p.url.includes(p.permalink)) lines.push(`link: ${p.url}`);
  const body = truncate(p.selftext, maxBody);
  if (body) lines.push(indent(body, '    '));
  return lines.join('\n');
}

/** posts: array of post objects. notes: extra lines printed under the header. */
export function formatPostList(posts, { header, maxBody, includeNsfw, notes = [], footer }) {
  const shown = includeNsfw ? posts : posts.filter((p) => !p.over_18);
  const hidden = posts.length - shown.length;
  let head = `${header} — ${shown.length} post${shown.length === 1 ? '' : 's'}`;
  if (hidden) head += ` (${hidden} NSFW hidden)`;
  const out = [head, ...notes];
  if (!shown.length) out.push('No posts found.');
  shown.forEach((p, i) => out.push('', formatPost(p, i + 1, maxBody)));
  out.push('', footer);
  return out.join('\n');
}

/**
 * Append a Reddit-style comment tree to `out`.
 * opts: { maxChars, opAuthor, budget: {left}, counter: {n} }
 */
export function formatComments(children, depth, out, opts) {
  for (const c of children ?? []) {
    if (c.kind === 'more') {
      const n = c.data?.count || c.data?.children?.length || 0;
      if (n) out.push(`${'  '.repeat(depth)}… ${num(n)} more repl${n === 1 ? 'y' : 'ies'} not loaded`);
      continue;
    }
    if (c.kind !== 't1') continue;
    const d = c.data;
    const kids = d.replies && typeof d.replies === 'object' ? d.replies.data?.children ?? [] : [];
    // Noise: AutoModerator boilerplate, and deleted/removed comments nobody replied to.
    const gone = ['[deleted]', '[removed]'].includes(String(d.body ?? '').trim());
    if (d.author === 'AutoModerator' || (gone && !kids.length)) {
      opts.counter.hidden = (opts.counter.hidden ?? 0) + 1;
      continue;
    }
    if (opts.budget && opts.budget.left <= 0) {
      opts.budget.skipped = (opts.budget.skipped ?? 0) + 1;
      continue;
    }
    if (opts.budget) opts.budget.left--;
    opts.counter.n++;
    const pad = '  '.repeat(depth);
    const op = d.is_submitter || (opts.opAuthor && d.author === opts.opAuthor && d.author !== '[deleted]');
    const tags = [op ? 'OP' : '', d.stickied ? 'pinned' : '', d.distinguished === 'moderator' ? 'mod' : '']
      .filter(Boolean)
      .join(', ');
    out.push(`${pad}- [${num(d.score)}] u/${d.author}${tags ? ` (${tags})` : ''} · ${date(d.created_utc)}`);
    out.push(indent(truncate(d.body, opts.maxChars) || '[empty]', `${pad}  `));
    if (d.replies && typeof d.replies === 'object') {
      formatComments(d.replies.data?.children, depth + 1, out, opts);
    }
  }
}
