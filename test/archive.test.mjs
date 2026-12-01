// Offline tests for the no-key Arctic Shift backend, with a fake fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackend, callTool, toolsFor } from '../server/tools.mjs';
import { keywordMatcher } from '../server/archive.mjs';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const nowS = Math.floor(Date.now() / 1000);
const DAY = 86400;

const post = (id, over = {}) => ({
  id, title: `Post ${id}`, subreddit: 'NewTubers', author: `user_${id}`, score: 1, num_comments: 0,
  created_utc: nowS - 5 * DAY, selftext: '', url: `https://www.reddit.com/r/NewTubers/comments/${id}/x/`, over_18: false,
  ...over,
});

function archive(route) {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(String(url));
    calls.push(u);
    return route(u);
  };
  const backend = createBackend({ clientId: '', clientSecret: '', backend: 'auto', userAgent: 'test-agent' }, fetchImpl);
  return { backend, calls };
}

test('auto backend picks the archive without credentials and official with them', () => {
  assert.equal(createBackend({ clientId: '', backend: 'auto', userAgent: 'x' }).kind, 'archive');
  assert.equal(createBackend({ clientId: 'abc', backend: 'auto', userAgent: 'x' }).kind, 'official');
  assert.equal(createBackend({ clientId: 'abc', backend: 'archive', userAgent: 'x' }).kind, 'archive');
  assert.match(toolsFor('archive').find((t) => t.name === 'search_reddit').description, /NO-KEY MODE/);
});

test('top posts are ranked locally by score and state their coverage', async () => {
  const { backend, calls } = archive(() =>
    json({ data: [post('aaa', { score: 5 }), post('bbb', { score: 90, num_comments: 12 }), post('ccc', { score: 40 })] }),
  );
  const r = await callTool(backend, 'get_subreddit_posts', { subreddit: 'r/NewTubers', listing: 'top', time: 'month', limit: 2 });
  assert.ok(!r.isError, r.content[0].text);
  const text = r.content[0].text;
  assert.ok(text.indexOf('Post bbb') < text.indexOf('Post ccc'), 'highest score first');
  assert.ok(!text.includes('Post aaa'), 'limit respected');
  assert.match(text, /Ranked from all 3 posts archived in the last month/);
  assert.match(text, /after="offset:2"/);
  assert.equal(calls[0].pathname, '/api/posts/search');
  assert.equal(calls[0].searchParams.get('subreddit'), 'NewTubers');
  assert.ok(Number(calls[0].searchParams.get('after')) <= nowS - 29 * DAY);
});

test('search falls back to scanning and matching locally when the archive times out', async () => {
  const { backend, calls } = archive((u) => {
    if (u.searchParams.has('query')) return json({ data: null, error: 'Timeout. Maybe slow down a bit' }, 422);
    return json({ data: [post('t1', { title: 'My thumbnail tips', score: 20 }), post('t2', { title: 'Audio help' })] });
  });
  const r = await callTool(backend, 'search_reddit', { query: 'thumbnail', subreddit: 'NewTubers', time: 'month' });
  assert.ok(!r.isError, r.content[0].text);
  const text = r.content[0].text;
  assert.match(text, /My thumbnail tips/);
  assert.ok(!text.includes('Audio help'));
  assert.match(text, /scanned and matched locally \(1 matches\)/);
  assert.equal(calls.filter((u) => u.searchParams.has('query')).length, 2, 'one retry before falling back');
});

test('search without a subreddit explains what to do', async () => {
  const { backend } = archive(() => json({ data: [] }));
  const r = await callTool(backend, 'search_reddit', { query: 'thumbnail' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /needs a subreddit/);
});

test('comments come back sorted by score with OP marked', async () => {
  const { backend } = archive((u) => {
    if (u.pathname === '/api/posts/ids') return json({ data: [post('pqrs1', { author: 'op', score: 300, num_comments: 3 })] });
    return json({
      data: [
        { kind: 't1', data: { id: 'c1', author: 'low', score: 2, body: 'meh', created_utc: nowS - DAY, replies: '' } },
        { kind: 't1', data: { id: 'c2', author: 'high', score: 50, body: 'great answer', created_utc: nowS - DAY,
          replies: { kind: 'Listing', data: { children: [
            { kind: 't1', data: { id: 'c3', author: 'op', score: 9, body: 'thanks', created_utc: nowS - DAY, replies: '' } },
          ] } } } },
        { kind: 'more', data: { count: 4, children: ['x'] } },
      ],
    });
  });
  const r = await callTool(backend, 'get_post_comments', { post: 't3_pqrs1', limit: 10 });
  assert.ok(!r.isError, r.content[0].text);
  const text = r.content[0].text;
  assert.ok(text.indexOf('u/high') < text.indexOf('u/low'), 'sorted by score');
  assert.match(text, /  - \[9\] u\/op \(OP\)/);
  assert.match(text, /4 more replies not loaded/);
});

test('find_subreddits merges name-prefix matches and sorts by size', async () => {
  const { backend, calls } = archive((u) => {
    const p = u.searchParams.get('subreddit_prefix');
    if (p === 'youtube') return json({ data: [{ display_name: 'youtube', subscribers: 3_000_000, created_utc: 1 }, { display_name: 'youtubers', subscribers: 350_000, created_utc: 1 }] });
    if (p === 'growth') return json({ data: [{ display_name: 'growthhacking', subscribers: 90_000, created_utc: 1 }, { display_name: 'nsfwgrowth', subscribers: 9_000_000, over18: true, created_utc: 1 }] });
    return json({ data: [] });
  });
  const r = await callTool(backend, 'find_subreddits', { query: 'YouTube growth' });
  const text = r.content[0].text;
  assert.ok(!r.isError, text);
  assert.ok(text.indexOf('r/youtube ') < text.indexOf('r/youtubers') && text.indexOf('r/youtubers') < text.indexOf('r/growthhacking'));
  assert.ok(!text.includes('nsfwgrowth'));
  assert.deepEqual(calls.map((u) => u.searchParams.get('subreddit_prefix')), ['youtubegrowth', 'youtube', 'growth']);
});

test('keywordMatcher handles phrases, exclusions and OR', () => {
  const p = (title, selftext = '') => ({ title, selftext });
  assert.equal(keywordMatcher('thumbnail')(p('Rate my Thumbnails')), true);
  assert.equal(keywordMatcher('"first 1000" -shorts')(p('My first 1000 views')), true);
  assert.equal(keywordMatcher('"first 1000" -shorts')(p('My first 1000 views', 'on shorts')), false);
  assert.equal(keywordMatcher('sponsor OR brand deal')(p('Got my first brand deal')), true);
  assert.equal(keywordMatcher('thumbnail', 'title')(p('Audio', 'thumbnail in body')), false);
});

test('OR / phrase / -exclude searches are matched locally, never sent to the archive', async () => {
  const { backend, calls } = archive(() =>
    json({ data: [post('m1', { title: 'How do I get views', score: 3 }), post('m2', { title: 'Any tips for audio' }), post('m3', { title: 'My setup' })] }),
  );
  const r = await callTool(backend, 'search_reddit', { query: '"how do i" OR "any tips"', subreddit: 'NewTubers' });
  const text = r.content[0].text;
  assert.ok(!r.isError, text);
  assert.match(text, /How do I get views/);
  assert.match(text, /Any tips for audio/);
  assert.ok(!text.includes('My setup'));
  assert.match(text, /cannot run OR/);
  assert.ok(!calls.some((u) => u.searchParams.has('query')), 'no server-side query for advanced syntax');
});

test('parallel tool calls are sent to the archive one at a time', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const { backend } = archive(async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 20));
    inFlight--;
    return json({ data: [post('par1')] });
  });
  await Promise.all([
    callTool(backend, 'get_subreddit_posts', { subreddit: 'NewTubers', listing: 'new' }),
    callTool(backend, 'get_subreddit_posts', { subreddit: 'youtubers', listing: 'new' }),
    callTool(backend, 'get_subreddit_posts', { subreddit: 'SmallYoutubers', listing: 'new' }),
  ]);
  assert.equal(maxInFlight, 1);
});

test('AutoModerator and deleted leaf comments are hidden and counted', async () => {
  const { backend } = archive((u) => {
    if (u.pathname === '/api/posts/ids') return json({ data: [post('noise1', { num_comments: 3 })] });
    return json({
      data: [
        { kind: 't1', data: { id: 'a', author: 'AutoModerator', score: 1, body: 'Rules reminder', created_utc: nowS, replies: '' } },
        { kind: 't1', data: { id: 'b', author: '[deleted]', score: 1, body: '[removed]', created_utc: nowS, replies: '' } },
        { kind: 't1', data: { id: 'c', author: 'real', score: 4, body: 'useful', created_utc: nowS, replies: '' } },
      ],
    });
  });
  const r = await callTool(backend, 'get_post_comments', { post: 'noise1' });
  const text = r.content[0].text;
  assert.ok(!text.includes('Rules reminder') && !text.includes('[removed]'));
  assert.match(text, /u\/real/);
  assert.match(text, /\(2 AutoModerator or deleted\/removed comments hidden\)/);
});

test('AutoModerator megathreads are ranked after real posts', async () => {
  const { backend } = archive(() =>
    json({ data: [post('bot1', { author: 'AutoModerator', title: 'Weekly thread', num_comments: 500 }), post('real1', { title: 'Real talk', num_comments: 40 })] }),
  );
  const r = await callTool(backend, 'get_subreddit_posts', { subreddit: 'NewTubers', listing: 'top', time: 'week' });
  const text = r.content[0].text;
  assert.ok(text.indexOf('Real talk') < text.indexOf('Weekly thread'));
});
