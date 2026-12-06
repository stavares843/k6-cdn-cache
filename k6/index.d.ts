import type { CacheResult, CacheStatus, ClassifyOptions, HeaderBag, Provider } from './classify.js';
export { classifyAge, classifyAkamai, classifyCache, classifyCacheStatusEntries, classifyCloudFront, classifyCloudflare, classifyVercel, classifyXCacheList, DETECTION_ORDER, getHeader, parseCacheStatus, } from './classify.js';
export type { CacheLayer, CacheResult, CacheStatus, CacheStatusEntry, Classification, ClassifyOptions, HeaderBag, Provider, } from './classify.js';
/** Tag set accepted by k6 metrics. */
export type Tags = Record<string, string | number | boolean>;
/** The parts of a k6 metric this module uses. */
export interface MetricLike {
    name: string;
    add(value: number | boolean, tags?: Tags): void;
}
/** The parts of a k6 http response this module reads. */
export interface ResponseLike {
    status?: number;
    headers?: HeaderBag;
    timings?: {
        duration?: number;
    };
    error?: string;
}
export declare const HIT_RATE_METRIC = "cdn_cache_hit_rate";
export declare const UNKNOWN_RATE_METRIC = "cdn_cache_unknown_rate";
export declare const COUNTER_METRICS: Record<CacheStatus, string>;
export declare const HIT_DURATION_METRIC = "cdn_cache_hit_duration";
export declare const MISS_DURATION_METRIC = "cdn_cache_miss_duration";
export declare const PROVIDER_TAG = "cdn_provider";
export declare const STATUS_TAG = "cache_status";
export declare const LAYER_TAG = "cache_layer";
/** Rate: true for a hit, false for a miss. Bypass and unknown are left out unless `bypassAsMiss`. */
export declare const cacheHitRate: MetricLike;
/** Rate: true for every response whose cache status could not be read. */
export declare const cacheUnknownRate: MetricLike;
export declare const cacheHits: MetricLike;
export declare const cacheMisses: MetricLike;
export declare const cacheBypassed: MetricLike;
export declare const cacheUnknown: MetricLike;
/** Trend of `res.timings.duration` for hits. */
export declare const cacheHitDuration: MetricLike;
/** Trend of `res.timings.duration` for misses. */
export declare const cacheMissDuration: MetricLike;
export interface TrackOptions extends ClassifyOptions {
    /** Added to every sample. Pass the request's `name` tag to get per-route rows. */
    tags?: Tags;
    /** Record a bypass as `false` in `cdn_cache_hit_rate` instead of leaving it out. Default false. */
    bypassAsMiss?: boolean;
}
/** Classifies a response and records it; a failed request (status 0) counts as unknown. */
export declare function trackCache(res: ResponseLike | null | undefined, options?: TrackOptions): CacheResult;
/** A k6 threshold: an expression, or the object form with abortOnFail. */
export type Threshold = string | {
    threshold: string;
    abortOnFail?: boolean;
    delayAbortEval?: string;
};
export type Thresholds = Record<string, Threshold[]>;
export interface ThresholdConfig {
    /** Fail below this hit rate (0..1), over all tracked hits and misses. */
    minHitRate?: number;
    /** Fail when more than this share (0..1) of responses has no readable cache status. */
    maxUnknownRate?: number;
    /** Per-route minimum hit rate, keyed by the route tag value. */
    routes?: Record<string, number>;
    /** Per-provider minimum hit rate. */
    providers?: Partial<Record<Provider, number>>;
    /** Tag that names the route. Default "name". */
    routeTag?: string;
    /** Stop the test as soon as a hit-rate threshold fails. */
    abortOnFail?: boolean;
    /** With abortOnFail: wait this long before judging, e.g. "30s", so a cold cache does not abort the run. */
    delayAbortEval?: string;
}
export type PresetName = 'static-assets' | 'pages' | 'api' | 'observe';
/** Starting points; tune them to your traffic. `observe` only watches unknowns. */
export declare const THRESHOLD_PRESETS: Record<PresetName, ThresholdConfig>;
/** Builds k6 thresholds from a preset name or a config, with overrides on top. */
export declare function cdnCacheThresholds(preset: PresetName | ThresholdConfig, overrides?: ThresholdConfig): Thresholds;
/** Concatenates threshold lists per metric key. Neither input is changed. */
export declare function mergeThresholds(...sets: (Thresholds | null | undefined)[]): Thresholds;
export interface SummaryConfig {
    /** Route tag values to get their own rows. */
    routes?: string[];
    /** Providers to get their own rows. */
    providers?: Provider[];
    /** Tag that names the route. Default "name". */
    routeTag?: string;
}
/** Always-passing thresholds: handleSummary only sees submetrics a threshold names. */
export declare function cdnCacheSummaryThresholds(cfg?: SummaryConfig): Thresholds;
/** Copy of k6 options plus the summary submetrics; pass the same cfg to cdnCacheTextSummary. */
export declare function withCdnCacheSummary<T extends {
    thresholds?: Thresholds;
}>(options: T, cfg?: SummaryConfig): T;
export interface SummaryRow {
    route: string;
    provider: string;
    requests: number;
    hits: number;
    misses: number;
    bypassed: number;
    unknown: number;
    /** From cdn_cache_hit_rate; null when no hit or miss was recorded. */
    hitRate: number | null;
    hitP95: number | null;
    missP95: number | null;
}
interface SummaryMetric {
    values?: Record<string, number>;
}
/** The part of k6's handleSummary data this module reads. */
export interface SummaryData {
    metrics?: Record<string, SummaryMetric | undefined>;
}
/** One row per scope that saw responses; the (all) row is always there. */
export declare function cdnCacheSummaryRows(data: SummaryData, cfg?: SummaryConfig): SummaryRow[];
/** The end-of-test table as text, for `handleSummary`. */
export declare function cdnCacheTextSummary(data: SummaryData, cfg?: SummaryConfig): string;
