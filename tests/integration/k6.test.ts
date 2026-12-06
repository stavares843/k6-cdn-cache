// Runs real k6 against a local server that sends each provider's headers.
// Skipped when no k6 binary is found (set K6_BIN); REQUIRE_K6=1 makes that a failure.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function findK6(): string | null {
  for (const c of [process.env.K6_BIN, 'k6']) {
    if (!c) continue;
    if (spawnSync(c, ['version'], { encoding: 'utf8' }).status === 0) return c;
  }
  return null;
}

const K6 = findK6();
if (!K6 && process.env.REQUIRE_K6) throw new Error('REQUIRE_K6 is set but no k6 binary was found');
const skip = K6 ? false : 'k6 binary not found (install k6 or set K6_BIN)';
const script = new URL('./k6/load.js', import.meta.url).pathname;

const ROUTES: Record<string, { headers: Record<string, string | string[]>; delay: number }> = {
  '/cf-hit': { headers: { 'CF-Cache-Status': 'HIT' }, delay: 0 },
  '/cf-miss': { headers: { 'CF-Cache-Status': 'MISS' }, delay: 40 },
  '/fastly': { headers: { 'X-Cache': 'MISS, HIT', 'X-Cache-Hits': '0, 3', 'X-Served-By': 'cache-jfk1041-JFK, cache-ord1720-ORD' }, delay: 0 },
  '/akamai': { headers: { 'X-Cache': 'TCP_MISS from a23-45-67-89.deploy.akamaitechnologies.com (AkamaiGHost/22.2.1.1-48195375) (-)', 'X-Check-Cacheable': 'NO' }, delay: 0 },
  '/cloudfront': { headers: { 'X-Cache': 'Hit from cloudfront', 'X-Amz-Cf-Pop': 'AMS58-P4' }, delay: 0 },
  '/vercel': { headers: { 'X-Vercel-Cache': 'MISS' }, delay: 40 },
  '/netlify': { headers: { 'Cache-Status': ['"Netlify Edge"; fwd=miss', '"Netlify Durable"; hit; ttl=1234'] }, delay: 0 },
  '/fastly-bare': { headers: { 'X-Cache': 'MISS' }, delay: 0 },
  '/none': { headers: {}, delay: 0 },
};

function startServer(): Promise<{ server: http.Server; base: string }> {
  const server = http.createServer((req, res) => {
    const route = ROUTES[req.url || ''];
    if (!route) {
      res.statusCode = 404;
      res.end();
      return;
    }
    for (const [k, v] of Object.entries(route.headers)) res.setHeader(k, v);
    setTimeout(() => res.end('ok'), route.delay);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })));
}

function runK6(env: Record<string, string>): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(K6 as string, ['run', '--quiet', script], { env: { ...process.env, K6_NO_USAGE_REPORT: 'true', ...env } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out }));
  });
}

test('real k6 run: counts, hit rate, durations and the summary table', { skip, timeout: 120000 }, async (t) => {
  const { server, base } = await startServer();
  const dir = mkdtempSync(join(tmpdir(), 'k6cdn-int-'));
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const summaryJson = join(dir, 'summary.json');
  const summaryTxt = join(dir, 'summary.txt');

  const r = await runK6({ BASE_URL: base, SUMMARY_JSON: summaryJson, SUMMARY_TXT: summaryTxt });
  assert.equal(r.code, 0, r.out);

  const metrics = JSON.parse(readFileSync(summaryJson, 'utf8')).metrics;
  const count = (key: string) => (metrics[key] ? metrics[key].values.count : 0);
  // 10 iterations; hits: cf-hit, fastly, cloudfront, netlify; misses: cf-miss, vercel
  assert.equal(count('cdn_cache_hits'), 40);
  assert.equal(count('cdn_cache_misses'), 20);
  assert.equal(count('cdn_cache_bypassed'), 10);
  assert.equal(count('cdn_cache_unknown'), 10);
  assert.ok(Math.abs(metrics.cdn_cache_hit_rate.values.rate - 4 / 6) < 1e-9);
  assert.ok(Math.abs(metrics.cdn_cache_unknown_rate.values.rate - 1 / 8) < 1e-9);
  assert.equal(count('cdn_cache_hits{cdn_provider:fastly}'), 10);
  assert.equal(count('cdn_cache_bypassed{name:GET /akamai,cdn_provider:akamai}'), 10);
  assert.equal(count('cdn_cache_unknown{name:GET /none}'), 10);
  assert.equal(count('cdn_cache_misses{name:GET /none}'), 0, 'unknown is never a miss');
  assert.ok(metrics.cdn_cache_miss_duration.values['p(95)'] > metrics.cdn_cache_hit_duration.values['p(95)'], 'misses are slower');

  const text = readFileSync(summaryTxt, 'utf8');
  const row = (route: string, provider: string) => text.split('\n').find((l) => l.trim().split(/\s{2,}/).slice(0, 2).join('|') === route + '|' + provider);
  assert.match(row('(all)', '(all)') || '', /\s80\s+40\s+20\s+10\s+10\s+66\.67%/);
  assert.match(row('GET /netlify', 'netlify') || '', /\s10\s+10\s+0\s+0\s+0\s+100\.00%/);
  assert.match(row('GET /vercel', '(all)') || '', /\s10\s+0\s+10\s+0\s+0\s+0\.00%/);
  assert.equal(row('GET /vercel', 'cloudflare'), undefined, 'empty scopes are left out');
  assert.match(row('GET /akamai', 'akamai') || '', /\s10\s+0\s+0\s+10\s+0\s+-\s+-\s+-$/);
  assert.match(r.out, /CDN cache \(hit rate/);
});

test('real k6 run: a hit rate under the threshold fails the run', { skip, timeout: 120000 }, async (t) => {
  const { server, base } = await startServer();
  const dir = mkdtempSync(join(tmpdir(), 'k6cdn-int-'));
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const r = await runK6({ BASE_URL: base, MIN_HIT_RATE: '0.9', SUMMARY_JSON: join(dir, 's.json'), SUMMARY_TXT: join(dir, 's.txt') });
  // 99 is k6's exit code for failed thresholds
  assert.equal(r.code, 99, r.out);
});

test('real k6 run: an explicit provider tags a response that lacks its own headers', { skip, timeout: 120000 }, async (t) => {
  const { server, base } = await startServer();
  const dir = mkdtempSync(join(tmpdir(), 'k6cdn-int-'));
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const summaryJson = join(dir, 's.json');
  const r = await runK6({ BASE_URL: base, FASTLY_BARE: '1', FASTLY_MIN_HIT_RATE: '0.95', SUMMARY_JSON: summaryJson, SUMMARY_TXT: join(dir, 's.txt') });
  assert.equal(r.code, 99, r.out);
  const metrics = JSON.parse(readFileSync(summaryJson, 'utf8')).metrics;
  assert.equal(metrics['cdn_cache_hit_rate{cdn_provider:fastly}'].values.fails, 10);
  assert.equal(metrics['cdn_cache_hit_rate{cdn_provider:fastly}'].thresholds['rate>=0.95'].ok, false);
  assert.equal(metrics.cdn_cache_hit_rate.thresholds['rate>=0.5'].ok, true);
});
