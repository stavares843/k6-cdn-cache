import test from 'node:test';
import assert from 'node:assert/strict';
import { cdnCacheSummaryRows, cdnCacheSummaryThresholds, cdnCacheTextSummary, withCdnCacheSummary } from '../../k6/index.js';

const cfg = { routes: ['GET /a'], providers: ['cloudflare' as const] };

test('summary thresholds cover every scope and always pass', () => {
  const t = cdnCacheSummaryThresholds(cfg);
  assert.deepEqual(t['cdn_cache_hits{cdn_provider:cloudflare}'], ['count>=0']);
  assert.deepEqual(t['cdn_cache_hit_rate{name:GET /a}'], ['rate>=0']);
  assert.deepEqual(t['cdn_cache_miss_duration{name:GET /a,cdn_provider:cloudflare}'], ['max>=0']);
  assert.equal(Object.keys(t).length, 3 * 7);
  assert.deepEqual(cdnCacheSummaryThresholds(), {});
});

test('withCdnCacheSummary keeps the user thresholds and does not mutate options', () => {
  const options = { vus: 1, thresholds: { 'cdn_cache_hit_rate{name:GET /a}': ['rate>=0.9'] } };
  const out = withCdnCacheSummary(options, cfg);
  assert.equal(out.vus, 1);
  assert.deepEqual(out.thresholds['cdn_cache_hit_rate{name:GET /a}'], ['rate>=0.9', 'rate>=0']);
  assert.equal(Object.keys(options.thresholds).length, 1);
});

function m(values: Record<string, number>) {
  return { values };
}

const data = {
  metrics: {
    cdn_cache_hits: m({ count: 6 }),
    cdn_cache_misses: m({ count: 2 }),
    cdn_cache_bypassed: m({ count: 1 }),
    cdn_cache_unknown: m({ count: 1 }),
    cdn_cache_hit_rate: m({ rate: 0.75, passes: 6, fails: 2 }),
    cdn_cache_hit_duration: m({ 'p(95)': 4.2 }),
    cdn_cache_miss_duration: m({ 'p(95)': 120 }),
    'cdn_cache_hits{cdn_provider:cloudflare}': m({ count: 6 }),
    'cdn_cache_misses{cdn_provider:cloudflare}': m({ count: 0 }),
    'cdn_cache_hit_rate{cdn_provider:cloudflare}': m({ rate: 1, passes: 6, fails: 0 }),
    'cdn_cache_hits{name:GET /a}': m({ count: 0 }),
  },
};

test('rows: (all) first, empty scopes dropped, hit rate from the Rate', () => {
  const rows = cdnCacheSummaryRows(data, cfg);
  assert.deepEqual(rows, [
    { route: '(all)', provider: '(all)', requests: 10, hits: 6, misses: 2, bypassed: 1, unknown: 1, hitRate: 0.75, hitP95: 4.2, missP95: 120 },
    { route: '(all)', provider: 'cloudflare', requests: 6, hits: 6, misses: 0, bypassed: 0, unknown: 0, hitRate: 1, hitP95: null, missP95: null },
  ]);
});

test('rows: hit rate falls back to counts, null with no hits or misses', () => {
  const rows = cdnCacheSummaryRows({ metrics: { cdn_cache_hits: m({ count: 1 }), cdn_cache_misses: m({ count: 3 }) } });
  assert.equal(rows[0].hitRate, 0.25);
  assert.equal(cdnCacheSummaryRows({})[0].hitRate, null);
});

test('text table', () => {
  assert.equal(
    cdnCacheTextSummary(data, cfg),
    [
      'CDN cache (hit rate = hits / (hits + misses), durations in ms)',
      '  route  provider    requests  hit  miss  bypass  unknown  hit rate  hit p95  miss p95',
      '  (all)  (all)             10    6     2       1        1    75.00%     4.20    120.00',
      '  (all)  cloudflare         6    6     0       0        0   100.00%        -         -',
      '',
    ].join('\n')
  );
});

test('rows: no p95 for a Trend k6 reports as zeros because it had no samples', () => {
  const rows = cdnCacheSummaryRows({
    metrics: {
      cdn_cache_bypassed: m({ count: 3 }),
      cdn_cache_hit_duration: m({ 'p(95)': 0 }),
      cdn_cache_miss_duration: m({ 'p(95)': 0 }),
    },
  });
  assert.equal(rows[0].hitP95, null);
  assert.equal(rows[0].missP95, null);
});
