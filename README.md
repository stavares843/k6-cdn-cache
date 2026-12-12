# k6-cdn-cache

[![npm](https://img.shields.io/npm/v/k6-cdn-cache)](https://www.npmjs.com/package/k6-cdn-cache)

Measure the CDN cache hit rate of a k6 load test, and fail the run when it
drops below a threshold.

![Terminal animation of k6-cdn-cache running](https://raw.githubusercontent.com/stavares843/k6-cdn-cache/main/docs/k6-cdn-cache.gif)

A **k6 module** (TypeScript built to one ES module plus its classifier, k6
built-ins only) that reads each response's cache headers, classifies it as a
**hit**, **miss**, **bypass** or **unknown**, records that in k6 metrics, and
prints a per-route, per-provider table at the end of the test. It understands
Cloudflare, Fastly, Akamai, CloudFront, Vercel, Netlify, the standard
`Cache-Status` header (RFC 9211) and, as a last resort, `Age`.

## The problem

A load test against a site behind a CDN mostly measures the CDN. If the cache
is cold, misconfigured, or bypassed by a cookie or a query string, every
request goes to the origin and the numbers describe a different system.
k6 does not look at cache headers, and every CDN spells them differently:

```
cf-cache-status: HIT
x-cache: MISS, HIT
x-cache: TCP_MEM_HIT from a23-45-67-89.deploy.akamaitechnologies.com (AkamaiGHost/...) (-)
x-cache: RefreshHit from cloudfront
x-vercel-cache: STALE
cache-status: "Netlify Edge"; fwd=miss, "Netlify Durable"; hit; ttl=1234
```

This package turns all of those into one vocabulary and one set of metrics.

## Getting the module

k6 does not read `node_modules`, so import the file directly. By URL, pinned
to a version:

```js
import { trackCache } from 'https://cdn.jsdelivr.net/npm/k6-cdn-cache@0.1.0/k6/index.js';
// or from GitHub:
import { trackCache } from 'https://raw.githubusercontent.com/stavares843/k6-cdn-cache/v0.1.0/k6/index.js';
```

or copied next to your script, which keeps runs offline and reviewable. The
module is two files, `index.js` and `classify.js`, so copy the folder:

```sh
npm install --save-dev k6-cdn-cache
cp -R node_modules/k6-cdn-cache/k6 load/k6-cdn-cache
```

```js
import { trackCache } from './k6-cdn-cache/index.js';
```

Types for editors are in `k6/index.d.ts` (`k6-cdn-cache/k6`). The source is
TypeScript in `src/`; `npm run build` writes `k6/`.

## Usage

```js
import http from 'k6/http';
import {
  cdnCacheTextSummary,
  cdnCacheThresholds,
  trackCache,
  withCdnCacheSummary,
} from './k6-cdn-cache/index.js';

const BASE = __ENV.BASE_URL;
const summary = {
  routes: ['GET /', 'GET /assets/:file'],
  providers: ['cloudflare'],
};

export const options = withCdnCacheSummary(
  {
    vus: 20,
    duration: '5m',
    thresholds: cdnCacheThresholds('pages', {
      routes: { 'GET /assets/:file': 0.98 },
      abortOnFail: true,
      delayAbortEval: '1m', // let the cache warm up before judging
    }),
  },
  summary // submetrics for the end-of-test table
);

export default function () {
  const page = { tags: { name: 'GET /' } };
  trackCache(http.get(`${BASE}/`, page), page);

  const asset = { tags: { name: 'GET /assets/:file' } };
  trackCache(http.get(`${BASE}/assets/app.${__ITER % 5}.js`, asset), asset);
}

export function handleSummary(data) {
  return { stdout: cdnCacheTextSummary(data, summary) };
}
```

`cdnCacheThresholds('pages', ...)` gives:

```js
{
  cdn_cache_hit_rate: [{ threshold: 'rate>=0.8', abortOnFail: true, delayAbortEval: '1m' }],
  'cdn_cache_hit_rate{name:GET /assets/:file}': [{ threshold: 'rate>=0.98', abortOnFail: true, delayAbortEval: '1m' }],
  cdn_cache_unknown_rate: ['rate<=0.05'],
}
```

When a threshold fails, k6 exits with code 99 (or stops early with
`abortOnFail`), so a CI job fails on a cold or bypassed cache.

Returning `stdout` from `handleSummary` replaces k6's own summary. To keep
both, print k6's with the `textSummary` helper from k6's jslib and append
this table.

### Presets

| Preset | `cdn_cache_hit_rate` | `cdn_cache_unknown_rate` |
| --- | --- | --- |
| `static-assets` | `rate>=0.95` | `rate<=0.01` |
| `pages` | `rate>=0.8` | `rate<=0.05` |
| `api` | `rate>=0.5` | `rate<=0.05` |
| `observe` | none | `rate<=0.05` |

They are starting points. Pass a config instead of a name for full control:
`cdnCacheThresholds({ minHitRate: 0.9, maxUnknownRate: 0, providers: { fastly: 0.95 } })`.

A per-provider threshold with no samples passes in k6. If a provider is never
detected, for example because a proxy strips its headers, its threshold cannot
fail; pass `provider` to `trackCache` to tag those responses with it.

### Metrics

| Metric | Type | Recorded |
| --- | --- | --- |
| `cdn_cache_hit_rate` | Rate | per hit (true) and miss (false); bypass only with `bypassAsMiss`; never unknown |
| `cdn_cache_unknown_rate` | Rate | per response: true when the cache status could not be read |
| `cdn_cache_hits`, `cdn_cache_misses`, `cdn_cache_bypassed`, `cdn_cache_unknown` | Counter | one per response, by status |
| `cdn_cache_hit_duration`, `cdn_cache_miss_duration` | Trend (time) | `res.timings.duration` of hits and of misses |

Every sample carries your tags plus `cdn_provider`, `cache_status` and, when
known, `cache_layer` (`edge` or `shield`). They are ordinary k6 metrics, so
they reach every k6 output (JSON, CSV, Prometheus, Grafana Cloud) with those
tags.

### API

| Function | What it does |
| --- | --- |
| `trackCache(res, { tags, provider, edgeOnly, useAge, bypassAsMiss })` | Classifies the response, records the metrics above, returns `{ status, provider, layer, detail }`. |
| `classifyCache(headers, { provider, edgeOnly, useAge })` | The classification alone, no metrics. Never throws. |
| `cdnCacheThresholds(preset \| config, overrides)` | k6 `thresholds` for hit rate (overall, per route, per provider) and unknown rate. |
| `withCdnCacheSummary(options, { routes, providers, routeTag })` | Copy of `options` plus the submetrics `handleSummary` needs. |
| `cdnCacheTextSummary(data, cfg)` / `cdnCacheSummaryRows(data, cfg)` | The end-of-test table, as text or rows. |
| `mergeThresholds(...sets)` | Joins threshold objects, concatenating lists per metric. |
| `parseCacheStatus(value)` | RFC 9211 `Cache-Status` parser: `{ cache, hit, fwd, params }[]`. |
| `classifyCloudflare`, `classifyVercel`, `classifyCloudFront`, `classifyAkamai`, `classifyXCacheList`, `classifyCacheStatusEntries`, `classifyAge` | The per-provider rules. |

Options:

- `provider`: read only one provider's headers, for example when a CDN sits in
  front of another one and you care about the inner one. Every response is
  then tagged with that provider, even when its own identifying headers (such
  as Fastly's `x-served-by`) are stripped. Default `auto`.
- `edgeOnly`: count only a hit at the edge. By default a miss at the edge that
  hits a shield or parent tier is a hit (`cache_layer: shield`), because the
  origin was not contacted.
- `useAge`: with no provider header, treat `Age > 0` as a hit. Default true.
- `bypassAsMiss`: count bypasses as misses in `cdn_cache_hit_rate`.

## How responses are classified

- **hit**: served from a cache, including stale-while-revalidate and
  conditional revalidation that reused the cached body.
- **miss**: the CDN looked for the object, did not have a usable copy and went
  to the origin.
- **bypass**: the CDN did not use the cache for this request at all (not
  cacheable, a pass, a generated error or redirect).
- **unknown**: no header this module understands, a value it does not know, or
  a failed request. Never counted as a miss: it is left out of
  `cdn_cache_hit_rate` and counted in `cdn_cache_unknown_rate`, so a missing
  header shows up as its own failure instead of as a low hit rate.

When several providers' headers are present, the first match wins, in this
order: Cloudflare, Vercel, CloudFront, Akamai, Netlify, Fastly / plain
`x-cache`, `Cache-Status`, `Age`. The CDN that talks to the client usually
comes first.

## Providers

Each rule was written against the provider's own documentation, and every
value below has a unit test built from the documented header samples.

| Provider | Headers | hit | miss | bypass | Docs |
| --- | --- | --- | --- | --- | --- |
| Cloudflare | `cf-cache-status` | `HIT`, `STALE`, `UPDATING`, `REVALIDATED` | `MISS`, `EXPIRED` | `BYPASS`, `DYNAMIC`, `NONE`, `UNKNOWN` | [Cloudflare cache responses](https://developers.cloudflare.com/cache/concepts/cache-responses/) |
| Fastly | `x-cache` (one entry per node, shield first, edge last), `x-cache-hits`, `x-served-by` | any `HIT` or `HIT-*` entry; last entry = edge | all `MISS` | last entry `PASS` (non-Fastly caches only, see Limits) | [X-Cache](https://www.fastly.com/documentation/reference/http/http-headers/X-Cache/), [X-Cache-Hits](https://www.fastly.com/documentation/reference/http/http-headers/X-Cache-Hits/), [Checking cache](https://www.fastly.com/documentation/guides/full-site-delivery/caching/checking-cache/) |
| Akamai | `x-cache`, `x-cache-remote` (parent), `x-check-cacheable` | `TCP_HIT`, `TCP_MEM_HIT`, `TCP_IMS_HIT`, `TCP_REFRESH_HIT`, `TCP_REFRESH_FAIL_HIT`, `TCP_NEGATIVE_HIT`, or edge miss with a parent hit | `TCP_MISS`, `TCP_REFRESH_MISS` | a miss with `x-check-cacheable: NO` | [Pragma headers](https://techdocs.akamai.com/edge-diagnostics/docs/pragma-headers) |
| CloudFront | `x-cache: <Result> from cloudfront` | `Hit`, `RefreshHit` (`OriginShieldHit` as shield) | `Miss` | `Error`, `Redirect`, `LimitExceeded`, `CapacityExceeded`, `LambdaExecutionError`, `FunctionGeneratedResponse`, `LambdaGeneratedResponse` | [X-Cache latency article](https://repost.aws/knowledge-center/cloudfront-latency-xcache), [502 errors](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/http-502-bad-gateway.html), [result types (log fields)](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/standard-logs-reference.html) |
| Vercel | `x-vercel-cache` | `HIT`, `STALE`, `PRERENDER` | `MISS`, `REVALIDATED` (regenerated in the foreground) | `BYPASS` | [Response headers](https://vercel.com/docs/headers/response-headers) |
| Netlify | `cache-status` members named `"Netlify Edge"` / `"Netlify Durable"` | any member with `hit`; `Netlify Edge` is the edge | `fwd=miss`, `uri-miss`, `vary-miss`, `stale`, `partial` | `fwd=bypass`, `method`, `request` | [Caching overview, Cache-Status](https://docs.netlify.com/build/caching/caching-overview/) |
| Any RFC 9211 cache | `cache-status` | as Netlify; last member is the edge | as Netlify | as Netlify | [RFC 9211](https://www.rfc-editor.org/rfc/rfc9211.html) |
| Fallback | `age` | `Age > 0` | never | never | [RFC 9111, Age](https://www.rfc-editor.org/rfc/rfc9111.html#name-age) |

Akamai only sends these headers when the request asks for them. Add them to
the requests you track:

```js
const params = {
  headers: { Pragma: 'akamai-x-cache-on, akamai-x-cache-remote-on, akamai-x-check-cacheable' },
  tags: { name: 'GET /' },
};
trackCache(http.get(url, params), params);
```

## Example output

From the end-to-end test (real k6, 10 iterations against a local server that
sends each provider's headers; rows trimmed):

```
CDN cache (hit rate = hits / (hits + misses), durations in ms)
  route            provider    requests  hit  miss  bypass  unknown  hit rate  hit p95  miss p95
  (all)            (all)             80   40    20      10       10    66.67%     4.12     43.14
  (all)            cloudflare        20   10    10       0        0    50.00%     4.69     43.20
  (all)            fastly            10   10     0       0        0   100.00%     3.49         -
  (all)            akamai            10    0     0      10        0         -        -         -
  (all)            none              10    0     0       0       10         -        -         -
  GET /cf-miss     cloudflare        10    0    10       0        0     0.00%        -     43.20
  GET /netlify     netlify           10   10     0       0        0   100.00%     2.82         -
```

## Testing

```sh
npm test                  # build, unit tests, and the k6 end-to-end test when k6 is installed
npm run test:unit
npm run test:integration  # needs k6 on PATH, or K6_BIN=/path/to/k6
```

CI runs the unit tests on Node 20, 22 and 24, and the end-to-end test against
a real k6 installed by `grafana/setup-k6-action`.

## Limits

- **You call `trackCache(res)` after each request.** k6 has no hook that runs
  on every response.
- **Pass the request's tags as well.** A k6 response does not expose the tags
  of its request. Without `tags.name` there are no per-route rows. The URL is
  deliberately not used as a fallback: ids in paths would make every request a
  new tag value.
- **The `handleSummary` table needs routes and providers up front.**
  `handleSummary` only sees submetrics that a threshold names, which is what
  `withCdnCacheSummary` adds. Route names cannot contain `,` or `}`. Outputs
  (`--out json`) carry every tag without this limit.
- **Fastly reports a pass as `MISS`.** Its `x-cache` has only `HIT` and
  `MISS`, so an uncacheable request on Fastly counts as a miss, not a bypass.
  `PASS` is honoured only for other caches that send it. A VCL `restart`
  also adds entries to `x-cache`.
- **Shield hits count as hits by default.** Fastly, Akamai and RFC 9211 caches
  report each tier. Use `edgeOnly: true` if you care about the edge alone.
- **Revalidations count as hits** (`REVALIDATED`, `RefreshHit`,
  `TCP_REFRESH_HIT`): the body came from the cache, though the origin was
  asked. Vercel's `REVALIDATED` is different (regenerated in the foreground)
  and counts as a miss.
- **`Age` is a weak signal.** `Age: 0` cannot tell a fresh miss from a hit,
  so it is unknown, and only `Age > 0` counts as a hit. Turn it off with
  `useAge: false`.
- **Headers can be stripped or rewritten** by a proxy or a CDN in front of
  another one. That shows up as unknown, or as the outer CDN's status.
- **A failed request (status 0) is unknown**, with the error in `detail`.

## Related tools

- [k6-server-timing](https://github.com/stavares843/k6-server-timing): break k6 response times into app, DB and upstream time
