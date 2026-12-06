// k6-cdn-cache: classify k6 responses as CDN cache hit, miss, bypass or unknown.
// Built to a k6 ES module; imports only the k6/metrics built-in.
import { Counter, Rate, Trend } from 'k6/metrics';
import { classifyCache } from './classify.js';
export { classifyAge, classifyAkamai, classifyCache, classifyCacheStatusEntries, classifyCloudFront, classifyCloudflare, classifyVercel, classifyXCacheList, DETECTION_ORDER, getHeader, parseCacheStatus, } from './classify.js';
export const HIT_RATE_METRIC = 'cdn_cache_hit_rate';
export const UNKNOWN_RATE_METRIC = 'cdn_cache_unknown_rate';
export const COUNTER_METRICS = {
    hit: 'cdn_cache_hits',
    miss: 'cdn_cache_misses',
    bypass: 'cdn_cache_bypassed',
    unknown: 'cdn_cache_unknown',
};
export const HIT_DURATION_METRIC = 'cdn_cache_hit_duration';
export const MISS_DURATION_METRIC = 'cdn_cache_miss_duration';
export const PROVIDER_TAG = 'cdn_provider';
export const STATUS_TAG = 'cache_status';
export const LAYER_TAG = 'cache_layer';
// k6 creates metrics only in the init context, which is when this module loads.
/** Rate: true for a hit, false for a miss. Bypass and unknown are left out unless `bypassAsMiss`. */
export const cacheHitRate = new Rate(HIT_RATE_METRIC);
/** Rate: true for every response whose cache status could not be read. */
export const cacheUnknownRate = new Rate(UNKNOWN_RATE_METRIC);
export const cacheHits = new Counter(COUNTER_METRICS.hit);
export const cacheMisses = new Counter(COUNTER_METRICS.miss);
export const cacheBypassed = new Counter(COUNTER_METRICS.bypass);
export const cacheUnknown = new Counter(COUNTER_METRICS.unknown);
/** Trend of `res.timings.duration` for hits. */
export const cacheHitDuration = new Trend(HIT_DURATION_METRIC, true);
/** Trend of `res.timings.duration` for misses. */
export const cacheMissDuration = new Trend(MISS_DURATION_METRIC, true);
const COUNTERS = {
    hit: cacheHits,
    miss: cacheMisses,
    bypass: cacheBypassed,
    unknown: cacheUnknown,
};
/** Classifies a response and records it; a failed request (status 0) counts as unknown. */
export function trackCache(res, options) {
    const opts = options || {};
    const r = res || {};
    const result = classifyCache(r.headers, opts);
    if (!r.status)
        result.detail = r.error ? 'request failed: ' + r.error : 'request failed';
    const tags = Object.assign({}, opts.tags || {});
    tags[PROVIDER_TAG] = result.provider;
    tags[STATUS_TAG] = result.status;
    if (result.layer)
        tags[LAYER_TAG] = result.layer;
    COUNTERS[result.status].add(1, tags);
    cacheUnknownRate.add(result.status === 'unknown', tags);
    if (result.status === 'hit' || result.status === 'miss' || (result.status === 'bypass' && opts.bypassAsMiss)) {
        cacheHitRate.add(result.status === 'hit', tags);
    }
    const duration = r.timings && typeof r.timings.duration === 'number' ? r.timings.duration : NaN;
    if (isFinite(duration)) {
        if (result.status === 'hit')
            cacheHitDuration.add(duration, tags);
        else if (result.status === 'miss')
            cacheMissDuration.add(duration, tags);
    }
    return result;
}
/** Starting points; tune them to your traffic. `observe` only watches unknowns. */
export const THRESHOLD_PRESETS = {
    'static-assets': { minHitRate: 0.95, maxUnknownRate: 0.01 },
    pages: { minHitRate: 0.8, maxUnknownRate: 0.05 },
    api: { minHitRate: 0.5, maxUnknownRate: 0.05 },
    observe: { maxUnknownRate: 0.05 },
};
function checkUnit(name, value) {
    if (typeof value !== 'number' || !(value >= 0 && value <= 1)) {
        throw new Error('k6-cdn-cache: ' + name + ' must be a number from 0 to 1, got ' + String(value));
    }
}
function checkTagValue(value) {
    if (/[,}]/.test(value))
        throw new Error('k6-cdn-cache: tag value "' + value + '" cannot contain "," or "}" in a k6 threshold');
}
/** Formats a number for a threshold expression without float noise. */
function num(value) {
    return String(Math.round(value * 1e6) / 1e6);
}
/** Builds k6 thresholds from a preset name or a config, with overrides on top. */
export function cdnCacheThresholds(preset, overrides) {
    let base;
    if (typeof preset === 'string') {
        if (!Object.prototype.hasOwnProperty.call(THRESHOLD_PRESETS, preset)) {
            throw new Error('k6-cdn-cache: unknown preset "' + preset + '", expected one of ' + Object.keys(THRESHOLD_PRESETS).join(', '));
        }
        base = THRESHOLD_PRESETS[preset];
    }
    else {
        base = preset || {};
    }
    const cfg = Object.assign({}, base, overrides || {});
    const routeTag = cfg.routeTag || 'name';
    const out = {};
    const rate = (key, min, label) => {
        checkUnit(label, min);
        const expr = 'rate>=' + num(min);
        const t = cfg.abortOnFail ? { threshold: expr, abortOnFail: true } : expr;
        if (typeof t !== 'string' && cfg.delayAbortEval)
            t.delayAbortEval = cfg.delayAbortEval;
        (out[key] = out[key] || []).push(t);
    };
    if (cfg.minHitRate !== undefined)
        rate(HIT_RATE_METRIC, cfg.minHitRate, 'minHitRate');
    const routes = cfg.routes || {};
    for (const route of Object.keys(routes)) {
        checkTagValue(route);
        rate(HIT_RATE_METRIC + '{' + routeTag + ':' + route + '}', routes[route], 'routes["' + route + '"]');
    }
    const providers = cfg.providers || {};
    for (const p of Object.keys(providers)) {
        rate(HIT_RATE_METRIC + '{' + PROVIDER_TAG + ':' + p + '}', providers[p], 'providers.' + p);
    }
    if (cfg.maxUnknownRate !== undefined) {
        checkUnit('maxUnknownRate', cfg.maxUnknownRate);
        out[UNKNOWN_RATE_METRIC] = ['rate<=' + num(cfg.maxUnknownRate)];
    }
    return out;
}
/** Concatenates threshold lists per metric key. Neither input is changed. */
export function mergeThresholds(...sets) {
    const out = {};
    for (const set of sets) {
        if (!set)
            continue;
        for (const key of Object.keys(set))
            out[key] = (out[key] || []).concat(set[key]);
    }
    return out;
}
const ALL = '(all)';
function scopes(cfg) {
    const routeTag = cfg.routeTag || 'name';
    const routes = cfg.routes || [];
    const providers = cfg.providers || [];
    routes.forEach(checkTagValue);
    const out = [{ route: ALL, provider: ALL, selector: '' }];
    for (const p of providers)
        out.push({ route: ALL, provider: p, selector: '{' + PROVIDER_TAG + ':' + p + '}' });
    for (const r of routes) {
        out.push({ route: r, provider: ALL, selector: '{' + routeTag + ':' + r + '}' });
        for (const p of providers)
            out.push({ route: r, provider: p, selector: '{' + routeTag + ':' + r + ',' + PROVIDER_TAG + ':' + p + '}' });
    }
    return out;
}
/** Always-passing thresholds: handleSummary only sees submetrics a threshold names. */
export function cdnCacheSummaryThresholds(cfg) {
    const out = {};
    for (const s of scopes(cfg || {})) {
        if (!s.selector)
            continue;
        for (const status of Object.keys(COUNTER_METRICS))
            out[COUNTER_METRICS[status] + s.selector] = ['count>=0'];
        out[HIT_RATE_METRIC + s.selector] = ['rate>=0'];
        out[HIT_DURATION_METRIC + s.selector] = ['max>=0'];
        out[MISS_DURATION_METRIC + s.selector] = ['max>=0'];
    }
    return out;
}
/** Copy of k6 options plus the summary submetrics; pass the same cfg to cdnCacheTextSummary. */
export function withCdnCacheSummary(options, cfg) {
    const copy = Object.assign({}, options);
    copy.thresholds = mergeThresholds(options.thresholds, cdnCacheSummaryThresholds(cfg));
    return copy;
}
function value(data, key, field) {
    const m = data.metrics && data.metrics[key];
    const v = m && m.values ? m.values[field] : undefined;
    return typeof v === 'number' && isFinite(v) ? v : null;
}
/** One row per scope that saw responses; the (all) row is always there. */
export function cdnCacheSummaryRows(data, cfg) {
    const rows = [];
    for (const s of scopes(cfg || {})) {
        const count = (status) => value(data, COUNTER_METRICS[status] + s.selector, 'count') || 0;
        const row = {
            route: s.route,
            provider: s.provider,
            hits: count('hit'),
            misses: count('miss'),
            bypassed: count('bypass'),
            unknown: count('unknown'),
            requests: 0,
            hitRate: null,
            hitP95: null,
            missP95: null,
        };
        row.requests = row.hits + row.misses + row.bypassed + row.unknown;
        // k6 reports a Trend with no samples as zeros, so a p95 needs at least one sample
        if (row.hits > 0)
            row.hitP95 = value(data, HIT_DURATION_METRIC + s.selector, 'p(95)');
        if (row.misses > 0)
            row.missP95 = value(data, MISS_DURATION_METRIC + s.selector, 'p(95)');
        const passes = value(data, HIT_RATE_METRIC + s.selector, 'passes');
        const fails = value(data, HIT_RATE_METRIC + s.selector, 'fails');
        if (passes !== null && fails !== null && passes + fails > 0)
            row.hitRate = passes / (passes + fails);
        else if (row.hits + row.misses > 0)
            row.hitRate = row.hits / (row.hits + row.misses);
        if (row.requests > 0 || s.selector === '')
            rows.push(row);
    }
    return rows;
}
function pad(text, width, right) {
    let s = text;
    while (s.length < width)
        s = right ? ' ' + s : s + ' ';
    return s;
}
/** The end-of-test table as text, for `handleSummary`. */
export function cdnCacheTextSummary(data, cfg) {
    const rows = cdnCacheSummaryRows(data, cfg);
    const pct = (v) => (v === null ? '-' : (v * 100).toFixed(2) + '%');
    const ms = (v) => (v === null ? '-' : v.toFixed(2));
    const header = ['route', 'provider', 'requests', 'hit', 'miss', 'bypass', 'unknown', 'hit rate', 'hit p95', 'miss p95'];
    const body = rows.map((r) => [
        r.route,
        r.provider,
        String(r.requests),
        String(r.hits),
        String(r.misses),
        String(r.bypassed),
        String(r.unknown),
        pct(r.hitRate),
        ms(r.hitP95),
        ms(r.missP95),
    ]);
    const table = [header].concat(body);
    const widths = header.map((_, i) => Math.max.apply(null, table.map((line) => line[i].length)));
    const lines = table.map((line) => '  ' + line.map((cell, i) => pad(cell, widths[i], i >= 2)).join('  '));
    return ['CDN cache (hit rate = hits / (hits + misses), durations in ms)'].concat(lines).join('\n') + '\n';
}
