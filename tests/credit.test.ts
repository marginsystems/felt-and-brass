import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file: string): string => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('the title screen credits Mergestorm and links to it', () => {
  const html = read('index.html');
  const title = html.slice(html.indexOf('id="title-overlay"'), html.indexOf('id="hud"'));
  const link = /<a id="maker"([^>]*)>([\s\S]*?)<\/a>/.exec(title);
  assert.ok(link, 'the link #maker is missing from the title screen in index.html');
  assert.equal(link[2].replace(/<[^>]+>/g, '').trim(), 'Built by Mergestorm');
  assert.ok(link[1].includes('href="https://mergestorm.ai/?utm_source=felt-and-brass&amp;utm_medium=game&amp;utm_campaign=built-by"'));
  assert.ok(link[1].includes('target="_blank"') && link[1].includes('rel="noopener"'));
});

test('the credit opens through the arcade and leaves with the title screen', () => {
  assert.match(read('src/main.ts'), /OWA\?\.open\?\.\(maker\.href\)/);
  assert.match(read('src/style.css'), /\.overlay-screen\.hidden \.maker \{ visibility: hidden; \}/);
});
