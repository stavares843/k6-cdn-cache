// Pure header classification: no k6 imports, so it also runs under Node.

export type CacheStatus = 'hit' | 'miss' | 'bypass' | 'unknown';

export type Provider =
  | 'cloudflare'
  | 'fastly'
  | 'akamai'
  | 'cloudfront'
  | 'vercel'
  | 'netlify'
  | 'cache-status'
  | 'x-cache'
  | 'age'
  | 'none';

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

export type Classification = { status: CacheStatus; layer: CacheLayer; detail: string };

const MISS_FWD = ['uri-miss', 'vary-miss', 'miss', 'stale', 'partial'];
const BYPASS_FWD = ['bypass', 'method', 'request'];

/** Case-insensitive header lookup. Several header lines are joined with ", ", as k6 does. */
export function getHeader(headers: HeaderBag, name: string): string | undefined {
  if (!headers) return undefined;
  const want = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== want) continue;
    const v = headers[key];
    if (v === undefined || v === null) return undefined;
    return Array.isArray(v) ? v.join(', ') : String(v);
  }
  return undefined;
}

function result(provider: Provider, p: Classification): CacheResult {
  return { status: p.status, provider, layer: p.layer, detail: p.detail };
}

function unknownWith(detail: string): Classification {
  return { status: 'unknown', layer: '', detail };
}

interface ValueTable {
  hit: string[];
  miss: string[];
  bypass: string[];
}

/** For single-value headers; a hit is always at the edge. */
function classifyValue(value: string, table: ValueTable): Classification {
  const v = value.trim().toUpperCase();
  if (table.hit.indexOf(v) !== -1) return { status: 'hit', layer: 'edge', detail: v };
  if (table.miss.indexOf(v) !== -1) return { status: 'miss', layer: '', detail: v };
  if (table.bypass.indexOf(v) !== -1) return { status: 'bypass', layer: '', detail: v };
  return unknownWith(v);
}

const CLOUDFLARE: ValueTable = {
  hit: ['HIT', 'STALE', 'UPDATING', 'REVALIDATED'],
  miss: ['MISS', 'EXPIRED'],
  bypass: ['BYPASS', 'DYNAMIC', 'NONE', 'UNKNOWN'],
};

const VERCEL: ValueTable = {
  hit: ['HIT', 'STALE', 'PRERENDER'],
  miss: ['MISS', 'REVALIDATED'],
  bypass: ['BYPASS'],
};

/** Cloudflare `cf-cache-status`. */
export function classifyCloudflare(value: string): Classification {
  return classifyValue(value, CLOUDFLARE);
}

/** Vercel `x-vercel-cache`. */
export function classifyVercel(value: string): Classification {
  return classifyValue(value, VERCEL);
}

const CLOUDFRONT_RE = /^\s*([A-Za-z]+)\s+from\s+cloudfront\s*$/i;

export function isCloudFrontXCache(value: string): boolean {
  return CLOUDFRONT_RE.test(value);
}

/** CloudFront `x-cache: <Result> from cloudfront`. */
export function classifyCloudFront(value: string): Classification {
  const m = CLOUDFRONT_RE.exec(value);
  if (!m) return unknownWith(value.trim());
  const kind = m[1];
  switch (kind.toLowerCase()) {
    case 'hit':
    case 'refreshhit':
      return { status: 'hit', layer: 'edge', detail: kind };
    case 'originshieldhit':
      return { status: 'hit', layer: 'shield', detail: kind };
    case 'miss':
      return { status: 'miss', layer: '', detail: kind };
    case 'error':
    case 'redirect':
    case 'limitexceeded':
    case 'capacityexceeded':
    case 'lambdaexecutionerror':
    case 'functiongeneratedresponse':
    case 'lambdageneratedresponse':
      return { status: 'bypass', layer: '', detail: kind };
    default:
      return unknownWith(kind);
  }
}

export function isAkamaiXCache(value: string): boolean {
  return /^\s*TCP_/i.test(value);
}

function akamaiCode(value: string): string {
  return value.trim().split(/\s+/)[0].toUpperCase();
}

function akamaiKind(code: string): CacheStatus {
  if (!/^TCP_[A-Z_]+$/.test(code)) return 'unknown';
  if (/_HIT$/.test(code)) return 'hit';
  if (/_MISS$/.test(code)) return 'miss';
  return 'unknown';
}

/** Akamai x-cache, x-cache-remote and x-check-cacheable (sent only for Pragma debug requests). */
export function classifyAkamai(xCache: string | undefined, remote?: string, checkCacheable?: string, edgeOnly?: boolean): Classification {
  const cacheable = checkCacheable === undefined ? '' : checkCacheable.trim().toUpperCase();
  if (xCache === undefined) return unknownWith(cacheable ? 'cacheable=' + cacheable : '');
  const code = akamaiCode(xCache);
  const kind = akamaiKind(code);
  if (kind === 'hit') return { status: 'hit', layer: 'edge', detail: code };
  if (kind === 'unknown') return unknownWith(code);
  const remoteCode = remote === undefined ? '' : akamaiCode(remote);
  if (!edgeOnly && remoteCode && akamaiKind(remoteCode) === 'hit') {
    return { status: 'hit', layer: 'shield', detail: code + ',' + remoteCode };
  }
  const detail = remoteCode ? code + ',' + remoteCode : code;
  if (cacheable === 'NO') return { status: 'bypass', layer: '', detail: detail + ';cacheable=NO' };
  return { status: 'miss', layer: '', detail };
}

function xCacheTokens(value: string): string[] | null {
  const parts = value.split(',').map((p) => p.trim().toUpperCase()).filter((p) => p !== '');
  if (parts.length === 0) return null;
  for (const p of parts) {
    if (p !== 'HIT' && p !== 'MISS' && p !== 'PASS' && p.indexOf('HIT-') !== 0) return null;
  }
  return parts;
}

/** True for a plain `HIT` / `MISS` list as Fastly and Varnish send it. */
export function isPlainXCache(value: string): boolean {
  return xCacheTokens(value) !== null;
}

/** Fastly-style x-cache list, shield first and edge last; x-cache-hits only when x-cache is absent. */
export function classifyXCacheList(xCache: string | undefined, hits?: string, edgeOnly?: boolean): Classification {
  if (xCache === undefined) {
    if (hits === undefined) return unknownWith('');
    const counts = hits.split(',').map((h) => h.trim());
    const last = counts[counts.length - 1];
    if (!/^\d+$/.test(last)) return unknownWith('hits=' + hits.trim());
    if (Number(last) > 0) return { status: 'hit', layer: 'edge', detail: 'hits=' + counts.join(',') };
    if (!edgeOnly && counts.some((c) => /^\d+$/.test(c) && Number(c) > 0)) {
      return { status: 'hit', layer: 'shield', detail: 'hits=' + counts.join(',') };
    }
    return { status: 'miss', layer: '', detail: 'hits=' + counts.join(',') };
  }
  const tokens = xCacheTokens(xCache);
  if (!tokens) return unknownWith(xCache.trim());
  const detail = tokens.join(',');
  const isHit = (t: string) => t === 'HIT' || t.indexOf('HIT-') === 0;
  if (isHit(tokens[tokens.length - 1])) return { status: 'hit', layer: 'edge', detail };
  if (!edgeOnly && tokens.some(isHit)) return { status: 'hit', layer: 'shield', detail };
  if (tokens[tokens.length - 1] === 'PASS') return { status: 'bypass', layer: '', detail };
  return { status: 'miss', layer: '', detail };
}

/** Parses an RFC 9211 Cache-Status list; members that do not parse are skipped. */
export function parseCacheStatus(value: string | string[] | null | undefined): CacheStatusEntry[] {
  if (value === null || value === undefined) return [];
  const text = Array.isArray(value) ? value.join(', ') : String(value);
  const out: CacheStatusEntry[] = [];
  let i = 0;
  const n = text.length;
  const ws = () => {
    while (i < n && (text[i] === ' ' || text[i] === '\t')) i++;
  };
  const quoted = (): string | null => {
    let s = '';
    i++;
    while (i < n) {
      const ch = text[i++];
      if (ch === '\\' && i < n) s += text[i++];
      else if (ch === '"') return s;
      else s += ch;
    }
    return null;
  };
  const bare = (): string => {
    const start = i;
    while (i < n && !/[\s;,="]/.test(text[i])) i++;
    return text.slice(start, i);
  };
  const skipMember = () => {
    while (i < n && text[i] !== ',') {
      if (text[i] === '"') {
        if (quoted() === null) return;
      } else i++;
    }
  };
  while (i < n) {
    ws();
    if (text[i] === ',') {
      i++;
      continue;
    }
    let cache: string | null;
    if (text[i] === '"') cache = quoted();
    else cache = bare();
    if (cache === null || cache === '') {
      skipMember();
      continue;
    }
    const params: Record<string, string | number | boolean> = {};
    let ok = true;
    for (;;) {
      ws();
      if (i >= n || text[i] === ',') break;
      if (text[i] !== ';') {
        ok = false;
        break;
      }
      i++;
      ws();
      const key = bare().toLowerCase();
      if (!key) {
        ok = false;
        break;
      }
      let val: string | number | boolean = true;
      if (text[i] === '=') {
        i++;
        if (text[i] === '"') {
          const q = quoted();
          if (q === null) {
            ok = false;
            break;
          }
          val = q;
        } else {
          const raw = bare();
          if (raw === '?1') val = true;
          else if (raw === '?0') val = false;
          else if (/^-?\d+(\.\d+)?$/.test(raw)) val = Number(raw);
          else val = raw;
        }
      }
      if (!Object.prototype.hasOwnProperty.call(params, key)) params[key] = val;
    }
    if (!ok) {
      skipMember();
      continue;
    }
    const fwd = typeof params.fwd === 'string' ? params.fwd.toLowerCase() : '';
    out.push({ cache, hit: params.hit === true, fwd, params });
  }
  return out;
}

function entryDetail(e: CacheStatusEntry): string {
  return e.cache + ':' + (e.hit ? 'hit' : e.fwd ? 'fwd=' + e.fwd : '?');
}

/** Last member is the edge (closest to the client) unless edgeIndex names it. */
export function classifyCacheStatusEntries(entries: CacheStatusEntry[], edgeOnly?: boolean, edgeIndex?: number): Classification {
  if (entries.length === 0) return unknownWith('');
  const edge = edgeIndex === undefined || edgeIndex < 0 ? entries.length - 1 : edgeIndex;
  const considered = edgeOnly ? [entries[edge]] : entries;
  const detail = considered.map(entryDetail).join(',');
  if (entries[edge].hit) return { status: 'hit', layer: 'edge', detail };
  if (!edgeOnly && entries.some((e) => e.hit)) return { status: 'hit', layer: 'shield', detail };
  if (considered.some((e) => MISS_FWD.indexOf(e.fwd) !== -1)) return { status: 'miss', layer: '', detail };
  if (considered.some((e) => BYPASS_FWD.indexOf(e.fwd) !== -1)) return { status: 'bypass', layer: '', detail };
  return unknownWith(detail);
}

function isNetlifyEntry(e: CacheStatusEntry): boolean {
  return /^netlify\b/i.test(e.cache);
}

/** Generic `Age` fallback: a positive age means a cache served a stored copy. */
export function classifyAge(value: string): Classification {
  const v = value.trim();
  if (!/^\d+$/.test(v)) return unknownWith('age=' + v);
  if (Number(v) > 0) return { status: 'hit', layer: '', detail: 'age>0' };
  return unknownWith('age=0');
}

function fastlyHint(headers: HeaderBag): boolean {
  const servedBy = getHeader(headers, 'x-served-by');
  if (servedBy && /(^|,\s*)cache-/i.test(servedBy)) return true;
  if (getHeader(headers, 'x-cache-hits') !== undefined) return true;
  return Object.keys(headers || {}).some((k) => /^fastly-|^x-fastly-/i.test(k));
}

function byProvider(headers: HeaderBag, provider: Provider, edgeOnly: boolean, explicit?: boolean): CacheResult | null {
  const h = (name: string) => getHeader(headers, name);
  switch (provider) {
    case 'cloudflare': {
      const v = h('cf-cache-status');
      return v === undefined ? null : result('cloudflare', classifyCloudflare(v));
    }
    case 'vercel': {
      const v = h('x-vercel-cache');
      return v === undefined ? null : result('vercel', classifyVercel(v));
    }
    case 'cloudfront': {
      const v = h('x-cache');
      return v === undefined || !isCloudFrontXCache(v) ? null : result('cloudfront', classifyCloudFront(v));
    }
    case 'akamai': {
      const v = h('x-cache');
      const check = h('x-check-cacheable');
      if (v !== undefined && isAkamaiXCache(v)) return result('akamai', classifyAkamai(v, h('x-cache-remote'), check, edgeOnly));
      // Without x-cache, x-check-cacheable alone is too weak to detect Akamai.
      return check === undefined || !explicit ? null : result('akamai', classifyAkamai(undefined, undefined, check, edgeOnly));
    }
    case 'netlify': {
      const entries = parseCacheStatus(h('cache-status'));
      const own = entries.filter(isNetlifyEntry);
      if (own.length === 0) return null;
      const edgeIndex = own.findIndex((e) => /^netlify edge$/i.test(e.cache));
      return result('netlify', classifyCacheStatusEntries(own, edgeOnly, edgeIndex));
    }
    case 'fastly':
    case 'x-cache': {
      const v = h('x-cache');
      const hits = h('x-cache-hits');
      if (v !== undefined && isPlainXCache(v)) {
        const tag = explicit ? provider : fastlyHint(headers) ? 'fastly' : 'x-cache';
        return result(tag, classifyXCacheList(v, hits, edgeOnly));
      }
      if (v === undefined && hits !== undefined) return result(explicit ? provider : 'fastly', classifyXCacheList(undefined, hits, edgeOnly));
      if (explicit && v !== undefined) return result(provider, unknownWith(v.trim()));
      return null;
    }
    case 'cache-status': {
      const entries = parseCacheStatus(h('cache-status'));
      return entries.length === 0 ? null : result('cache-status', classifyCacheStatusEntries(entries, edgeOnly));
    }
    case 'age': {
      const v = h('age');
      return v === undefined ? null : result('age', classifyAge(v));
    }
    default:
      return null;
  }
}

/** Checked in this order: the CDN that talks to the client usually comes first. */
export const DETECTION_ORDER: Provider[] = ['cloudflare', 'vercel', 'cloudfront', 'akamai', 'netlify', 'fastly', 'cache-status'];

/** Never throws; a response without a header it understands is unknown, never miss. */
export function classifyCache(headers: HeaderBag, options?: ClassifyOptions): CacheResult {
  const opts = options || {};
  const edgeOnly = Boolean(opts.edgeOnly);
  const useAge = opts.useAge !== false;
  const wanted = opts.provider && opts.provider !== 'auto' ? opts.provider : null;
  if (wanted) {
    const r = byProvider(headers, wanted, edgeOnly, true);
    return r || { status: 'unknown', provider: wanted, layer: '', detail: '' };
  }
  for (const p of DETECTION_ORDER) {
    const r = byProvider(headers, p, edgeOnly);
    if (r) return r;
  }
  const x = getHeader(headers, 'x-cache');
  if (useAge) {
    const r = byProvider(headers, 'age', edgeOnly);
    if (r && r.status === 'hit') return r;
  }
  if (x !== undefined) return { status: 'unknown', provider: 'x-cache', layer: '', detail: x.trim() };
  return { status: 'unknown', provider: 'none', layer: '', detail: '' };
}
