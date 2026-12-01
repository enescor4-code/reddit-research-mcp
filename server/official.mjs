// Tool handlers for Reddit's official API (RedditClient, OAuth or public JSON).

import { RedditError } from './reddit.mjs';
import { TIME, subredditName, parsePostId, isShareLink, clamp, oneOf, requireText } from './input.mjs';
import { num, date, truncate, indent, formatPost, formatPostList, formatComments } from './format.mjs';

function listing(data, opts) {
  const posts = (data?.data?.children ?? []).filter((c) => c.kind === 't3').map((c) => c.data);
  const after = data?.data?.after;
  return formatPostList(posts, {
    ...opts,
    footer: after ? `More results: call again with after="${after}"` : 'End of results.',
  });
}

export const officialHandlers = {
  async search_reddit(client, a) {
    const query = requireText(a.query, 'query');
    const sub = a.subreddit ? subredditName(a.subreddit) : null;
    const sort = oneOf(a.sort, ['relevance', 'top', 'new', 'hot', 'comments'], 'relevance');
    const time = oneOf(a.time, TIME, 'all');
    const data = await client.get(sub ? `/r/${sub}/search` : '/search', {
      q: query,
      restrict_sr: sub ? 'on' : undefined,
      sort,
      t: time,
      type: 'link',
      limit: clamp(a.limit, 25, 1, 100),
      after: a.after,
      include_over_18: a.include_nsfw ? 'on' : undefined,
    });
    return listing(data, {
      header: `Search "${query}"${sub ? ` in r/${sub}` : ' across Reddit'} (sort: ${sort}, time: ${time})`,
      maxBody: clamp(a.max_body_chars, 600, 0, 20000),
      includeNsfw: Boolean(a.include_nsfw),
    });
  },

  async get_subreddit_posts(client, a) {
    const sub = subredditName(a.subreddit);
    const kind = oneOf(a.listing, ['hot', 'new', 'top', 'rising', 'controversial'], 'hot');
    const time = oneOf(a.time, TIME, 'week');
    const timed = kind === 'top' || kind === 'controversial';
    const data = await client.get(`/r/${sub}/${kind}`, {
      t: timed ? time : undefined,
      limit: clamp(a.limit, 25, 1, 100),
      after: a.after,
    });
    return listing(data, {
      header: `r/${sub} — ${kind}${timed ? ` (${time})` : ''}`,
      maxBody: clamp(a.max_body_chars, 600, 0, 20000),
      includeNsfw: Boolean(a.include_nsfw),
    });
  },

  async get_post_comments(client, a) {
    let raw = String(a.post ?? '').trim();
    if (isShareLink(raw)) raw = await client.resolveShareLink(raw.startsWith('http') ? raw : `https://${raw}`);
    const id = parsePostId(raw);
    const data = await client.get(`/comments/${id}`, {
      sort: oneOf(a.sort, ['top', 'best', 'new', 'controversial', 'old', 'qa'], 'top'),
      limit: clamp(a.limit, 60, 1, 500),
      depth: clamp(a.depth, 4, 1, 10),
    });
    if (!Array.isArray(data) || !data[0]?.data?.children?.[0]) {
      throw new RedditError(`Post ${id} was not found.`, 404);
    }
    const post = data[0].data.children[0].data;
    const out = [formatPost(post, null, 20000), '', 'Comments:'];
    const counter = { n: 0 };
    formatComments(data[1]?.data?.children, 0, out, {
      maxChars: clamp(a.max_comment_chars, 800, 50, 10000),
      counter,
    });
    if (!counter.n) out.push('(no comments loaded)');
    if (counter.hidden) out.push('', `(${counter.hidden} AutoModerator or deleted/removed comments hidden)`);
    out.push('', `${counter.n} comments shown of ${num(post.num_comments)} total.`);
    return out.join('\n');
  },

  async find_subreddits(client, a) {
    const query = requireText(a.query, 'query');
    const data = await client.get('/subreddits/search', {
      q: query,
      limit: clamp(a.limit, 15, 1, 50),
      include_over_18: a.include_nsfw ? 'on' : undefined,
    });
    const subs = (data?.data?.children ?? []).map((c) => c.data).filter((s) => s && (a.include_nsfw || !s.over18));
    return formatSubredditList(subs, `Subreddits for "${query}"`);
  },

  async get_subreddit_info(client, a) {
    const sub = subredditName(a.subreddit);
    const about = (await client.get(`/r/${sub}/about`))?.data;
    if (!about || !about.display_name) throw new RedditError(`r/${sub} was not found.`, 404);
    let rules = [];
    try {
      rules = (await client.get(`/r/${sub}/about/rules`))?.rules ?? [];
    } catch {
      /* rules are optional */
    }
    return formatSubredditInfo(about, rules, about.active_user_count ?? about.accounts_active);
  },
};

export function formatSubredditList(subs, header, notes = []) {
  if (!subs.length) return [`${header} — none found.`, ...notes].join('\n');
  const out = [`${header} — ${subs.length} found`, ...notes];
  subs.forEach((s, i) => {
    out.push(
      '',
      `[${i + 1}] r/${s.display_name} · ${num(s.subscribers)} members · since ${date(s.created_utc)}${s.over18 ? ' · NSFW' : ''}${s.subreddit_type && s.subreddit_type !== 'public' ? ` · ${s.subreddit_type}` : ''}`,
    );
    const desc = truncate(s.public_description || s.title, 300);
    if (desc) out.push(indent(desc, '    '));
  });
  return out.join('\n');
}

export function formatSubredditInfo(about, rules, online, extraLines = []) {
  const stats = [`${num(about.subscribers)} members`];
  if (typeof online === 'number') stats.push(`${num(online)} online now`);
  stats.push(`created ${date(about.created_utc)}`);
  if (about.subreddit_type) stats.push(about.subreddit_type);
  if (about.over18) stats.push('NSFW');
  const out = [
    `r/${about.display_name} — ${about.title || ''}`.trim(),
    stats.join(' · '),
    ...extraLines,
    `https://www.reddit.com/r/${about.display_name}/`,
  ];
  const desc = truncate(about.public_description, 1000);
  if (desc) out.push('', desc);
  const sidebar = truncate(about.description, 1500);
  if (sidebar && sidebar !== desc) out.push('', 'Sidebar:', indent(sidebar, '    '));
  if (rules?.length) {
    out.push('', 'Rules:');
    rules.forEach((r, i) => {
      out.push(`${i + 1}. ${r.short_name}`);
      const d = truncate(r.description, 300);
      if (d) out.push(indent(d, '   '));
    });
  }
  return out.join('\n');
}
