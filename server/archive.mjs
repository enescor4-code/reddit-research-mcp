// No-key backend: the free Arctic Shift Reddit archive (https://github.com/ArthurHeitmann/arctic_shift).
//
// Differences from the official API, surfaced to the model in every result:
// - posts are archived within minutes, but score / num_comments are only final after ~36 hours;
// - there is no server-side ranking, so "top", "hot" etc. are computed here over a scanned window;
// - keyword search needs a subreddit, and very large subreddits can time out (we narrow the window);
// - subreddit discovery matches names by prefix, not topics.

import { RedditError } from './reddit.mjs';
import { InputError, TIME, subredditName, parsePostId, isShareLink, clamp, oneOf, requireText } from './input.mjs';
import { num, date, formatPost, formatPostList, formatComments } from './format.mjs';
import { formatSubredditList, formatSubredditInfo } from './official.mjs';

const BASE = 'https://arctic-shift.photon-reddit.com';
const TIMEOUT_MS = 45_000;
const MIN_GAP_MS = 250; // be gentle with a free, volunteer-run service
const FIELDS = 'id,title,subreddit,author,score,num_comments,created_utc,selftext,url,over_18,link_flair_text';
const WINDOW_S = { hour: 3600, day: 86400, week: 7 * 86400, month: 30 * 86400, year: 365 * 86400, all: null };
const FRESH_H = 36;
const LOCAL_SCAN_MAX = 1000; // posts scanned when keyword search must fall back to local matching

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

export class ArchiveTimeout extends RedditError {}

export class ArchiveClient {
  constructor(config, fetchImpl = globalThis.fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.last = 0;
    this.queue = Promise.resolve();
  }

  /** Requests run one at a time, even when several tool calls arrive in parallel. */
  get(path, params = {}) {
    const run = this.queue.then(() => this.request(path, params));
    this.queue = run.catch(() => {});
    return run;
  }

  async request(path, params) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const url = `${BASE}${path}?${qs}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const gap = this.last + MIN_GAP_MS - Date.now();
      if (gap > 0) await sleep(gap);
      this.last = Date.now();
      let res;
      try {
        res = await this.fetch(url, {
          headers: { 'User-Agent': this.config.userAgent, Accept: 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        if (attempt < 2) {
          await sleep(1500 * (attempt + 1));
          continue;
        }
        throw new RedditError(`Could not reach the Arctic Shift archive: ${e.message}`);
      }
      if (res.status === 429) {
        const reset = parseFloat(res.headers.get('x-ratelimit-reset')) || 5;
        if (attempt < 2 && reset <= 65) {
          await sleep(reset * 1000 + 250);
          continue;
        }
        throw new RedditError(`The archive is rate-limiting requests; try again in ${Math.ceil(reset)} s.`, 429);
      }
      let body = null;
      try {
        body = await res.json();
      } catch {
        /* not JSON */
      }
      if (body?.error) {
        if (/time/i.test(body.error)) {
          if (attempt === 0) {
            await sleep(1500); // the archive's database sometimes needs a warm-up
            continue;
          }
          throw new ArchiveTimeout(`The archive timed out on ${path}.`, 504);
        }
        throw new RedditError(`Archive error: ${body.error}`, res.status);
      }
      if (res.status >= 500 && attempt < 2) {
        await sleep(1500 * (attempt + 1));
        continue;
      }
      if (!res.ok || !body) throw new RedditError(`The archive returned HTTP ${res.status} for ${path}.`, res.status);
      return body.data;
    }
    throw new RedditError('The archive kept failing after several retries. Try again shortly.');
  }
}

// ---------- helpers ----------

function normalizePost(p) {
  return {
    ...p,
    permalink: `/r/${p.subreddit}/comments/${p.id}/`,
    is_self: !p.url || p.url.includes(`/comments/${p.id}`),
  };
}

const ageHours = (p) => (now() - p.created_utc) / 3600;

const RANKERS = {
  top: (a, b) => b.score - a.score || b.num_comments - a.num_comments,
  comments: (a, b) => b.num_comments - a.num_comments || b.score - a.score,
  controversial: (a, b) => controversy(b) - controversy(a),
  hot: (a, b) => hotness(b) - hotness(a),
  new: (a, b) => b.created_utc - a.created_utc,
};
function controversy(p) {
  return p.num_comments >= 3 ? p.num_comments / Math.max(p.score, 1) : 0;
}
function hotness(p) {
  return (Math.max(p.score, 0) + 2 * p.num_comments) / Math.pow(ageHours(p) + 2, 1.5);
}

/**
 * Page backwards through posts (newest first) until maxPosts or the window is exhausted.
 * A timeout after the first page returns what was collected (complete: false).
 */
async function collectPosts(client, params, maxPosts) {
  const posts = [];
  const seen = new Set();
  let before = params.before;
  let complete = false;
  while (posts.length < maxPosts) {
    let batch;
    try {
      batch = (await client.get('/api/posts/search', { ...params, before, limit: 100, sort: 'desc', fields: FIELDS })) ?? [];
    } catch (e) {
      if (e instanceof ArchiveTimeout && posts.length) break;
      throw e;
    }
    for (const p of batch) {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        posts.push(normalizePost(p));
      }
    }
    if (batch.length < 100) {
      complete = true;
      break;
    }
    const oldest = batch[batch.length - 1].created_utc;
    if (before !== undefined && oldest >= before) break; // no progress; avoid looping
    before = oldest;
  }
  return { posts, complete };
}

function coverageNotes(posts, complete, windowLabel, shown) {
  const notes = [];
  if (posts.length) {
    const ts = posts.map((p) => p.created_utc);
    const range = `${date(Math.min(...ts))} to ${date(Math.max(...ts))}`;
    notes.push(
      complete
        ? `Source: Arctic Shift archive. Ranked from all ${num(posts.length)} posts archived in ${windowLabel} (${range}).`
        : `Source: Arctic Shift archive. Ranked from the ${num(posts.length)} most recent posts in ${windowLabel} (${range}); older posts in that window were not scanned.`,
    );
  } else {
    notes.push('Source: Arctic Shift archive.');
  }
  if (shown.some((p) => ageHours(p) < FRESH_H)) {
    notes.push(`Note: scores and comment counts of posts newer than ~${FRESH_H} h are not final yet (often 1 / 0).`);
  }
  return notes;
}

/** Recurring AutoModerator threads (weekly megathreads) go last so they don't crowd out real discussions. */
function demoteBots(sorted) {
  return [...sorted.filter((p) => p.author !== 'AutoModerator'), ...sorted.filter((p) => p.author === 'AutoModerator')];
}

function pageOf(sorted, after, limit) {
  const m = /^offset:(\d+)$/.exec(String(after ?? ''));
  const offset = m ? Number(m[1]) : 0;
  const page = sorted.slice(offset, offset + limit);
  const next = offset + limit < sorted.length ? `offset:${offset + limit}` : null;
  return { page, next };
}

function sortTree(children, cmp) {
  if (!Array.isArray(children)) return;
  children.sort((a, b) => {
    if (a.kind !== 't1') return 1; // "more" placeholders last
    if (b.kind !== 't1') return -1;
    return cmp(a.data, b.data);
  });
  for (const c of children) {
    if (c.kind === 't1' && c.data?.replies && typeof c.data.replies === 'object') sortTree(c.data.replies.data?.children, cmp);
  }
}

const COMMENT_SORTS = {
  top: (a, b) => b.score - a.score,
  best: (a, b) => b.score - a.score,
  qa: (a, b) => b.score - a.score,
  new: (a, b) => b.created_utc - a.created_utc,
  old: (a, b) => a.created_utc - b.created_utc,
  controversial: (a, b) => replyCount(b) / Math.max(b.score, 1) - replyCount(a) / Math.max(a.score, 1),
};
function replyCount(d) {
  return d?.replies?.data?.children?.length ?? 0;
}

// ---------- handlers ----------

export const archiveHandlers = {
  async search_reddit(client, a) {
    const query = requireText(a.query, 'query');
    if (!a.subreddit) {
      throw new InputError(
        'Without Reddit API credentials, search runs on the Arctic Shift archive, which needs a subreddit. ' +
          'Use find_subreddits (or get_subreddit_info) to pick 2-5 communities, then search inside each.',
      );
    }
    const sub = subredditName(a.subreddit);
    const sort = oneOf(a.sort, ['relevance', 'top', 'new', 'hot', 'comments'], 'relevance');
    const limit = clamp(a.limit, 25, 1, 100);
    const time = oneOf(a.time, TIME, 'all');
    // Reddit-style field prefixes map onto archive parameters.
    let field = 'query';
    let text = query;
    const pm = /^(title|selftext):\s*(.+)$/i.exec(query);
    if (pm) {
      field = pm[1].toLowerCase();
      text = pm[2].replace(/^"(.*)"$/, '$1');
    }

    const after = WINDOW_S[time] ? now() - WINDOW_S[time] : undefined;
    const label = time === 'all' ? 'all time' : `the last ${time}`;
    const header = `Search "${query}" in r/${sub} (sort: ${sort}, time: ${time})`;
    const notes = [];
    // The archive's post search is plain keywords only; OR, "phrases" and -exclusions are matched locally.
    const advanced = /\sOR\s|"|(^|\s)-\S/.test(text);
    let result = null;
    if (!advanced) {
      try {
        // 1) The archive's own keyword search (fast for small and mid-size communities).
        const params = { subreddit: sub, [field]: text, after };
        result = sort === 'new' ? await newestPage(client, params, a.after, limit) : await collectPosts(client, params, 300);
        if (sort !== 'new' && !result.complete) notes.push('The archive stopped part-way through the matches (load limit); results cover the most recent ones.');
      } catch (e) {
        if (!(e instanceof ArchiveTimeout)) throw e;
      }
    }
    if (!result) {
      // 2) Scan recent posts in the window and match locally.
      const scanned = await collectPosts(client, { subreddit: sub, after }, LOCAL_SCAN_MAX);
      const match = keywordMatcher(field === 'query' ? query : text, field);
      const hits = scanned.posts.filter(match);
      const ts = scanned.posts.map((p) => p.created_utc);
      notes.push(
        (advanced
          ? 'The archive cannot run OR / "phrase" / -exclude searches itself, so '
          : `Keyword search is too heavy for r/${sub} on the archive, so `) +
          `${num(scanned.posts.length)} posts ` +
          (ts.length ? `from ${date(Math.min(...ts))} to ${date(Math.max(...ts))} ` : '') +
          `were scanned and matched locally (${num(hits.length)} matches)` +
          (scanned.complete ? '.' : `; older posts in ${label} were not scanned.`),
      );
      if (sort === 'new') {
        const { page, next } = pageOf(hits, a.after, limit);
        result = { page, next };
      } else {
        result = { posts: hits, complete: true, scannedNote: true };
      }
    }
    const maxBody = clamp(a.max_body_chars, 600, 0, 20000);
    if (sort === 'new') {
      return formatPostList(result.page, {
        header, maxBody, includeNsfw: Boolean(a.include_nsfw),
        notes: [...coverageNotes([], true, label, result.page), ...notes],
        footer: result.next ? `More results: call again with after="${result.next}"` : 'End of results.',
      });
    }
    const ranker = sort === 'comments' ? RANKERS.comments : sort === 'hot' ? RANKERS.hot : RANKERS.top;
    const sorted = demoteBots([...result.posts].sort(ranker));
    const { page, next } = pageOf(sorted, a.after, limit);
    if (sort === 'relevance') notes.push('The archive has no relevance ranking; matches are ordered by score.');
    const coverage = result.scannedNote
      ? coverageNotes([], true, label, page) // the scan note above already states coverage
      : coverageNotes(result.posts, result.complete, label, page);
    return formatPostList(page, {
      header, maxBody, includeNsfw: Boolean(a.include_nsfw),
      notes: [...coverage, ...notes],
      footer: next ? `More results: call again with after="${next}"` : 'End of results.',
    });
  },

  async get_subreddit_posts(client, a) {
    const sub = subredditName(a.subreddit);
    if (['all', 'popular'].includes(sub.toLowerCase())) {
      throw new InputError(`r/${sub} is a site-wide feed and needs Reddit API credentials. Pick specific subreddits instead.`);
    }
    const kind = oneOf(a.listing, ['hot', 'new', 'top', 'rising', 'controversial'], 'hot');
    const time = oneOf(a.time, TIME, 'week');
    const limit = clamp(a.limit, 25, 1, 100);
    const maxBody = clamp(a.max_body_chars, 600, 0, 20000);
    const includeNsfw = Boolean(a.include_nsfw);

    if (kind === 'new') {
      const r = await newestPage(client, { subreddit: sub }, a.after, limit);
      return formatPostList(r.page, {
        header: `r/${sub} — new`, maxBody, includeNsfw,
        notes: coverageNotes([], true, '', r.page),
        footer: r.next ? `More results: call again with after="${r.next}"` : 'End of results.',
      });
    }
    // hot / rising are approximations over a recent window; top / controversial use the requested window.
    const windowKey = kind === 'hot' ? null : kind === 'rising' ? 'day' : time;
    const windowS = kind === 'hot' ? 3 * 86400 : WINDOW_S[windowKey];
    const label = kind === 'hot' ? 'the last 3 days' : windowKey === 'all' ? 'all time' : `the last ${windowKey}`;
    const { posts, complete } = await collectPosts(
      client,
      { subreddit: sub, after: windowS ? now() - windowS : undefined },
      kind === 'top' || kind === 'controversial' ? 1000 : 300,
    );
    const ranker = kind === 'rising' ? RANKERS.hot : RANKERS[kind];
    const sorted = demoteBots([...posts].sort(ranker));
    const { page, next } = pageOf(sorted, a.after, limit);
    const notes = coverageNotes(posts, complete, label, page);
    if (kind === 'hot' || kind === 'rising') {
      notes.push(`"${kind}" is approximated from score, comments and age; Reddit's own ranking is not available without API credentials.`);
    }
    return formatPostList(page, {
      header: `r/${sub} — ${kind}${kind === 'top' || kind === 'controversial' ? ` (${time})` : ''}`,
      maxBody, includeNsfw, notes,
      footer: next ? `More results: call again with after="${next}"` : 'End of results.',
    });
  },

  async get_post_comments(client, a) {
    let raw = String(a.post ?? '').trim();
    if (isShareLink(raw)) raw = await resolveShareLink(client, raw);
    const id = parsePostId(raw);
    const posts = await client.get('/api/posts/ids', { ids: id });
    if (!posts?.length) {
      throw new RedditError(`Post ${id} is not in the archive (it may be brand new, removed early, or the ID is wrong).`, 404);
    }
    const post = normalizePost(posts[0]);
    const limit = clamp(a.limit, 60, 1, 500);
    const depth = clamp(a.depth, 4, 1, 10);
    const tree = await client.get('/api/comments/tree', {
      link_id: `t3_${id}`,
      limit: Math.min(Math.max(limit * 3, 100), 3000),
      start_depth: depth - 1, // the archive counts levels from 0
      start_breadth: 9999,
    });
    const sort = oneOf(a.sort, ['top', 'best', 'new', 'controversial', 'old', 'qa'], 'top');
    sortTree(tree, COMMENT_SORTS[sort]);

    const out = [formatPost(post, null, 20000)];
    out.push('', 'Source: Arctic Shift archive.');
    if (ageHours(post) < FRESH_H) out.push(`Note: this post is under ~${FRESH_H} h old; its scores are not final yet.`);
    out.push('', `Comments (sort: ${sort}):`);
    const counter = { n: 0 };
    const budget = { left: limit };
    formatComments(tree, 0, out, { maxChars: clamp(a.max_comment_chars, 800, 50, 10000), opAuthor: post.author, counter, budget });
    if (!counter.n) out.push('(no comments loaded)');
    const skipped = budget.skipped ? ` (${budget.skipped} more cut by limit=${limit})` : '';
    if (counter.hidden) out.push('', `(${counter.hidden} AutoModerator or deleted/removed comments hidden)`);
    out.push('', `${counter.n} comments shown${skipped} of ${num(post.num_comments)} total.`);
    return out.join('\n');
  },

  async find_subreddits(client, a) {
    const query = requireText(a.query, 'query');
    const limit = clamp(a.limit, 15, 1, 50);
    const words = query.toLowerCase().match(/[a-z0-9_]+/g) ?? [];
    const joined = words.join('');
    const prefixes = [...new Set([joined.length <= 30 && words.length > 1 ? joined : '', ...words.filter((w) => w.length >= 3).map((w) => w.slice(0, 30))])]
      .filter(Boolean)
      .slice(0, 5);
    if (!prefixes.length) throw new InputError('query needs at least one word of letters or digits.');
    const found = new Map();
    for (const prefix of prefixes) {
      const subs = (await client.get('/api/subreddits/search', {
        subreddit_prefix: prefix,
        limit: Math.min(limit * 2, 100),
        fields: 'display_name,public_description,subscribers,created_utc,over18',
      })) ?? [];
      for (const s of subs) if (s?.display_name && !found.has(s.display_name.toLowerCase())) found.set(s.display_name.toLowerCase(), s);
    }
    const subs = [...found.values()]
      .filter((s) => a.include_nsfw || !s.over18)
      .sort((x, y) => (y.subscribers ?? 0) - (x.subscribers ?? 0))
      .slice(0, limit);
    return formatSubredditList(subs, `Subreddits matching "${query}"`, [
      `Source: Arctic Shift archive. Matched by subreddit NAME prefix (${prefixes.map((p) => `"${p}"`).join(', ')}), not by topic: try synonyms, slang or shorter words if the obvious communities are missing. Member counts may be a few weeks old.`,
    ]);
  },

  async get_subreddit_info(client, a) {
    const sub = subredditName(a.subreddit);
    const about = (await client.get('/api/subreddits/search', { subreddit: sub }))?.[0];
    if (!about?.display_name) throw new RedditError(`r/${sub} is not in the archive (check the name).`, 404);
    let rules = [];
    try {
      rules = (await client.get('/api/subreddits/rules', { subreddits: sub }))?.[0]?.rules ?? [];
    } catch {
      /* optional */
    }
    const extra = [];
    try {
      const week = (await client.get('/api/posts/search', { subreddit: sub, after: now() - 7 * 86400, limit: 100, fields: 'id' })) ?? [];
      extra.push(`Activity: ${week.length >= 100 ? '100+' : week.length} posts in the last 7 days.`);
    } catch {
      /* optional */
    }
    const m = about._meta;
    if (m?.num_posts) extra.push(`Archived: ${num(m.num_posts)} posts, ${num(m.num_comments)} comments since ${date(m.earliest_post)}.`);
    extra.push('Source: Arctic Shift archive (member count may be a few weeks old).');
    return formatSubredditInfo(about, rules, undefined, extra);
  },
};

/**
 * Local version of the archive's keyword syntax: words are ANDed, "quoted phrases" must appear as is,
 * -word excludes, and OR separates alternatives. Matches title + body (or only the given field).
 */
export function keywordMatcher(query, field = 'query') {
  const alternatives = String(query)
    .split(/\s+OR\s+/)
    .map((alt) => {
      const need = [];
      const not = [];
      for (const m of alt.matchAll(/(-?)"([^"]+)"|(-?)(\S+)/g)) {
        const neg = m[1] || m[3];
        const term = (m[2] ?? m[4]).toLowerCase().replace(/^(title|selftext):/, '');
        if (term) (neg ? not : need).push(term);
      }
      return { need, not };
    })
    .filter((alt) => alt.need.length || alt.not.length);
  return (p) => {
    const text = field === 'title' ? p.title : field === 'selftext' ? p.selftext : `${p.title}\n${p.selftext ?? ''}`;
    const hay = String(text ?? '').toLowerCase();
    return alternatives.some((alt) => alt.need.every((t) => hay.includes(t)) && !alt.not.some((t) => hay.includes(t)));
  };
}

/** Newest-first page with a "before:<ts>" cursor. */
async function newestPage(client, params, after, limit) {
  const m = /^before:(\d+)$/.exec(String(after ?? ''));
  const batch = (await client.get('/api/posts/search', {
    ...params,
    before: m ? Number(m[1]) : undefined,
    limit,
    sort: 'desc',
    fields: FIELDS,
  })) ?? [];
  const page = batch.map(normalizePost);
  const next = batch.length === limit ? `before:${batch[batch.length - 1].created_utc}` : null;
  return { page, next };
}

async function resolveShareLink(client, raw) {
  const path = raw.replace(/^https?:\/\/(www\.)?reddit\.com/i, '').split('?')[0];
  try {
    const data = await client.get('/api/short_links', { paths: path });
    const hit = JSON.stringify(data ?? '').match(/\/comments\/[a-z0-9]+/i);
    if (hit) return hit[0];
  } catch {
    /* fall through */
  }
  throw new InputError('Could not resolve that share link. Open it in a browser and pass the full post URL instead.');
}
