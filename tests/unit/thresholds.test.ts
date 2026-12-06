import test from 'node:test';
import assert from 'node:assert/strict';
import { cdnCacheThresholds, mergeThresholds, THRESHOLD_PRESETS } from '../../k6/index.js';

test('presets', () => {
  assert.deepEqual(cdnCacheThresholds('static-assets'), {
    cdn_cache_hit_rate: ['rate>=0.95'],
    cdn_cache_unknown_rate: ['rate<=0.01'],
  });
  assert.deepEqual(cdnCacheThresholds('observe'), { cdn_cache_unknown_rate: ['rate<=0.05'] });
  assert.deepEqual(Object.keys(THRESHOLD_PRESETS).sort(), ['api', 'observe', 'pages', 'static-assets']);
});

test('overrides, routes, providers and abortOnFail', () => {
  const t = cdnCacheThresholds('pages', {
    minHitRate: 0.7,
    routes: { 'GET /assets/:file': 0.99 },
    providers: { cloudflare: 0.9 },
    abortOnFail: true,
    delayAbortEval: '30s',
  });
  const abort = (expr: string) => ({ threshold: expr, abortOnFail: true, delayAbortEval: '30s' });
  assert.deepEqual(t, {
    cdn_cache_hit_rate: [abort('rate>=0.7')],
    'cdn_cache_hit_rate{name:GET /assets/:file}': [abort('rate>=0.99')],
    'cdn_cache_hit_rate{cdn_provider:cloudflare}': [abort('rate>=0.9')],
    cdn_cache_unknown_rate: ['rate<=0.05'],
  });
});

test('a custom route tag and a plain config', () => {
  assert.deepEqual(cdnCacheThresholds({ minHitRate: 0.1 + 0.2, routes: { home: 0.5 }, routeTag: 'route' }), {
    cdn_cache_hit_rate: ['rate>=0.3'],
    'cdn_cache_hit_rate{route:home}': ['rate>=0.5'],
  });
});

test('bad input throws a descriptive error', () => {
  assert.throws(() => cdnCacheThresholds('nope' as 'api'), /unknown preset "nope"/);
  assert.throws(() => cdnCacheThresholds({ minHitRate: 95 }), /minHitRate must be a number from 0 to 1/);
  assert.throws(() => cdnCacheThresholds({ maxUnknownRate: -1 }), /maxUnknownRate/);
  assert.throws(() => cdnCacheThresholds({ routes: { 'a,b': 0.5 } }), /cannot contain/);
});

test('mergeThresholds concatenates without mutating', () => {
  const a = { x: ['rate>=0.5'] };
  const b = { x: ['rate>=0'], y: ['count>=0'] };
  assert.deepEqual(mergeThresholds(a, undefined, b), { x: ['rate>=0.5', 'rate>=0'], y: ['count>=0'] });
  assert.deepEqual(a, { x: ['rate>=0.5'] });
});
