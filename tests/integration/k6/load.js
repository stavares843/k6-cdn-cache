import http from 'k6/http';
import {
  cdnCacheTextSummary,
  cdnCacheThresholds,
  trackCache,
  withCdnCacheSummary,
} from '../../../k6/index.js';

const BASE = __ENV.BASE_URL;
const ROUTES = ['cf-hit', 'cf-miss', 'fastly', 'akamai', 'cloudfront', 'vercel', 'netlify', 'none'];
const summary = {
  routes: ROUTES.map((r) => 'GET /' + r),
  providers: ['cloudflare', 'fastly', 'akamai', 'cloudfront', 'vercel', 'netlify', 'none'],
};

export const options = withCdnCacheSummary(
  {
    scenarios: { main: { executor: 'shared-iterations', vus: 2, iterations: 10, maxDuration: '60s' } },
    thresholds: cdnCacheThresholds({ minHitRate: Number(__ENV.MIN_HIT_RATE || '0.5'), maxUnknownRate: 0.2 }),
  },
  summary
);

export default function () {
  for (const route of ROUTES) {
    const params = { tags: { name: 'GET /' + route } };
    trackCache(http.get(BASE + '/' + route, params), params);
  }
}

export function handleSummary(data) {
  const text = cdnCacheTextSummary(data, summary);
  return { stdout: text, [__ENV.SUMMARY_JSON]: JSON.stringify(data), [__ENV.SUMMARY_TXT]: text };
}
