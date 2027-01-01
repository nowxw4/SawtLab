/** The pages next to the studio: what they say has to be what the code does. */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { KEEP_DAYS } from '../src/ui/song.ts';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const words = (html: string) => html.replace(/<!--[^]*?-->|<style>[^]*?<\/style>|<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const privacy = read('public/privacy.html'), terms = read('public/terms.html'), shell = read('index.html');

it('the privacy page says what is stored, and where', () => {
  const text = words(privacy);
  expect(text).toContain(`stays under Deleted songs for ${KEEP_DAYS} days`);
  expect(read('src/ui/home/Home.tsx')).toContain('Deleted songs');
  // Whoever fills these in has to write down who then stores what.
  const set = read('.env.production').split(/\r?\n/).filter((x) => /^\w+=./.test(x));
  expect(set).toEqual([]);
  for (const part of ['Your name, your email address and your songs', 'Cloudflare', 'You stay signed in for 90 days', 'It counts for 15 minutes']) expect(text).toContain(part);
  expect(read('server/worker.js')).toContain('SIGNED_IN = 90 * DAY, PAUSE = 15 * MINUTE');
});

it('the pages load nothing from elsewhere, and say where the source is', () => {
  for (const page of [privacy, terms, read('public/404.html')]) {
    expect(page).toContain("default-src 'none'");
    expect(page).not.toMatch(/<script|<img|<iframe|(?:<link rel="(?:stylesheet|icon)" href=|src=)"https?:/);
  }
  expect(privacy).toContain('id="contact"');
  expect(terms).toContain('./privacy.html#contact');
  for (const from of [terms, read('src/ui/online/bits.tsx')]) expect(from).toContain('./sawtlab-source.zip');
});

it('the page speaks for SawtLab, and sends nobody to the studio it was made from', () => {
  expect(shell).not.toMatch(/openlabanda/i);
  const manifest = JSON.parse(read('public/manifest.webmanifest')) as { name: string; icons: { src: string; sizes: string }[] };
  expect(manifest.name).toBe('SawtLab');
  for (const { src, sizes } of manifest.icons) {
    const png = readFileSync(new URL(`../public/${src}`, import.meta.url));
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(sizes);
  }
});

it('a browser that can\'t run the studio is told so', () => {
  const code = /<script>([^]*?)<\/script>/.exec(shell)![1]!;
  const look = (change: object = {}, newer = true, blocked = false) => {
    const node = (tag: string) => ({ tag, style: {}, kids: [] as unknown[], setAttribute() {}, appendChild(x: unknown) { this.kids.push(x); }, ...(tag === 'script' && newer ? { noModule: false } : {}) });
    const root = node('div');
    const page: Record<string, unknown> = { document: { createElement: node, createTextNode: (x: string) => x, getElementById: () => root, body: node('body') }, location: { protocol: 'http:', href: 'http://studio.test/#x' }, indexedDB: {}, localStorage: {}, AudioWorkletNode() {}, isSecureContext: true, ...change };
    page.window = page;
    // As a browser does it that blocks what sites store.
    if (blocked) Object.defineProperty(page, 'localStorage', { get() { throw new Error('SecurityError'); } });
    runInNewContext(code, page);
    return JSON.stringify(root.kids);
  };
  expect(look()).toBe('[]');
  for (const it of [look({ indexedDB: undefined }), look({ AudioWorkletNode: undefined }), look({}, false), look({}, true, true), look({ Function: () => { throw new SyntaxError('static'); } })]) expect(it).toContain("doesn't work in this browser");
  expect(look({ AudioWorkletNode: undefined, isSecureContext: false })).toContain('https://studio.test/#x');
  // Only words that a browser of 2015 reads too.
  expect(code).not.toMatch(/=>|`|\b(?:const|let)\b|\?\.|catch \{/);
  expect(read('src/main.tsx')).toContain('if (!root.firstChild)');
  expect(shell).toContain('<noscript>');
});
