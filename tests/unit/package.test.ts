import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as mod from '../../k6/index.js';

const read = (p: string) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

test('every runtime export of the k6 module has a declaration', () => {
  const dts = read('k6/index.d.ts') + read('k6/classify.d.ts');
  for (const name of Object.keys(mod)) {
    assert.match(dts, new RegExp(`(export declare (function|const) ${name}\\b)|(\\b${name},)|(\\b${name} \\})`), name);
  }
});

test('the k6 module imports only k6/metrics and its own file, and avoids newer syntax', () => {
  for (const file of ['k6/index.js', 'k6/classify.js']) {
    const src = read(file);
    const imports = [...src.matchAll(/(?:^|\n)(?:import|export) [^;]* from '([^']+)';/g)].map((m) => m[1]);
    for (const spec of imports) assert.ok(spec === 'k6/metrics' || spec === './classify.js', file + ' imports ' + spec);
    const code = src.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, /\brequire\(|process\.|Buffer\b|\?\?|\?\./, file);
  }
});

test('package.json publishes the k6 module only', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.files, ['k6', 'README.md', 'LICENSE']);
  assert.equal(pkg.exports['./k6'].default, './k6/index.js');
  assert.equal(pkg.exports['./k6'].types, './k6/index.d.ts');
  assert.equal(pkg.exports['.'], undefined);
  assert.equal(pkg.main, undefined);
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.license, 'MIT');
});
