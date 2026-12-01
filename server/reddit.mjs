// Reddit API client: app-only OAuth, rate-limit aware, zero dependencies (Node 18+).

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

const OAUTH_BASE = 'https://oauth.reddit.com';
const PUBLIC_BASE = 'https://www.reddit.com';
const TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RATE_WAIT_S = 90;

export class RedditError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'RedditError';
    this.status = status;
  }
}

/** A value counts as set only if it is non-empty and not an unfilled ${placeholder}. */
function usable(v) {
  return typeof v === 'string' && v.trim() !== '' && !v.trim().startsWith('${') ? v.trim() : '';
}

/**
 * Settings come from environment variables first, then from a JSON file
 * (REDDIT_MCP_CONFIG, default ~/.reddit-mcp.json).
 */
export function loadConfig(env = process.env) {
  const path = usable(env.REDDIT_MCP_CONFIG) || join(homedir(), '.reddit-mcp.json');
  let file = {};
  let fileError = '';
  try {
    file = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') fileError = `Could not read ${path}: ${e.message}`;
  }
  const pick = (envKey, fileKey) => usable(env[envKey]) || usable(file[fileKey]);
  const username = pick('REDDIT_USERNAME', 'reddit_username').replace(/^\/?u\//i, '');
  return {
    clientId: pick('REDDIT_CLIENT_ID', 'client_id'),
    clientSecret: pick('REDDIT_CLIENT_SECRET', 'client_secret'),
    backend: pick('REDDIT_BACKEND', 'backend').toLowerCase() || 'auto',
    userAgent:
      pick('REDDIT_USER_AGENT', 'user_agent') ||
      `node:reddit-research-mcp:v${VERSION} (by /u/${username || 'reddit-research-mcp'})`,
    configPath: path,
    fileError,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class RedditClient {
  constructor(config = loadConfig(), fetchImpl = globalThis.fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.token = null;
    this.tokenExpires = 0;
    this.remaining = null;
    this.resetAt = 0;
  }

  get authenticated() {
    return Boolean(this.config.clientId);
  }

  async getToken() {
    if (this.token && Date.now() < this.tokenExpires - 60_000) return this.token;
    const { clientId, clientSecret, userAgent } = this.config;
    // With a secret: confidential app ("script"/"web"). Without: "installed app".
    const body = clientSecret
      ? new URLSearchParams({ grant_type: 'client_credentials' })
      : new URLSearchParams({
          grant_type: 'https://oauth.reddit.com/grants/installed_client',
          device_id: 'DO_NOT_TRACK_THIS_DEVICE',
        });
    let res;
    try {
      res = await this.fetch(TOKEN_URL, {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'),
          'User-Agent': userAgent,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      throw new RedditError(`Could not reach Reddit to sign in: ${e.message}`);
    }
    let data = {};
    try {
      data = await res.json();
    } catch {
      /* non-JSON body */
    }
    if (!res.ok || !data.access_token) {
      throw new RedditError(
        `Reddit rejected the app credentials (HTTP ${res.status}${data.error ? `, ${data.error}` : ''}). ` +
          'Check client_id / client_secret, and that the app type matches (a secret is needed for "script" and "web" apps, none for "installed app").',
        res.status,
      );
    }
    this.token = data.access_token;
    this.tokenExpires = Date.now() + (Number(data.expires_in) || 3600) * 1000;
    return this.token;
  }

  updateBudget(headers) {
    const remaining = parseFloat(headers.get('x-ratelimit-remaining'));
    const reset = parseFloat(headers.get('x-ratelimit-reset'));
    if (!Number.isNaN(remaining)) this.remaining = remaining;
    if (!Number.isNaN(reset)) this.resetAt = Date.now() + reset * 1000;
  }

  async waitForBudget() {
    if (this.remaining === null || this.remaining >= 1) return;
    const waitMs = this.resetAt - Date.now();
    if (waitMs <= 0) return;
    if (waitMs > MAX_RATE_WAIT_S * 1000) {
      throw new RedditError(
        `Reddit rate limit reached; it resets in ${Math.ceil(waitMs / 1000)} s. Try again later.`,
        429,
      );
    }
    await sleep(waitMs + 250);
    this.remaining = null;
  }

  /** GET a Reddit API path such as "/r/python/top". Returns parsed JSON. */
  async get(path, params = {}) {
    const qs = new URLSearchParams({ raw_json: '1' });
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const url = this.authenticated
      ? `${OAUTH_BASE}${path}?${qs}`
      : `${PUBLIC_BASE}${path}.json?${qs}`;

    for (let attempt = 0; attempt < 3; attempt++) {
      await this.waitForBudget();
      const headers = { 'User-Agent': this.config.userAgent, Accept: 'application/json' };
      if (this.authenticated) headers.Authorization = `Bearer ${await this.getToken()}`;

      let res;
      try {
        res = await this.fetch(url, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      } catch (e) {
        if (attempt < 2) {
          await sleep(1000 * (attempt + 1));
          continue;
        }
        throw new RedditError(`Network error talking to Reddit: ${e.message}`);
      }
      this.updateBudget(res.headers);

      if (res.status === 401 && this.authenticated && attempt === 0) {
        this.token = null; // token expired or revoked: get a new one once
        continue;
      }
      if (res.status === 429 && attempt < 2) {
        const waitS = Math.min(Math.max((this.resetAt - Date.now()) / 1000, 2 ** attempt * 2), MAX_RATE_WAIT_S);
        await sleep(waitS * 1000);
        continue;
      }
      if (res.status >= 500 && attempt < 2) {
        await sleep(1500 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw this.explain(res.status, path);

      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        throw this.explain(res.status === 200 ? 403 : res.status, path);
      }
    }
    throw new RedditError('Reddit kept failing after several retries. Try again shortly.');
  }

  explain(status, path) {
    if (status === 403 && !this.authenticated) {
      return new RedditError(
        'Reddit blocked the request (HTTP 403). Reddit blocks most unauthenticated access, so this server ' +
          'needs a free Reddit API app: set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET (or create ' +
          `${this.config.configPath}). See the README "Setup" section.`,
        403,
      );
    }
    if (status === 403) {
      return new RedditError(`Access denied for ${path} (HTTP 403): the community may be private, quarantined or banned.`, 403);
    }
    if (status === 404) {
      return new RedditError(`Not found: ${path} (HTTP 404). Check the subreddit name or post ID.`, 404);
    }
    if (status === 429) {
      return new RedditError('Reddit rate limit reached (HTTP 429). Wait a minute and try again.', 429);
    }
    return new RedditError(`Reddit returned HTTP ${status} for ${path}.`, status);
  }

  /** Follow a reddit.com/r/x/s/<code> share link to the real post URL. */
  async resolveShareLink(url) {
    try {
      const res = await this.fetch(url, {
        method: 'HEAD',
        redirect: 'follow',
        headers: { 'User-Agent': this.config.userAgent },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return res.url || url;
    } catch {
      return url;
    }
  }
}
