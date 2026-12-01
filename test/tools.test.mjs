// Offline tests: a fake fetch stands in for Reddit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RedditClient, loadConfig } from '../server/reddit.mjs';
import { callTool, TOOLS } from '../server/tools.mjs';

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const post = (over = {}) => ({
  kind: 't3',
  data: {
    id: 'abc123', title: 'How do I grow my channel?', subreddit: 'youtubers', author: 'alice',
    score: 1234, upvote_ratio: 0.95, num_comments: 321, created_utc: 1764460800,
    permalink: '/r/youtubers/comments/abc123/how_do_i/', url: 'https://www.reddit.com/r/youtubers/comments/abc123/how_do_i/',
    is_self: true, selftext: 'Body text here', over_18: false, ...over,
  },
});

function fakeReddit(routes) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    if (String(url).includes('/api/v1/access_token')) return json({ access_token: 'tok', expires_in: 3600 });
    for (const [pattern, handler] of routes) if (pattern.test(String(url))) return handler(String(url), opts);
    return json({ message: 'Not Found' }, 404);
  };
  const config = { clientId: 'id', clientSecret: 'secret', userAgent: 'test-agent', configPath: 'x' };
  return { client: { kind: 'official', client: new RedditClient(config, fetchImpl) }, calls };
}

test('every tool has a schema and read-only annotation', () => {
  assert.equal(TOOLS.length, 5);
  for (const t of TOOLS) {
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.annotations.readOnlyHint, true);
  }
});

test('search_reddit formats posts, hides NSFW and prints the cursor', async () => {
  const { client, calls } = fakeReddit([
    [/\/r\/youtubers\/search/, () => json({ data: { after: 't3_next', children: [post(), post({ id: 'nsfw1', over_18: true })] } })],
  ]);
  const r = await callTool(client, 'search_reddit', { query: 'grow channel', subreddit: 'r/youtubers', sort: 'top', time: 'month' });
  assert.ok(!r.isError, r.content[0].text);
  const text = r.content[0].text;
  assert.match(text, /How do I grow my channel\?/);
  assert.match(text, /1,234 points \(95% upvoted\)/);
  assert.match(text, /1 NSFW hidden/);
  assert.match(text, /after="t3_next"/);
  const api = calls.find((c) => c.url.includes('/search'));
  assert.ok(api.url.startsWith('https://oauth.reddit.com/r/youtubers/search?'));
  assert.match(api.url, /restrict_sr=on/);
  assert.equal(api.opts.headers.Authorization, 'Bearer tok');
  assert.equal(api.opts.headers['User-Agent'], 'test-agent');
});

test('get_post_comments accepts a URL and renders the comment tree', async () => {
  const { client, calls } = fakeReddit([
    [/\/comments\/abc123/, () => json([
      { data: { children: [post()] } },
      { data: { children: [
        { kind: 't1', data: { author: 'bob', score: 50, depth: 0, body: 'Post consistently.', created_utc: 1764460800,
          replies: { data: { children: [
            { kind: 't1', data: { author: 'alice', is_submitter: true, score: 5, depth: 1, body: 'Thanks!', created_utc: 1764460900, replies: '' } },
          ] } } } },
        { kind: 'more', data: { count: 12, depth: 0, children: [] } },
      ] } },
    ])],
  ]);
  const r = await callTool(client, 'get_post_comments', { post: 'https://www.reddit.com/r/youtubers/comments/abc123/how_do_i/' });
  assert.ok(!r.isError, r.content[0].text);
  const text = r.content[0].text;
  assert.match(text, /- \[50\] u\/bob/);
  assert.match(text, /  - \[5\] u\/alice \(OP\)/);
  assert.match(text, /12 more replies not loaded/);
  assert.match(text, /2 comments shown of 321 total/);
  assert.ok(calls.some((c) => c.url.includes('/comments/abc123?')));
});

test('bad inputs return friendly errors, not crashes', async () => {
  const { client } = fakeReddit([]);
  const a = await callTool(client, 'get_subreddit_posts', { subreddit: 'not a sub!' });
  assert.equal(a.isError, true);
  assert.match(a.content[0].text, /not a valid subreddit/);
  const b = await callTool(client, 'get_post_comments', { post: 'https://example.com/nothing' });
  assert.equal(b.isError, true);
  const c = await callTool(client, 'get_subreddit_info', { subreddit: 'doesnotexist' });
  assert.equal(c.isError, true);
  assert.match(c.content[0].text, /404/);
});

test('retries once after a 429 and refreshes an expired token on 401', async () => {
  let hits = 0;
  const { client, calls } = fakeReddit([
    [/\/r\/test\/hot/, () => {
      hits++;
      if (hits === 1) return json({}, 401);
      if (hits === 2) return json({}, 429, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '0' });
      return json({ data: { after: null, children: [post()] } });
    }],
  ]);
  const r = await callTool(client, 'get_subreddit_posts', { subreddit: 'test' });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(hits, 3);
  assert.equal(calls.filter((c) => c.url.includes('access_token')).length, 2);
});

test('official backend without credentials explains a 403', async () => {
  const fetchImpl = async () => new Response('<html>blocked</html>', { status: 403 });
  const client = { kind: 'official', client: new RedditClient({ clientId: '', clientSecret: '', userAgent: 'ua', configPath: '~/.reddit-mcp.json' }, fetchImpl) };
  const r = await callTool(client, 'find_subreddits', { query: 'baking' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /REDDIT_CLIENT_ID/);
});

test('loadConfig prefers env vars and ignores unfilled ${placeholders}', () => {
  const cfg = loadConfig({
    REDDIT_MCP_CONFIG: '/definitely/missing.json',
    REDDIT_CLIENT_ID: 'abc',
    REDDIT_CLIENT_SECRET: '${user_config.client_secret}',
    REDDIT_USERNAME: 'u/someone',
  });
  assert.equal(cfg.clientId, 'abc');
  assert.equal(cfg.clientSecret, '');
  assert.match(cfg.userAgent, /\(by \/u\/someone\)$/);
  assert.equal(cfg.fileError, '');
});
