#!/usr/bin/env node
// Builds the public website from app/: node tools/build-site.mjs [out-dir]
// A plain copy plus two things only the website has: a service worker listing
// every file, and a content security policy that lets the page talk to nothing
// but itself and GitHub's API.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = resolve(process.argv[2] || join(root, 'dist'));
if (out === resolve(root) || resolve(root).startsWith(out + sep)) throw new Error('refusing to build over the source');

export const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src 'self' blob:; connect-src 'self' https://api.github.com; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'";

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, 'app'), out, { recursive: true });

const index = join(out, 'index.html');
let page = readFileSync(index, 'utf8');
const before = page;
page = page.replace('<html lang="en">', '<html lang="en" data-site="1">')
  .replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">\n<meta name="robots" content="noindex">\n<meta name="referrer" content="no-referrer">`);
if (!page.includes('data-site') || !page.includes('Content-Security-Policy') || page === before) throw new Error('index.html changed shape; the build could not stamp it');
writeFileSync(index, page);

const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => relative(out, join(f.parentPath ?? f.path, f.name)).split(sep).join('/')).sort();
const hash = createHash('sha256');
for (const f of files) hash.update(f + '\0').update(readFileSync(join(out, f)));
const version = 'defence-' + hash.digest('hex').slice(0, 12);
const isVoice = (f) => f.startsWith('audio/');
const list = ['./', ...files.filter((f) => f !== 'index.html' && !f.endsWith('.txt') && !isVoice(f))];
writeFileSync(join(out, 'sw.js'), readFileSync(join(root, 'tools/sw.template.js'), 'utf8')
  .replace("'__VERSION__'", JSON.stringify(version)).replace('__FILES__', JSON.stringify(list)).replace('__VOICE__', JSON.stringify(Object.fromEntries(files.filter((f) => isVoice(f) && f.endsWith('.mp3')).map((f) => [f, createHash('sha256').update(readFileSync(join(out, f))).digest('hex').slice(0, 8)])))));
writeFileSync(join(out, '.nojekyll'), '');
console.log(`${version}: ${files.length} files in ${relative(process.cwd(), out) || out}`);
