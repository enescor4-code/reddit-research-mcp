# Installation guide for AI agents

You are an AI assistant, and a user has asked you to install **Reddit Research MCP** from
`https://github.com/enescor4-code/reddit-research-mcp`. Follow these steps exactly. The whole install
takes about a minute and needs no API key, account or configuration from the user.

## What gets installed

- An MCP server named `reddit-research`, with five read-only Reddit tools: `search_reddit`, `get_subreddit_posts`,
  `get_post_comments`, `find_subreddits` and `get_subreddit_info`.
- A skill named `reddit-research`, which tells the assistant how to research Reddit and write sourced reports.
  Where the client supports skills, it is installed automatically.
- Server files go in `~/.reddit-research-mcp/`. It has zero dependencies and needs only Node.js 18 or newer.

## Requirements

1. Check Node.js with `node --version`. It must be 18 or newer.
   - If Node is missing or older, tell the user to install the LTS version from https://nodejs.org, then stop.
   - Do not install Node yourself without the user's permission.

## Install (one command, any platform)

```bash
npx -y github:enescor4-code/reddit-research-mcp install
```

The installer detects which AI clients are installed and sets each one up:

| Client | What the installer does |
|---|---|
| Claude Code | installs the plugin (MCP server + skill) with `claude plugin …`; if that fails, or if the `claude` command is not on PATH (desktop app only), it writes the MCP server into `~/.claude.json` and copies the skill into `~/.claude/skills/` |
| Claude Desktop (chat) | adds the server to `claude_desktop_config.json`, and writes `~/.reddit-research-mcp/reddit-research-skill.zip` for the skill |
| Cursor, Windsurf, VS Code, Gemini CLI | adds the server to that client's MCP config file |
| OpenAI Codex CLI | adds `[mcp_servers.reddit-research]` to `~/.codex/config.toml` |

The installer backs up every file it edits (`*.bak-reddit-research`), and it leaves alone any config file it cannot parse.

To set up only specific clients, pass `--client claude-code,cursor` (comma-separated). To preview without writing anything, pass `--dry-run`.

### If you are Claude Code and prefer the plugin commands

```bash
claude plugin marketplace add enescor4-code/reddit-research-mcp
claude plugin install reddit-research@reddit-research --scope user
```

### If `npx` cannot reach GitHub

Clone the repository and run the installer from the clone:

```bash
git clone https://github.com/enescor4-code/reddit-research-mcp
node reddit-research-mcp/server/index.mjs install
```

## Verify

```bash
node ~/.reddit-research-mcp/server/index.mjs --check
```

On Windows, use `node "%USERPROFILE%\.reddit-research-mcp\server\index.mjs" --check` in cmd, or `node "$env:USERPROFILE\.reddit-research-mcp\server\index.mjs" --check` in PowerShell.

The output must end with `CHECK OK`.

## Tell the user

1. Which clients the installer set up. Copy the ✓ lines from its output.
2. They must **restart** each AI app, or start a new session, before the tools appear.
3. Claude Desktop chat only: to add the skill, upload `~/.reddit-research-mcp/reddit-research-skill.zip` under
   **Settings → Capabilities → Skills**.
4. A prompt to try: *"What are people on r/NewTubers struggling with this month?"*

## Uninstall

```bash
npx -y github:enescor4-code/reddit-research-mcp uninstall
```
