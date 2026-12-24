import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { REMIX } from '../src/remix.config.ts';
import { getAnteSpec, RELICS } from '../src/sim/relics.ts';

const root = new URL('../', import.meta.url);
const guide = readFileSync(new URL('REMIX.md', root), 'utf8');
// Names in running text only: the pasted code of the example makes files of its own.
const names = [...guide.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);

test('every file named in REMIX.md exists', () => {
  const isFile = /^(?:(?:src|public|tests|blender)\/[\w./-]*|[\w-]+\.(?:md|html|json|ts)|LICENSE)$/;
  // The build in dist/ and the reader's own cat are not in the repository.
  const files = names.filter((n) => isFile.test(n));
  assert.ok(files.length >= 20, `expected the guide to name its files, found ${files.length}`);
  for (const file of files) assert.ok(existsSync(new URL(file, root)), `${file} is named in REMIX.md but missing`);
});

test('every config value named in REMIX.md is in the config file', () => {
  const groups = Object.keys(REMIX).join('|');
  const paths = names.filter((n) => new RegExp(`^(?:${groups})(?:\\.\\w+)*$`).test(n));
  assert.ok(paths.length >= 40, `expected the guide to name its values, found ${paths.length}`);
  for (const path of paths) {
    let at: unknown = REMIX;
    for (const key of path.split('.')) {
      assert.ok(typeof at === 'object' && at !== null && key in at, `${path} is named in REMIX.md but not in the config`);
      at = (at as Record<string, unknown>)[key];
    }
  }
});

test('the table of values names only groups that the config has', () => {
  const from = guide.indexOf('## Change the numbers');
  const to = guide.indexOf('## Change what things are');
  assert.ok(from >= 0 && to > from, 'the two headings around the table are missing or in the wrong order');
  const rows = guide.slice(from, to).split('\n').filter((line) => line.startsWith('| `'));
  assert.ok(rows.length >= 15, `expected the table of values, found ${rows.length} rows`);
  for (const row of rows) {
    for (const [, name] of row.split('|')[1].matchAll(/`([^`]+)`/g)) {
      assert.ok(name.split('.')[0] in REMIX, `${name} is not in the config`);
    }
  }
});

test('the game plays the racks and relics of the config', () => {
  assert.ok(REMIX.levels.length >= 1, 'levels in the config needs at least one rack');
  REMIX.levels.forEach((level, i) => {
    const spec = getAnteSpec(i + 1);
    assert.equal(spec.title, level.title);
    assert.equal(spec.targetScore, level.targetScore);
    assert.equal(spec.isEndless, false);
  });
  assert.equal(getAnteSpec(REMIX.levels.length + 1).isEndless, true);
  for (const relic of RELICS) assert.equal(relic.name, REMIX.relics[relic.id].name);
});
