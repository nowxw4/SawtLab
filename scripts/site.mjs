/** Makes the folder to upload: the built studio, its own source code, and the rules for the host. Uploads nothing. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const target = resolve(root, process.argv[2] ?? '../SawtLab-website');
if (existsSync(target) && !existsSync(join(target, 'sw.js'))) throw new Error(`${target} is there already, and isn't a website made by this script.`);
// Made beside the last one, which stays whole if anything here fails.
const site = `${target}.new`;
const run = (command, args, more = {}) => execFileSync(command, args, { cwd: root, stdio: ['pipe', 'pipe', 'inherit'], ...more });

run('npx', ['vite', 'build', '--outDir', site, '--emptyOutDir']);
// These belong to the original's own address, Android app and news.
for (const name of ['.well-known', 'preview.png', 'progress-wiki']) rmSync(join(site, name), { recursive: true, force: true });
// What git knows or would add: never what .gitignore keeps private.
const files = run('git', ['ls-files', '-co', '--exclude-standard']).toString().split('\n').filter((f) => f && existsSync(join(root, f)));
run('zip', ['-q', '-X', join(site, 'sawtlab-source.zip'), '-@'], { input: files.join('\n') });
copyFileSync(join(root, 'server/worker.js'), join(site, '_worker.js'));
// Everything else is the plain website, which costs no requests.
writeFileSync(join(site, '_routes.json'), JSON.stringify({ version: 1, include: ['/api/*'], exclude: [] }));
writeFileSync(join(site, '_headers'), '/*\n  X-Robots-Tag: noindex\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n');

const all = readdirSync(site, { recursive: true }).map((f) => [f, statSync(join(site, f))]).filter(([, s]) => s.isFile());
// Cloudflare Pages takes no file over 25 MiB.
const big = all.filter(([, s]) => s.size > 25 * 2 ** 20);
if (big.length) throw new Error(`Too big for the host: ${big.map(([f]) => f).join(', ')}`);
rmSync(target, { recursive: true, force: true });
renameSync(site, target);
console.log(`${target}: ${all.length} files, ${(all.reduce((sum, [, s]) => sum + s.size, 0) / 1e6).toFixed(1)} MB`);
