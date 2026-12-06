export type CacheStatus = 'hit' | 'miss' | 'bypass' | 'unknown';
export type Provider = 'cloudflare' | 'fastly' | 'akamai' | 'cloudfront' | 'vercel' | 'netlify' | 'cache-status' | 'x-cache' | 'age' | 'none';
export type CacheLayer = 'edge' | 'shield' | '';
export interface CacheResult {
    status: CacheStatus;
    provider: Provider;
    /** Which tier answered: edge (closest to the client), shield (a tier behind it), or '' when unknown. */
    layer: CacheLayer;
    /** The provider's own status, e.g. "REVALIDATED", "TCP_MEM_HIT", "MISS,HIT"; '' when there is none. */
    detail: string;
}
export type HeaderBag = Record<string, string | string[] | undefined> | null | undefined;
export interface ClassifyOptions {
    /** Read only this provider's headers. Default 'auto'. */
    provider?: Provider | 'auto';
    /** Count a hit only when the edge answered; a shield hit is then a miss. Default false. */
    edgeOnly?: boolean;
    /** Fall back to `Age > 0` as a hit when no provider header is present. Default true. */
    useAge?: boolean;
}
export interface CacheStatusEntry {
    /** Cache name, unquoted. */
    cache: string;
    hit: boolean;
    /** fwd parameter, lowercased; '' when absent. */
    fwd: string;
    /** Every parameter; a bare parameter is true, ?0 is false. */
    params: Record<string, string | number | boolean>;
}
export type Classification = {
    status: CacheStatus;
    layer: CacheLayer;
    detail: string;
};
/** Case-insensitive header lookup. Several header lines are joined with ", ", as k6 does. */
export declare function getHeader(headers: HeaderBag, name: string): string | undefined;
/** Cloudflare `cf-cache-status`. */
export declare function classifyCloudflare(value: string): Classification;
/** Vercel `x-vercel-cache`. */
export declare function classifyVercel(value: string): Classification;
export declare function isCloudFrontXCache(value: string): boolean;
/** CloudFront `x-cache: <Result> from cloudfront`. */
export declare function classifyCloudFront(value: string): Classification;
export declare function isAkamaiXCache(value: string): boolean;
/** Akamai x-cache, x-cache-remote and x-check-cacheable (sent only for Pragma debug requests). */
export declare function classifyAkamai(xCache: string | undefined, remote?: string, checkCacheable?: string, edgeOnly?: boolean): Classification;
/** True for a plain `HIT` / `MISS` list as Fastly and Varnish send it. */
export declare function isPlainXCache(value: string): boolean;
/** Fastly-style x-cache list, shield first and edge last; x-cache-hits only when x-cache is absent. */
export declare function classifyXCacheList(xCache: string | undefined, hits?: string, edgeOnly?: boolean): Classification;
/** Parses an RFC 9211 Cache-Status list; members that do not parse are skipped. */
export declare function parseCacheStatus(value: string | string[] | null | undefined): CacheStatusEntry[];
/** Last member is the edge (closest to the client) unless edgeIndex names it. */
export declare function classifyCacheStatusEntries(entries: CacheStatusEntry[], edgeOnly?: boolean, edgeIndex?: number): Classification;
/** Generic `Age` fallback: a positive age means a cache served a stored copy. */
export declare function classifyAge(value: string): Classification;
/** Checked in this order: the CDN that talks to the client usually comes first. */
export declare const DETECTION_ORDER: Provider[];
/** Never throws; a response without a header it understands is unknown, never miss. */
export declare function classifyCache(headers: HeaderBag, options?: ClassifyOptions): CacheResult;
