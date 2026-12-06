import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registry, clearSamples } from '../helpers/k6-stubs/metrics.ts';
import { trackCache } from '../../k6/index.js';

const samples = (name: string) => {
  const m = registry.get(name);
  assert.ok(m, 'metric ' + name + ' registered');
  return m.samples;
};

beforeEach(() => clearSamples());

test('metrics are created at import with the documented names and types', () => {
  const types: Record<string, [string, boolean]> = {
    cdn_cache_hit_rate: ['rate', false],
    cdn_cache_unknown_rate: ['rate', false],
    cdn_cache_hits: ['counter', false],
    cdn_cache_misses: ['counter', false],
    cdn_cache_bypassed: ['counter', false],
    cdn_cache_unknown: ['counter', false],
    cdn_cache_hit_duration: ['trend', true],
    cdn_cache_miss_duration: ['trend', true],
  };
  for (const [name, [type, isTime]] of Object.entries(types)) {
    const m = registry.get(name);
    assert.ok(m, name);
    assert.equal(m.type, type, name);
    assert.equal(m.isTime, isTime, name);
  }
});

test('a hit: counter, rate true, hit duration, tags', () => {
  const r = trackCache({ status: 200, headers: { 'Cf-Cache-Status': 'HIT' }, timings: { duration: 12.5 } }, { tags: { name: 'GET /logo.png' } });
  assert.equal(r.status, 'hit');
  const tags = { name: 'GET /logo.png', cdn_provider: 'cloudflare', cache_status: 'hit', cache_layer: 'edge' };
  assert.deepEqual(samples('cdn_cache_hits'), [{ value: 1, tags }]);
  assert.deepEqual(samples('cdn_cache_hit_rate'), [{ value: 1, tags }]);
  assert.deepEqual(samples('cdn_cache_unknown_rate'), [{ value: 0, tags }]);
  assert.deepEqual(samples('cdn_cache_hit_duration'), [{ value: 12.5, tags }]);
  assert.deepEqual(samples('cdn_cache_miss_duration'), []);
});

test('a miss: rate false and miss duration; no cache_layer tag', () => {
  trackCache({ status: 200, headers: { 'X-Cache': 'Miss from cloudfront' }, timings: { duration: 80 } });
  const tags = { cdn_provider: 'cloudfront', cache_status: 'miss' };
  assert.deepEqual(samples('cdn_cache_misses'), [{ value: 1, tags }]);
  assert.deepEqual(samples('cdn_cache_hit_rate'), [{ value: 0, tags }]);
  assert.deepEqual(samples('cdn_cache_miss_duration'), [{ value: 80, tags }]);
});

test('unknown is never counted as a miss', () => {
  const r = trackCache({ status: 200, headers: { 'Content-Type': 'text/html' }, timings: { duration: 5 } });
  assert.equal(r.status, 'unknown');
  assert.equal(samples('cdn_cache_unknown').length, 1);
  assert.deepEqual(samples('cdn_cache_unknown_rate').map((s) => s.value), [1]);
  assert.deepEqual(samples('cdn_cache_hit_rate'), []);
  assert.deepEqual(samples('cdn_cache_misses'), []);
  assert.deepEqual(samples('cdn_cache_miss_duration'), []);
});

test('bypass stays out of the hit rate unless bypassAsMiss', () => {
  trackCache({ status: 200, headers: { 'cf-cache-status': 'DYNAMIC' }, timings: { duration: 5 } });
  assert.equal(samples('cdn_cache_bypassed').length, 1);
  assert.deepEqual(samples('cdn_cache_hit_rate'), []);
  trackCache({ status: 200, headers: { 'cf-cache-status': 'DYNAMIC' }, timings: { duration: 5 } }, { bypassAsMiss: true });
  assert.deepEqual(samples('cdn_cache_hit_rate').map((s) => s.value), [0]);
  assert.deepEqual(samples('cdn_cache_miss_duration'), []);
});

test('a failed request is unknown with a reason', () => {
  const r = trackCache({ status: 0, error: 'dial: i/o timeout', headers: {}, timings: { duration: 0 } });
  assert.deepEqual(r, { status: 'unknown', provider: 'none', layer: '', detail: 'request failed: dial: i/o timeout' });
  assert.equal(samples('cdn_cache_unknown').length, 1);
  assert.equal(trackCache(null).status, 'unknown');
});

test('options reach the classifier and user tags are not mutated', () => {
  const tags = { name: 'GET /' };
  const r = trackCache({ status: 200, headers: { 'x-cache': 'HIT, MISS', 'x-served-by': 'cache-a, cache-b' } }, { tags, edgeOnly: true });
  assert.equal(r.status, 'miss');
  assert.deepEqual(tags, { name: 'GET /' });
  assert.deepEqual(samples('cdn_cache_miss_duration'), [], 'no timings, no duration sample');
});
