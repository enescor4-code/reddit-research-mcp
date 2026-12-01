// Tool definitions and dispatch. Two backends share the same five tools:
//   official: Reddit API with OAuth credentials (or Reddit public JSON when forced without them)
//   archive:  the free Arctic Shift archive, used automatically when no credentials are set

import { RedditClient, RedditError } from "./reddit.mjs";
import { ArchiveClient, archiveHandlers } from "./archive.mjs";
import { officialHandlers } from "./official.mjs";
import { InputError, TIME } from "./input.mjs";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const limitProp = (def, max, what = "results") => ({
  type: "integer",
  minimum: 1,
  maximum: max,
  default: def,
  description: `How many ${what} to return (1-${max}).`,
});
const afterProp = {
  type: "string",
  description: "Pagination cursor: the \"after\" value printed at the end of a previous result.",
};
const nsfwProp = {
  type: "boolean",
  default: false,
  description: "Include posts marked NSFW (18+). Off by default.",
};
const bodyCharsProp = {
  type: "integer",
  minimum: 0,
  maximum: 20000,
  default: 600,
  description: "Maximum characters of each post body to include (0 = titles only).",
};

export const TOOLS = [
  {
    name: 'search_reddit',
    title: 'Search Reddit posts',
    description:
      'Search Reddit posts by keyword, across all of Reddit or inside one subreddit. Supports Reddit search ' +
      'syntax (quotes for exact phrases, OR, -exclude, title:, selftext:, author:, flair:). Use for finding ' +
      'discussions, questions, complaints and recommendations about a topic.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search terms.' },
        subreddit: { type: 'string', description: 'Optional subreddit to search in, e.g. "personalfinance".' },
        sort: { type: 'string', enum: ['relevance', 'top', 'new', 'hot', 'comments'], default: 'relevance' },
        time: { type: 'string', enum: TIME, default: 'all', description: 'Time window.' },
        limit: limitProp(25, 100, 'posts'),
        after: afterProp,
        include_nsfw: nsfwProp,
        max_body_chars: bodyCharsProp,
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'get_subreddit_posts',
    title: 'List subreddit posts',
    description:
      'List posts from a subreddit feed: hot, new, top, rising or controversial. Use "top" with a time window ' +
      'to see what a community cared about most. "all" and "popular" work as subreddit names for site-wide feeds.',
    inputSchema: {
      type: 'object',
      properties: {
        subreddit: { type: 'string', description: 'Subreddit name, e.g. "youtubers" or "r/youtubers".' },
        listing: { type: 'string', enum: ['hot', 'new', 'top', 'rising', 'controversial'], default: 'hot' },
        time: { type: 'string', enum: TIME, default: 'week', description: 'Time window (top and controversial only).' },
        limit: limitProp(25, 100, 'posts'),
        after: afterProp,
        include_nsfw: nsfwProp,
        max_body_chars: bodyCharsProp,
      },
      required: ['subreddit'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'get_post_comments',
    title: 'Read a post and its comments',
    description:
      'Get one post (full text) and its comment tree. Accepts a post URL, a share link (reddit.com/r/x/s/...), ' +
      'a redd.it link or a post ID. Use to read what people actually say in a thread.',
    inputSchema: {
      type: 'object',
      properties: {
        post: { type: 'string', description: 'Post URL or ID (e.g. "1abcde2" or "t3_1abcde2").' },
        sort: { type: 'string', enum: ['top', 'best', 'new', 'controversial', 'old', 'qa'], default: 'top' },
        limit: limitProp(60, 500, 'comments'),
        depth: { type: 'integer', minimum: 1, maximum: 10, default: 4, description: 'How many reply levels to load.' },
        max_comment_chars: {
          type: 'integer',
          minimum: 50,
          maximum: 10000,
          default: 800,
          description: 'Maximum characters per comment.',
        },
      },
      required: ['post'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'find_subreddits',
    title: 'Find subreddits',
    description:
      'Find communities about a topic, with subscriber counts and descriptions. Use first when you do not ' +
      'know which subreddits discuss a subject.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Topic, e.g. "sourdough baking".' },
        limit: limitProp(15, 50, 'subreddits'),
        include_nsfw: nsfwProp,
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'get_subreddit_info',
    title: 'Subreddit details and rules',
    description: 'Get a subreddit\'s description, size, activity, creation date and posting rules.',
    inputSchema: {
      type: 'object',
      properties: {
        subreddit: { type: 'string', description: 'Subreddit name, e.g. "Entrepreneur".' },
      },
      required: ['subreddit'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
];

const ARCHIVE_NOTES = {
  search_reddit: " NO-KEY MODE: a subreddit is required; ranking is computed from archived scores; very large subreddits may time out (the window is narrowed automatically).",
  get_subreddit_posts: " NO-KEY MODE: \"top\" is ranked from up to 500 recent posts in the window; \"hot\"/\"rising\" are approximations; \"all\"/\"popular\" are unavailable.",
  get_post_comments: " NO-KEY MODE: scores of posts/comments under ~36 h old are not final.",
  find_subreddits: " NO-KEY MODE: matches subreddit NAMES by prefix (e.g. \"youtube\" finds r/youtubers), not topics: try several short words and synonyms.",
  get_subreddit_info: "",
};

/** Tool list for a backend kind ("official" | "archive"). */
export function toolsFor(kind) {
  if (kind !== "archive") return TOOLS;
  return TOOLS.map((t) => ({ ...t, description: t.description + ARCHIVE_NOTES[t.name] }));
}

/**
 * Pick the data source. REDDIT_BACKEND / "backend": "auto" (default), "official" or "archive".
 * auto = official API when credentials exist, otherwise the Arctic Shift archive.
 */
export function createBackend(config, fetchImpl = globalThis.fetch) {
  const wanted = ["official", "archive"].includes(config.backend) ? config.backend : "auto";
  const kind = wanted === "auto" ? (config.clientId ? "official" : "archive") : wanted;
  const client = kind === "archive" ? new ArchiveClient(config, fetchImpl) : new RedditClient(config, fetchImpl);
  return { kind, client };
}

export function describeBackend(backend) {
  if (backend.kind === "archive") return "Arctic Shift archive (no Reddit API key)";
  return backend.client.authenticated ? "Reddit API (OAuth)" : "Reddit public JSON (no credentials; often blocked)";
}

/** Run a tool. Returns an MCP CallToolResult. */
export async function callTool(backend, name, args = {}) {
  const handlers = backend.kind === "archive" ? archiveHandlers : officialHandlers;
  const handler = handlers[name];
  if (!handler) {
    return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
  }
  try {
    const text = await handler(backend.client, args ?? {});
    return { content: [{ type: "text", text }] };
  } catch (e) {
    const known = e instanceof RedditError || e instanceof InputError;
    return {
      content: [{ type: "text", text: known ? e.message : `Unexpected error: ${e?.message ?? e}` }],
      isError: true,
    };
  }
}
