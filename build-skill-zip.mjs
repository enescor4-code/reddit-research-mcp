// Writes dist/reddit-research-skill.zip (the skill upload file for Claude Desktop / claude.ai).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { makeZip } from './server/install.mjs';
mkdirSync('dist', { recursive: true });
writeFileSync('dist/reddit-research-skill.zip', makeZip([{ name: 'reddit-research/SKILL.md', data: readFileSync('skills/reddit-research/SKILL.md') }]));
console.log('dist/reddit-research-skill.zip written');
