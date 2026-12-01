// Installer test in a throwaway home folder: install into fake client configs, then uninstall.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../server/index.mjs', import.meta.url));

test('install configures detected clients without clobbering, uninstall restores them', () => {
  const home = mkdtempSync(join(tmpdir(), 'rr-home-'));
  const appData = join(home, 'AppData');
  try {
    const desktopDir = process.platform === 'win32' ? join(appData, 'Claude')
      : process.platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Claude') : join(appData, 'Claude');
    mkdirSync(desktopDir, { recursive: true });
    const desktopCfg = join(desktopDir, 'claude_desktop_config.json');
    writeFileSync(desktopCfg, JSON.stringify({ mcpServers: { other: { command: 'x' } }, keep: 1 }));
    mkdirSync(join(home, '.cursor'));
    mkdirSync(join(home, '.codex'));
    writeFileSync(join(home, '.codex', 'config.toml'), 'model = "x"\n');

    const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: appData, XDG_CONFIG_HOME: appData, REDDIT_MCP_HOME: '' };
    const run = (...args) => spawnSync(process.execPath, [entry, ...args], { env, encoding: 'utf8' });

    const r = run('install', '--client', 'claude-desktop,cursor,codex');
    assert.equal(r.status, 0, r.stderr);
    const server = join(home, '.reddit-research-mcp', 'server', 'index.mjs');
    assert.ok(existsSync(server));
    assert.ok(existsSync(join(home, '.reddit-research-mcp', 'reddit-research-skill.zip')));

    const d = JSON.parse(readFileSync(desktopCfg, 'utf8'));
    assert.deepEqual(d.mcpServers.other, { command: 'x' });
    assert.equal(d.keep, 1);
    assert.deepEqual(d.mcpServers['reddit-research'].args, [server]);
    assert.ok(existsSync(`${desktopCfg}.bak-reddit-research`));
    assert.ok(JSON.parse(readFileSync(join(home, '.cursor', 'mcp.json'), 'utf8')).mcpServers['reddit-research']);
    assert.match(readFileSync(join(home, '.codex', 'config.toml'), 'utf8'), /\[mcp_servers\.reddit-research\]/);

    const u = run('uninstall', '--client', 'claude-desktop,cursor,codex');
    assert.equal(u.status, 0, u.stderr);
    const after = JSON.parse(readFileSync(desktopCfg, 'utf8'));
    assert.equal(after.mcpServers['reddit-research'], undefined);
    assert.deepEqual(after.mcpServers.other, { command: 'x' });
    assert.doesNotMatch(readFileSync(join(home, '.codex', 'config.toml'), 'utf8'), /reddit-research/);
    assert.ok(!existsSync(join(home, '.reddit-research-mcp')));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('install refuses unknown client names', () => {
  const r = spawnSync(process.execPath, [entry, 'install', '--client', 'notepad', '--dry-run'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown client/);
});

test('Claude Code without the claude CLI: MCP server and skill are written to its config files', () => {
  const home = mkdtempSync(join(tmpdir(), 'rr-cc-'));
  try {
    mkdirSync(join(home, '.claude'));
    const cj = join(home, '.claude.json');
    writeFileSync(cj, JSON.stringify({ numStartups: 7, mcpServers: { other: { command: 'x' } }, projects: { a: 1 } }));
    const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData'), CLAUDE_CONFIG_DIR: '', REDDIT_MCP_NO_CLAUDE_CLI: '1', REDDIT_MCP_HOME: '' };
    const run = (...args) => spawnSync(process.execPath, [entry, ...args], { env, encoding: 'utf8' });

    const r = run('install');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /claude-code: installed — MCP server in .*\.claude\.json/);
    const cfg = JSON.parse(readFileSync(cj, 'utf8'));
    assert.equal(cfg.numStartups, 7);
    assert.deepEqual(cfg.projects, { a: 1 });
    assert.deepEqual(cfg.mcpServers.other, { command: 'x' });
    assert.equal(cfg.mcpServers['reddit-research'].type, 'stdio');
    assert.deepEqual(cfg.mcpServers['reddit-research'].args, [join(home, '.reddit-research-mcp', 'server', 'index.mjs')]);
    assert.ok(existsSync(join(home, '.claude', 'skills', 'reddit-research', 'SKILL.md')));

    const u = run('uninstall');
    assert.equal(u.status, 0, u.stderr);
    const after = JSON.parse(readFileSync(cj, 'utf8'));
    assert.equal(after.mcpServers['reddit-research'], undefined);
    assert.deepEqual(after.mcpServers.other, { command: 'x' });
    assert.ok(!existsSync(join(home, '.claude', 'skills', 'reddit-research')));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
