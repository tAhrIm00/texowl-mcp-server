// Makes texowl-mcp.mcpb, the file Claude Desktop installs with a double-click.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
fs.rmSync('build', { recursive: true, force: true });
fs.mkdirSync('build/bundle', { recursive: true });
for (const item of ['manifest.json', 'LICENSE', 'THIRD_PARTY.md', 'dist']) fs.cpSync(item, `build/bundle/${item}`, { recursive: true });
const cli = createRequire(import.meta.url).resolve('@anthropic-ai/mcpb').replace(/index\.js$/, 'cli/cli.js');
execFileSync(process.execPath, [cli, 'pack', 'build/bundle', 'build/texowl-mcp.mcpb'], { stdio: 'inherit' });
