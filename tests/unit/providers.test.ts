// Header samples are taken from each provider's documentation (links in the README).
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyCache } from '../../k6/classify.js';
import type { CacheResult, ClassifyOptions, HeaderBag } from '../../k6/classify.js';

function check(headers: HeaderBag, expected: Partial<CacheResult>, options?: ClassifyOptions) {
  const got = classifyCache(headers, options);
  const picked: Partial<CacheResult> = {};
  for (const k of Object.keys(expected) as (keyof CacheResult)[]) (picked as Record<string, unknown>)[k] = got[k];
  assert.deepEqual(picked, expected, JSON.stringify(headers));
}

test('Cloudflare cf-cache-status: every documented value', () => {
  const table: [string, string][] = [
    ['HIT', 'hit'],
    ['STALE', 'hit'],
    ['UPDATING', 'hit'],
    ['REVALIDATED', 'hit'],
    ['MISS', 'miss'],
    ['EXPIRED', 'miss'],
    ['BYPASS', 'bypass'],
    ['DYNAMIC', 'bypass'],
    ['NONE', 'bypass'],
    ['UNKNOWN', 'bypass'],
  ];
  for (const [value, status] of table) {
    check({ 'cf-cache-status': value, 'cf-ray': '8f1c2b3a4d5e6f70-AMS', server: 'cloudflare' }, { status: status as CacheResult['status'], provider: 'cloudflare', detail: value });
  }
});

test('Cloudflare: lowercase header name and value, unrecognised value is unknown', () => {
  check({ 'CF-Cache-Status': 'hit' }, { status: 'hit', provider: 'cloudflare', layer: 'edge' });
  check({ 'cf-cache-status': 'SOMETHING-NEW' }, { status: 'unknown', provider: 'cloudflare', detail: 'SOMETHING-NEW' });
});

test('Fastly x-cache: single node', () => {
  check({ 'x-cache': 'HIT', 'x-cache-hits': '1', 'x-served-by': 'cache-ams21080-AMS' }, { status: 'hit', provider: 'fastly', layer: 'edge', detail: 'HIT' });
  check({ 'x-cache': 'MISS', 'x-cache-hits': '0', 'x-served-by': 'cache-ams21080-AMS' }, { status: 'miss', provider: 'fastly', detail: 'MISS' });
});

test('Fastly x-cache with shielding: shield first, edge last', () => {
  const servedBy = 'cache-jfk1041-JFK, cache-ord1720-ORD';
  check({ 'x-cache': 'HIT, HIT', 'x-cache-hits': '1, 7', 'x-served-by': servedBy }, { status: 'hit', layer: 'edge', detail: 'HIT,HIT' });
  check({ 'x-cache': 'MISS, HIT', 'x-cache-hits': '0, 1', 'x-served-by': servedBy }, { status: 'hit', layer: 'edge' });
  check({ 'x-cache': 'HIT, MISS', 'x-cache-hits': '1, 0', 'x-served-by': servedBy }, { status: 'hit', provider: 'fastly', layer: 'shield', detail: 'HIT,MISS' });
  check({ 'x-cache': 'MISS, MISS', 'x-cache-hits': '0, 0', 'x-served-by': servedBy }, { status: 'miss', layer: '' });
});

test('Fastly: edgeOnly turns a shield hit into a miss', () => {
  check({ 'x-cache': 'HIT, MISS', 'x-served-by': 'cache-jfk1041-JFK, cache-ord1720-ORD' }, { status: 'miss' }, { edgeOnly: true });
  check({ 'x-cache-hits': '3, 0', 'x-served-by': 'cache-jfk1041-JFK, cache-ord1720-ORD' }, { status: 'miss' }, { edgeOnly: true });
});

test('Fastly: HIT- states and x-cache-hits as a fallback', () => {
  check({ 'x-cache': 'HIT-STALE', 'x-served-by': 'cache-lhr7300-LHR' }, { status: 'hit', provider: 'fastly' });
  check({ 'x-cache-hits': '1, 6', 'x-served-by': 'cache-jfk1041-JFK, cache-ord1720-ORD' }, { status: 'hit', provider: 'fastly', layer: 'edge', detail: 'hits=1,6' });
  check({ 'x-cache-hits': '4, 0', 'x-served-by': 'cache-jfk1041-JFK, cache-ord1720-ORD' }, { status: 'hit', layer: 'shield' });
  check({ 'x-cache-hits': '0' }, { status: 'miss', provider: 'fastly' });
});

test('plain x-cache without Fastly hints is reported as provider x-cache', () => {
  check({ 'x-cache': 'HIT', via: '1.1 varnish' }, { status: 'hit', provider: 'x-cache' });
  check({ 'x-cache': 'MISS' }, { status: 'miss', provider: 'x-cache' });
  check({ 'x-cache': 'PASS' }, { status: 'bypass', provider: 'x-cache' });
});

test('Akamai x-cache: every documented TCP_ code', () => {
  const host = ' from a23-45-67-89.deploy.akamaitechnologies.com (AkamaiGHost/22.2.1.1-48195375) (-)';
  const table: [string, string][] = [
    ['TCP_HIT', 'hit'],
    ['TCP_MEM_HIT', 'hit'],
    ['TCP_IMS_HIT', 'hit'],
    ['TCP_REFRESH_HIT', 'hit'],
    ['TCP_REFRESH_FAIL_HIT', 'hit'],
    ['TCP_NEGATIVE_HIT', 'hit'],
    ['TCP_MISS', 'miss'],
    ['TCP_REFRESH_MISS', 'miss'],
  ];
  for (const [code, status] of table) {
    check({ 'x-cache': code + host, 'x-check-cacheable': 'YES' }, { status: status as CacheResult['status'], provider: 'akamai', detail: code });
  }
});

test('Akamai: parent hit, not cacheable, unknown codes', () => {
  const edge = 'TCP_MISS from a23-45-67-89.deploy.akamaitechnologies.com (AkamaiGHost/22.2.1.1-48195375) (-)';
  const parent = 'TCP_HIT from a184-51-1-2.deploy.akamaitechnologies.com (AkamaiGHost/22.2.1.1-48195375) (-)';
  check({ 'x-cache': edge, 'x-cache-remote': parent }, { status: 'hit', layer: 'shield', detail: 'TCP_MISS,TCP_HIT' });
  check({ 'x-cache': edge, 'x-cache-remote': parent }, { status: 'miss' }, { edgeOnly: true });
  check({ 'x-cache': edge, 'x-check-cacheable': 'NO' }, { status: 'bypass', detail: 'TCP_MISS;cacheable=NO' });
  check({ 'x-cache': 'TCP_DENIED from a23-45-67-89.deploy.akamaitechnologies.com' }, { status: 'unknown', provider: 'akamai', detail: 'TCP_DENIED' });
  check({ 'x-check-cacheable': 'YES' }, { status: 'unknown', provider: 'akamai', detail: 'cacheable=YES' }, { provider: 'akamai' });
});

test('Akamai: a lone x-check-cacheable does not win auto-detection', () => {
  check({ 'x-check-cacheable': 'YES', 'cache-status': 'ExampleCache; hit' }, { status: 'hit', provider: 'cache-status' });
  check({ 'x-check-cacheable': 'YES' }, { status: 'unknown', provider: 'none' });
});

test('CloudFront x-cache: Hit, RefreshHit, Miss and generated responses', () => {
  const extra = { via: '1.1 0123456789abcdef.cloudfront.net (CloudFront)', 'x-amz-cf-pop': 'AMS58-P4', 'x-amz-cf-id': 'SOX4xwn4XV6Q4rgb7XiVGOHms_BGlTAC4KyHmureZmBNrjGdRLiNIQ==' };
  check({ 'x-cache': 'Hit from cloudfront', ...extra }, { status: 'hit', provider: 'cloudfront', layer: 'edge', detail: 'Hit' });
  check({ 'x-cache': 'RefreshHit from cloudfront', ...extra }, { status: 'hit', provider: 'cloudfront', detail: 'RefreshHit' });
  check({ 'x-cache': 'Miss from cloudfront', ...extra }, { status: 'miss', provider: 'cloudfront' });
  check({ 'x-cache': 'Error from cloudfront', ...extra }, { status: 'bypass', provider: 'cloudfront', detail: 'Error' });
  check({ 'x-cache': 'LimitExceeded from cloudfront' }, { status: 'bypass', provider: 'cloudfront' });
  check({ 'x-cache': 'FunctionGeneratedResponse from cloudfront' }, { status: 'bypass', provider: 'cloudfront' });
  for (const kind of ['Redirect', 'CapacityExceeded', 'LambdaExecutionError', 'LambdaGeneratedResponse']) {
    check({ 'x-cache': kind + ' from cloudfront', ...extra }, { status: 'bypass', provider: 'cloudfront', detail: kind });
  }
  check({ 'x-cache': 'OriginShieldHit from cloudfront', ...extra }, { status: 'hit', provider: 'cloudfront', layer: 'shield', detail: 'OriginShieldHit' });
  check({ 'x-cache': 'Teleported from cloudfront' }, { status: 'unknown', provider: 'cloudfront', detail: 'Teleported' });
});

test('Vercel x-vercel-cache: every documented value', () => {
  const table: [string, string][] = [
    ['HIT', 'hit'],
    ['STALE', 'hit'],
    ['PRERENDER', 'hit'],
    ['MISS', 'miss'],
    ['REVALIDATED', 'miss'],
    ['BYPASS', 'bypass'],
  ];
  for (const [value, status] of table) {
    check({ 'x-vercel-cache': value, 'x-vercel-id': 'fra1::iad1::abcde-1733400000000-0123456789ab', server: 'Vercel' }, { status: status as CacheResult['status'], provider: 'vercel', detail: value });
  }
});

test('Netlify Cache-Status: documented edge and durable examples', () => {
  check({ 'cache-status': '"Netlify Edge"; hit' }, { status: 'hit', provider: 'netlify', layer: 'edge' });
  check({ 'cache-status': '"Netlify Edge"; fwd=miss' }, { status: 'miss', provider: 'netlify' });
  check({ 'cache-status': '"Netlify Edge"; fwd=stale' }, { status: 'miss', provider: 'netlify' });
  check({ 'cache-status': '"Netlify Edge"; fwd=vary-miss' }, { status: 'miss', provider: 'netlify' });
  check({ 'cache-status': '"Netlify Edge"; fwd=partial' }, { status: 'miss', provider: 'netlify' });
  check({ 'cache-status': '"Netlify Edge"; hit; fwd=stale' }, { status: 'hit', provider: 'netlify', layer: 'edge' });
  // two header lines, as k6 delivers them
  check({ 'cache-status': ['"Netlify Edge"; fwd=miss', '"Netlify Durable"; hit; ttl=1234'] }, { status: 'hit', provider: 'netlify', layer: 'shield' });
  check({ 'cache-status': '"Netlify Edge"; fwd=miss, "Netlify Durable"; fwd=uri-miss; stored=true; ttl=3600' }, { status: 'miss', provider: 'netlify' });
  check({ 'cache-status': '"Netlify Edge"; fwd=miss, "Netlify Durable"; hit; ttl=-600; stored=true' }, { status: 'miss', provider: 'netlify' }, { edgeOnly: true });
});

test('RFC 9211 Cache-Status: the examples from the RFC', () => {
  check({ 'cache-status': 'ExampleCache; hit' }, { status: 'hit', provider: 'cache-status', layer: 'edge' });
  check({ 'cache-status': 'ExampleCache; hit; ttl=376' }, { status: 'hit' });
  check({ 'cache-status': 'ExampleCache; hit; ttl=-412' }, { status: 'hit' });
  check({ 'cache-status': 'ExampleCache; fwd=uri-miss' }, { status: 'miss', detail: 'ExampleCache:fwd=uri-miss' });
  check({ 'cache-status': 'ExampleCache; fwd=stale; fwd-status=304' }, { status: 'miss' });
  check({ 'cache-status': 'ExampleCache; fwd=uri-miss; collapsed' }, { status: 'miss' });
  check({ 'cache-status': 'ExampleCache; fwd=uri-miss; collapsed=?0' }, { status: 'miss' });
  check({ 'cache-status': 'ExampleCache; fwd=vary-miss' }, { status: 'miss', detail: 'ExampleCache:fwd=vary-miss' });
  check({ 'cache-status': 'ExampleCache; fwd=partial' }, { status: 'miss', detail: 'ExampleCache:fwd=partial' });
  check({ 'cache-status': 'ExampleCache; hit; detail=MEMORY' }, { status: 'hit' });
  check({ 'cache-status': 'OriginCache; hit; ttl=1100, "CDN Company Here"; hit; ttl=545' }, { status: 'hit', layer: 'edge' });
});

test('RFC 9211: layers and forward reasons', () => {
  check({ 'cache-status': 'OriginCache; hit; ttl=1100, "CDN Company Here"; fwd=uri-miss' }, { status: 'hit', layer: 'shield' });
  check({ 'cache-status': 'OriginCache; hit; ttl=1100, "CDN Company Here"; fwd=uri-miss' }, { status: 'miss' }, { edgeOnly: true });
  check({ 'cache-status': 'ExampleCache; fwd=bypass' }, { status: 'bypass' });
  check({ 'cache-status': 'ExampleCache; fwd=method' }, { status: 'bypass' });
  check({ 'cache-status': 'ExampleCache; fwd=request' }, { status: 'bypass' });
  check({ 'cache-status': 'ExampleCache; ttl=10' }, { status: 'unknown', provider: 'cache-status' });
});

test('Age fallback, and nothing at all', () => {
  check({ age: '120' }, { status: 'hit', provider: 'age', detail: 'age>0' });
  check({ age: '0' }, { status: 'unknown', provider: 'none' });
  check({ age: '120' }, { status: 'unknown', provider: 'none' }, { useAge: false });
  check({ 'content-type': 'text/html' }, { status: 'unknown', provider: 'none', detail: '' });
  check({}, { status: 'unknown', provider: 'none' });
  check(null, { status: 'unknown', provider: 'none' });
  check({ 'x-cache': 'cached-ish' }, { status: 'unknown', provider: 'x-cache', detail: 'cached-ish' });
});

test('detection order: the client-facing CDN wins', () => {
  check({ 'cf-cache-status': 'MISS', 'x-vercel-cache': 'HIT' }, { provider: 'cloudflare', status: 'miss' });
  check({ 'x-vercel-cache': 'HIT', age: '30' }, { provider: 'vercel' });
  check({ 'x-cache': 'Miss from cloudfront', age: '30' }, { provider: 'cloudfront', status: 'miss' });
  check({ 'x-cache': 'HIT', 'cache-status': 'ExampleCache; fwd=uri-miss', 'x-served-by': 'cache-ams21080-AMS' }, { provider: 'fastly' });
});

test('an explicit provider reads only that provider', () => {
  check({ 'cf-cache-status': 'HIT', 'x-vercel-cache': 'MISS' }, { provider: 'vercel', status: 'miss' }, { provider: 'vercel' });
  check({ 'cf-cache-status': 'HIT' }, { provider: 'fastly', status: 'unknown' }, { provider: 'fastly' });
  check({ 'x-cache': 'Hit from cloudfront' }, { provider: 'fastly', status: 'unknown' }, { provider: 'fastly' });
  check({ 'x-cache': 'MISS' }, { provider: 'fastly', status: 'miss' }, { provider: 'fastly' });
  check({ 'x-cache-hits': '2' }, { provider: 'x-cache', status: 'hit' }, { provider: 'x-cache' });
});
