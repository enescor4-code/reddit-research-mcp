// Protocol test: start the real server over stdio and speak MCP JSON-RPC to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

test('MCP handshake, tools/list, tools/call and unknown method', async () => {
  const entry = fileURLToPath(new URL('../server/index.mjs', import.meta.url));
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, REDDIT_MCP_CONFIG: '/definitely/missing.json', REDDIT_CLIENT_ID: '', REDDIT_BACKEND: '' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
  });
  let next = 1;
  const request = (method, params) =>
    new Promise((resolve) => {
      const id = next++;
      pending.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  try {
    const init = await request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    });
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.equal(init.result.serverInfo.name, 'reddit-research');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const list = await request('tools/list', {});
    assert.deepEqual(
      list.result.tools.map((t) => t.name).sort(),
      ['find_subreddits', 'get_post_comments', 'get_subreddit_info', 'get_subreddit_posts', 'search_reddit'],
    );

    // Invalid input fails before any network call.
    const call = await request('tools/call', { name: 'get_subreddit_posts', arguments: { subreddit: '!!' } });
    assert.equal(call.result.isError, true);

    const unknown = await request('does/not/exist', {});
    assert.equal(unknown.error.code, -32601);

    const ping = await request('ping');
    assert.deepEqual(ping.result, {});
  } finally {
    child.kill();
  }
});
