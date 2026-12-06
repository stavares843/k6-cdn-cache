import test from 'node:test';
import assert from 'node:assert/strict';
import { getHeader, parseCacheStatus } from '../../k6/classify.js';

test('parseCacheStatus: names, booleans, numbers, strings', () => {
  assert.deepEqual(parseCacheStatus('"CDN Company Here"; hit; ttl=545; key="a, b"; collapsed=?0; detail=MEMORY'), [
    { cache: 'CDN Company Here', hit: true, fwd: '', params: { hit: true, ttl: 545, key: 'a, b', collapsed: false, detail: 'MEMORY' } },
  ]);
  assert.deepEqual(parseCacheStatus('ExampleCache; fwd=URI-MISS; fwd-status=304; stored'), [
    { cache: 'ExampleCache', hit: false, fwd: 'uri-miss', params: { fwd: 'URI-MISS', 'fwd-status': 304, stored: true } },
  ]);
});

test('parseCacheStatus: escaped quotes, first parameter wins, hit=?0', () => {
  const [e] = parseCacheStatus('"a \\"b\\""; ttl=1; TTL=2; hit=?0');
  assert.equal(e.cache, 'a "b"');
  assert.equal(e.params.ttl, 1);
  assert.equal(e.hit, false);
});

test('parseCacheStatus: malformed members are skipped, the rest kept', () => {
  const got = parseCacheStatus('"unterminated; hit');
  assert.deepEqual(got, []);
  const two = parseCacheStatus('Good; hit, Bad junk, Other; fwd=miss');
  assert.deepEqual(two.map((e) => e.cache), ['Good', 'Other']);
  assert.deepEqual(parseCacheStatus(''), []);
  assert.deepEqual(parseCacheStatus(null), []);
  assert.deepEqual(parseCacheStatus(', ,'), []);
});

test('parseCacheStatus: header lines as an array', () => {
  assert.deepEqual(parseCacheStatus(['A; hit', 'B; fwd=miss']).map((e) => e.cache), ['A', 'B']);
});

test('getHeader: case-insensitive, arrays joined with ", "', () => {
  assert.equal(getHeader({ 'X-Cache': 'HIT' }, 'x-cache'), 'HIT');
  assert.equal(getHeader({ 'cache-status': ['A; hit', 'B; hit'] }, 'Cache-Status'), 'A; hit, B; hit');
  assert.equal(getHeader({}, 'x-cache'), undefined);
  assert.equal(getHeader(undefined, 'x-cache'), undefined);
});
