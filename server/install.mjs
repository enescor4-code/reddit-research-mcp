// One-command installer: sets up the MCP server (and the skill where possible) in every AI client found.
//
//   npx -y github:enescor4-code/reddit-research-mcp install
//   node server/index.mjs install [--client claude-code,cursor,...] [--dry-run]
//   node server/index.mjs uninstall
//
// Zero dependencies. Never touches a config file it cannot parse; backs up every file it edits.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const REPO = 'enescor4-code/reddit-research-mcp';
const NAME = 'reddit-research';
const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const home = () => homedir();
const appData = () =>
  platform() === 'win32'
    ? process.env.APPDATA || join(home(), 'AppData', 'Roaming')
    : platform() === 'darwin'
      ? join(home(), 'Library', 'Application Support')
      : process.env.XDG_CONFIG_HOME || join(home(), '.config');

export const installDir = () => process.env.REDDIT_MCP_HOME || join(home(), '.reddit-research-mcp');
const serverPath = () => join(installDir(), 'server', 'index.mjs');

/** Clients configured through a JSON file. `detect` is the folder whose existence means "installed". */
function jsonClients() {
  const entry = { command: process.execPath, args: [serverPath()] };
  return [
    {
      id: 'claude-desktop', label: 'Claude Desktop (chat)',
      detect: join(appData(), 'Claude'), file: join(appData(), 'Claude', 'claude_desktop_config.json'),
      key: 'mcpServers', entry,
    },
    { id: 'cursor', label: 'Cursor', detect: join(home(), '.cursor'), file: join(home(), '.cursor', 'mcp.json'), key: 'mcpServers', entry },
    {
      id: 'windsurf', label: 'Windsurf',
      detect: join(home(), '.codeium', 'windsurf'), file: join(home(), '.codeium', 'windsurf', 'mcp_config.json'),
      key: 'mcpServers', entry,
    },
    {
      id: 'vscode', label: 'VS Code',
      detect: join(appData(), 'Code', 'User'), file: join(appData(), 'Code', 'User', 'mcp.json'),
      key: 'servers', entry: { type: 'stdio', ...entry },
    },
    { id: 'gemini', label: 'Gemini CLI', detect: join(home(), '.gemini'), file: join(home(), '.gemini', 'settings.json'), key: 'mcpServers', entry },
  ];
}

const codex = () => ({ id: 'codex', label: 'OpenAI Codex CLI', detect: join(home(), '.codex'), file: join(home(), '.codex', 'config.toml') });

export const CLIENT_IDS = ['claude-code', ...jsonClients().map((c) => c.id), 'codex'];

// ---------- helpers ----------

function parseArgs(argv) {
  const opts = { dryRun: false, clients: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--client' || a === '--clients') opts.clients = String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a.startsWith('--client=')) opts.clients = a.slice(9).split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (opts.clients) {
    const bad = opts.clients.filter((c) => c !== 'all' && !CLIENT_IDS.includes(c));
    if (bad.length) throw new Error(`Unknown client(s): ${bad.join(', ')}. Known: ${CLIENT_IDS.join(', ')}`);
    if (opts.clients.includes('all')) opts.clients = null;
  }
  return opts;
}

const wanted = (opts, id) => !opts.clients || opts.clients.includes(id);
const explicit = (opts, id) => Boolean(opts.clients?.includes(id));

function run(cmd, args) {
  // Windows needs a shell to find .cmd/.ps1 shims such as `claude`.
  const win = platform() === 'win32';
  const r = spawnSync(win ? `${cmd} ${args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ')}` : cmd, win ? [] : args, {
    encoding: 'utf8',
    shell: win,
    timeout: 180_000,
  });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function readJson(file) {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
  if (!text.trim()) return {};
  return JSON.parse(text); // throws on comments/invalid JSON: we then leave the file alone
}

function writeJson(file, data, dryRun) {
  if (dryRun) return;
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file) && !existsSync(`${file}.bak-reddit-research`)) copyFileSync(file, `${file}.bak-reddit-research`);
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

// Minimal ZIP writer (deflate) for the skill upload file used by Claude Desktop / claude.ai.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const comp = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10); central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---------- steps ----------

function copyFiles(dryRun) {
  const dest = installDir();
  if (dryRun) return dest;
  const same = join(PKG_ROOT).toLowerCase() === join(dest).toLowerCase();
  if (!same) {
    mkdirSync(dest, { recursive: true });
    for (const item of ['server', 'skills', 'package.json', 'LICENSE', 'README.md', 'README.tr.md', 'config.example.json']) {
      const src = join(PKG_ROOT, item);
      if (existsSync(src)) cpSync(src, join(dest, item), { recursive: true, force: true });
    }
  }
  const skill = readFileSync(join(dest, 'skills', NAME, 'SKILL.md'));
  writeFileSync(join(dest, 'reddit-research-skill.zip'), makeZip([{ name: `${NAME}/SKILL.md`, data: skill }]));
  return dest;
}

// Claude Code keeps user settings in ~/.claude/ and user-scope MCP servers in ~/.claude.json
// (both under $CLAUDE_CONFIG_DIR when that is set).
const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(home(), '.claude');
const claudeJson = () => join(process.env.CLAUDE_CONFIG_DIR || home(), '.claude.json');
const claudeCli = () => !process.env.REDDIT_MCP_NO_CLAUDE_CLI && run('claude', ['--version']).ok;

function copySkillForClaudeCode() {
  const skillDir = join(claudeDir(), 'skills', NAME);
  mkdirSync(skillDir, { recursive: true });
  copyFileSync(join(installDir(), 'skills', NAME, 'SKILL.md'), join(skillDir, 'SKILL.md'));
  return skillDir;
}

/** No `claude` command (e.g. only the desktop app is installed): write the config files directly. */
function installClaudeCodeByFile(opts, report, why) {
  const file = claudeJson();
  let cfg;
  try {
    cfg = readJson(file);
  } catch (e) {
    return report.push(['claude-code', 'FAILED', `could not parse ${file} (${e.message})`]);
  }
  if (opts.dryRun) return report.push(['claude-code', 'would install', `MCP server in ${file} + skill in ${join(claudeDir(), 'skills', NAME)}`]);
  cfg.mcpServers = { ...(cfg.mcpServers ?? {}), [NAME]: { type: 'stdio', command: process.execPath, args: [serverPath()], env: {} } };
  writeJson(file, cfg, false);
  const skillDir = copySkillForClaudeCode();
  report.push(['claude-code', 'installed', `MCP server in ${file} + skill in ${skillDir}${why ? ` (${why})` : ''} (restart Claude Code / start a new session)`]);
}

function installClaudeCode(opts, report) {
  if (!wanted(opts, 'claude-code')) return;
  const cli = claudeCli();
  const present = cli || existsSync(claudeDir()) || existsSync(claudeJson());
  if (!present) {
    if (explicit(opts, 'claude-code')) installClaudeCodeByFile(opts, report, 'Claude Code not detected; configured anyway');
    return;
  }
  if (!cli) return installClaudeCodeByFile(opts, report, '`claude` command not on PATH, so the config files were edited directly');
  if (opts.dryRun) return report.push(['claude-code', 'would install', 'plugin (MCP + skill) from GitHub']);
  // Preferred: the plugin (MCP + skill, updatable with `claude plugin update`).
  const add = run('claude', ['plugin', 'marketplace', 'add', REPO]);
  const inst = run('claude', ['plugin', 'install', `${NAME}@${NAME}`, '--scope', 'user']);
  if (inst.ok || /already installed/i.test(inst.out)) {
    return report.push(['claude-code', 'installed', 'plugin with MCP server + skill (restart Claude Code / start a new session)']);
  }
  const why = `plugin install failed: ${(add.ok ? inst.out : add.out).split('\n').pop()}`;
  // Fallback 1: `claude mcp add` + skill folder.
  run('claude', ['mcp', 'remove', NAME, '--scope', 'user']);
  const mcp = run('claude', ['mcp', 'add', '--scope', 'user', NAME, '--', process.execPath, serverPath()]);
  if (mcp.ok) {
    const skillDir = copySkillForClaudeCode();
    return report.push(['claude-code', 'installed', `MCP server + skill in ${skillDir} (${why})`]);
  }
  // Fallback 2: edit the config files directly.
  installClaudeCodeByFile(opts, report, why);
}

function installJsonClients(opts, report) {
  for (const c of jsonClients()) {
    if (!wanted(opts, c.id)) continue;
    if (!existsSync(c.detect) && !explicit(opts, c.id)) continue;
    let cfg;
    try {
      cfg = readJson(c.file);
    } catch (e) {
      report.push([c.id, 'skipped', `could not parse ${c.file} (${e.message}); add the server by hand`]);
      continue;
    }
    cfg[c.key] = { ...(cfg[c.key] ?? {}), [NAME]: c.entry };
    writeJson(c.file, cfg, opts.dryRun);
    const extra = c.id === 'claude-desktop' ? `; for the skill, upload ${join(installDir(), 'reddit-research-skill.zip')} in Settings > Capabilities > Skills` : '';
    report.push([c.id, opts.dryRun ? 'would configure' : 'configured', `${c.file}${extra} (restart ${c.label})`]);
  }
}

function installCodex(opts, report) {
  const c = codex();
  if (!wanted(opts, c.id) || (!existsSync(c.detect) && !explicit(opts, c.id))) return;
  const current = existsSync(c.file) ? readFileSync(c.file, 'utf8') : '';
  if (current.includes(`[mcp_servers.${NAME}]`)) return report.push([c.id, 'already configured', c.file]);
  const block = `\n[mcp_servers.${NAME}]\ncommand = '${process.execPath}'\nargs = ['${serverPath()}']\n`;
  if (!opts.dryRun) {
    mkdirSync(dirname(c.file), { recursive: true });
    if (current) copyFileSync(c.file, `${c.file}.bak-reddit-research`);
    writeFileSync(c.file, current + block);
  }
  report.push([c.id, opts.dryRun ? 'would configure' : 'configured', c.file]);
}

// ---------- entry points ----------

export async function install(argv = []) {
  const opts = parseArgs(argv);
  const [major] = process.versions.node.split('.').map(Number);
  if (major < 18) throw new Error(`Node.js 18 or newer is required (found ${process.versions.node}).`);
  const report = [];
  const dest = copyFiles(opts.dryRun);
  installClaudeCode(opts, report);
  installJsonClients(opts, report);
  installCodex(opts, report);

  console.log(`\nReddit Research MCP — ${opts.dryRun ? 'dry run (nothing written)' : 'installed'}`);
  console.log(`Server files: ${dest}`);
  if (!report.length) {
    console.log('\nNo supported AI client was found. Add this MCP server to your client by hand:');
    console.log(`  command: ${process.execPath}\n  args:    ${serverPath()}`);
  }
  for (const [id, status, detail] of report) console.log(`  ${status === 'FAILED' ? '✗' : '✓'} ${id}: ${status} — ${detail}`);
  console.log('\nNo API key is needed: the server reads the free Arctic Shift Reddit archive.');
  console.log('Optional Reddit API keys go in ~/.reddit-mcp.json (see README). Restart your AI app to load the tools.');
  return report;
}

export async function uninstall(argv = []) {
  const opts = parseArgs(argv);
  const report = [];
  if (wanted(opts, 'claude-code')) {
    let removed = false;
    if (claudeCli()) {
      const p = run('claude', ['plugin', 'uninstall', `${NAME}@${NAME}`, '--scope', 'user']);
      run('claude', ['plugin', 'marketplace', 'remove', NAME]);
      const m = run('claude', ['mcp', 'remove', NAME, '--scope', 'user']);
      removed = p.ok || m.ok;
    }
    try {
      const cfg = readJson(claudeJson());
      if (cfg.mcpServers?.[NAME]) {
        delete cfg.mcpServers[NAME];
        writeJson(claudeJson(), cfg, false);
        removed = true;
      }
    } catch {
      report.push(['claude-code', 'skipped', `could not parse ${claudeJson()}`]);
    }
    const skillDir = join(claudeDir(), 'skills', NAME);
    if (existsSync(join(skillDir, 'SKILL.md'))) {
      rmSync(skillDir, { recursive: true, force: true });
      removed = true;
    }
    if (removed) report.push(['claude-code', 'removed', '']);
  }
  for (const c of jsonClients()) {
    if (!wanted(opts, c.id) || !existsSync(c.file)) continue;
    try {
      const cfg = readJson(c.file);
      if (cfg[c.key]?.[NAME]) {
        delete cfg[c.key][NAME];
        writeJson(c.file, cfg, false);
        report.push([c.id, 'removed', c.file]);
      }
    } catch {
      report.push([c.id, 'skipped', `could not parse ${c.file}`]);
    }
  }
  const cx = codex();
  if (wanted(opts, 'codex') && existsSync(cx.file)) {
    const text = readFileSync(cx.file, 'utf8');
    const cleaned = text.replace(new RegExp(`\\n?\\[mcp_servers\\.${NAME}\\]\\n(?:(?!\\[)[^\\n]*\\n?)*`), '\n');
    if (cleaned !== text) {
      writeFileSync(cx.file, cleaned);
      report.push(['codex', 'removed', cx.file]);
    }
  }
  if (existsSync(installDir()) && join(PKG_ROOT).toLowerCase() !== join(installDir()).toLowerCase()) {
    rmSync(installDir(), { recursive: true, force: true });
  }
  console.log('\nReddit Research MCP — uninstalled');
  for (const [id, status, detail] of report) console.log(`  ✓ ${id}: ${status}${detail ? ` — ${detail}` : ''}`);
  return report;
}
