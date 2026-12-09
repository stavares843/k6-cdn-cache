# k6-cdn-cache

- A k6 module (TypeScript in `src/`, built to plain ES modules in `k6/`) that classifies each response as a CDN cache hit, miss, bypass or unknown from provider and RFC 9211 headers, records it in k6 metrics, and gives thresholds that fail a run below a hit rate.

## Commands

- Install: `npm ci`.
- Type-check: `npm run typecheck` (`tsc -p tsconfig.json`).
- Build: `npm run build` writes `k6/`. `k6/` is committed so it can be imported from GitHub, and CI fails (`git diff --exit-code -- k6`) when it does not match `src/`: rebuild and commit it with any change to `src/`.
- Test: `npm test` builds, then runs `tests/unit/*.test.ts` and `tests/integration/*.test.ts`. `npm run test:unit` and `npm run test:integration` run one half.
- The integration test runs real k6 against a local server. k6 is installed here (`/opt/homebrew/bin/k6`), so it runs locally; without k6 on PATH (or `K6_BIN`) it reports itself skipped. CI's matrix job (Node 20, 22, 24) has no k6 and skips it; the `k6-integration` job installs k6 and sets `REQUIRE_K6=1` so a missing binary fails.
- There is no linter configured; `tsc` is the only static check.

## Release

- Bump the version in its own commit, `Version X.Y.Z` (`npm version X.Y.Z --no-git-tag-version`), then the lock in another, `Lock version X.Y.Z`. The README pins import URLs to the version (`k6-cdn-cache@0.1.0`, `/v0.1.0/`): update them too. Push to main.
- Publish a GitHub release on main whose tag is `v` + the `package.json` version. `release.yml` checks the tag, runs `npm test` with k6 required, packs a tarball, and a separate `publish` job that runs no project code publishes it with `--provenance` through npm trusted publishing.
- Published to npm by Sara by hand (first version 0.1.0). Trusted publishing is not set up yet; until it is, releases go out by hand from Terminal.app and `release.yml`'s publish job will fail.

## Rules

- One commit per logical change; never bundle unrelated edits.
- Actions are pinned to full commit SHAs with the tag as a trailing comment (`@<sha> # v7.0.1`).
- Comments: one short line, only where the code cannot say it. No doc comments that restate the code.
- Never mention any client, employer or the project this came from in code, tests, commits, docs or releases.
- No inline interpreters in shell commands (`node -e`, `python -c`): Sara's hooks block them. Write a script file instead.
