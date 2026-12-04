/**
 * evolve.test.ts — the Queen's estate read.
 *
 * Run:  node --test --import tsx src/swarm/evolve.test.ts
 *
 * Load-bearing properties:
 *   1. an unreadable signal is never counted as healthy; it becomes a measurement move,
 *   2. revenue outranks queue tidying on equal footing,
 *   3. founder decisions never appear as agent moves,
 *   4. collectors fail closed on HTTP errors and thrown fetches,
 *   5. the CLI ranks a saved signals file and refuses a malformed one.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { collectDoor, collectPolar, collectRepo, EVOLVE_SCHEMA, rankMoves, renderBoard, scoreMove, signalsProblems } from './evolve';
import type { EvolveSignals } from './evolve';
import { main } from './queen-cli';

function base(over: Partial<EvolveSignals> = {}): EvolveSignals {
  return {
    schema: EVOLVE_SCHEMA,
    measuredAt: '2026-12-04T00:00:00.000Z',
    repos: [],
    doors: [],
    commerce: { status: 'known', value: { rail: 'Polar', liveProducts: 0, orders: 0, netMinor: 0, currency: 'usd' }, source: 'polar' },
    decisions: [],
    ...over,
  };
}

test('unknown commerce is a founder measurement move, never a healthy zero', () => {
  const board = rankMoves(base({ commerce: { status: 'unknown', reason: 'no token', source: 'polar' } }));
  assert.equal(board.scoreboard.orders, null);
  assert.equal(board.scoreboard.unknownSignals, 1);
  const m = board.moves.find((x) => x.id === 'measure-commerce');
  assert.ok(m);
  assert.equal(m.owner, 'founder');
});

test('live products with zero orders rank first and raise a pick-one decision', () => {
  const board = rankMoves(base({
    commerce: { status: 'known', value: { rail: 'Polar', liveProducts: 8, orders: 0, netMinor: 0, currency: 'usd' }, source: 'polar' },
    repos: [{ status: 'known', value: { repo: 'a/b', openPrs: 30, drafts: 4, staleDrafts: 3, budget: 10 }, source: 'github:a/b' }],
  }));
  assert.equal(board.moves[0].id, 'first-order');
  assert.ok(board.decisions.some((d) => d.id === 'pick-one-product'));
  assert.ok(board.moves.some((m) => m.id === 'drain:a/b'));
  assert.ok(board.moves.some((m) => m.id === 'harvest:a/b'));
  assert.equal(board.scoreboard.reposOverBudget, 1);
});

test('revenue lever outweighs convergence at equal impact, confidence and effort', () => {
  const r = scoreMove({ impact: 3, confidence: 0.5, effort: 2, lever: 'revenue' });
  const c = scoreMove({ impact: 3, confidence: 0.5, effort: 2, lever: 'convergence' });
  assert.ok(r > c);
});

test('shut and unreachable doors are both surfaced; open doors are counted', () => {
  const board = rankMoves(base({
    doors: [
      { status: 'known', value: { url: 'https://a/open', status: 200 }, source: 'https://a/open' },
      { status: 'known', value: { url: 'https://a/shut', status: 404 }, source: 'https://a/shut' },
      { status: 'unknown', reason: 'timeout', source: 'https://a/dark' },
    ],
  }));
  assert.equal(board.scoreboard.doorsOpen, 1);
  assert.equal(board.scoreboard.doorsKnown, 2);
  assert.ok(board.moves.some((m) => m.id === 'open-door:https://a/shut' && m.lever === 'demand'));
  assert.ok(board.moves.some((m) => m.id === 'measure-doors' && m.lever === 'measurement' && m.evidence[0].includes('https://a/dark')));
});

test('standing decisions go to the founder list, never the move list', () => {
  const board = rankMoves(base({ decisions: [{ id: 'd1', question: 'Q?', unlocks: 'U', impact: 4, source: 'TRUTH §6' }] }));
  assert.ok(board.decisions.some((d) => d.id === 'd1'));
  assert.ok(!board.moves.some((m) => m.id === 'd1'));
  assert.match(renderBoard(board), /Only the founder can do these[\s\S]*Q\?/);
});

test('ranking is deterministic', () => {
  const s = base({ repos: [
    { status: 'known', value: { repo: 'z/z', openPrs: 0, drafts: 1, staleDrafts: 1, budget: 10 }, source: 'github:z/z' },
    { status: 'known', value: { repo: 'a/a', openPrs: 0, drafts: 1, staleDrafts: 1, budget: 10 }, source: 'github:a/a' },
  ] });
  assert.deepEqual(rankMoves(s).moves.map((m) => m.id), rankMoves(s).moves.map((m) => m.id));
});

const fakeFetch = (status: number, body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
  (async () => new Response(JSON.stringify(body), { status, headers })) as unknown as typeof fetch;
const throwingFetch = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;

test('collectRepo counts drafts and stale drafts, and fails closed on 403 and throws', async () => {
  const now = () => new Date('2026-12-04T00:00:00Z');
  const ok = await collectRepo({ repo: 'a/b' }, { fetch: fakeFetch(200, [
    { draft: true, updated_at: '2026-11-01T00:00:00Z' },
    { draft: true, updated_at: '2026-12-03T00:00:00Z' },
    { draft: false, updated_at: '2026-11-01T00:00:00Z' },
  ]), now }, 7, 10);
  assert.equal(ok.status, 'known');
  if (ok.status === 'known') assert.deepEqual([ok.value.openPrs, ok.value.drafts, ok.value.staleDrafts], [3, 2, 1]);
  assert.equal((await collectRepo({ repo: 'a/b' }, { fetch: fakeFetch(403, { message: 'nope' }) }, 7, 10)).status, 'unknown');
  assert.equal((await collectRepo({ repo: 'a/b' }, { fetch: throwingFetch }, 7, 10)).status, 'unknown');
});

test('collectDoor reports real status and treats no answer as unknown', async () => {
  const d = await collectDoor('https://x', { fetch: fakeFetch(404, {}) });
  assert.equal(d.status, 'known');
  if (d.status === 'known') assert.equal(d.value.status, 404);
  assert.equal((await collectDoor('https://x', { fetch: throwingFetch })).status, 'unknown');
});

test('collectPolar needs a token and reads counts', async () => {
  assert.equal((await collectPolar({ rail: 'polar' }, {})).status, 'unknown');
  const routed = (async (u: string) => new Response(JSON.stringify(
    String(u).includes('/orders/') ? { items: [], pagination: { total_count: 0 } } : { items: [], pagination: { total_count: 8 } },
  ), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  const p = await collectPolar({ rail: 'polar' }, { polarToken: 't', fetch: routed });
  assert.equal(p.status, 'known');
  if (p.status === 'known') assert.equal(p.value.liveProducts, 8);
  assert.equal((await collectPolar({ rail: 'polar' }, { polarToken: 't', fetch: fakeFetch(401, {}) })).status, 'unknown');
});

test('signalsProblems refuses a hand-made file without the schema', () => {
  assert.ok(signalsProblems({ repos: [] }).length > 0);
  assert.deepEqual(signalsProblems(base()), []);
});

test('CLI evolve ranks a saved signals file and refuses a malformed one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'evolve-'));
  const good = join(dir, 'good.json');
  const bad = join(dir, 'bad.json');
  writeFileSync(good, JSON.stringify(base({ commerce: { status: 'known', value: { rail: 'Polar', liveProducts: 3, orders: 0, netMinor: 0, currency: 'usd' }, source: 'polar' } })));
  writeFileSync(bad, JSON.stringify({ hello: 'world' }));
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (s: string) => out.push(s), err: (s: string) => err.push(s) };
  assert.equal(await main(['evolve', '--signals', good], io), 0);
  assert.match(out.join('\n'), /Put buyers in front of the 3 live Polar products/);
  assert.equal(await main(['evolve', '--signals', bad], io), 1);
  assert.match(err.join('\n'), /not a signals file/);
});

test('collectRepo reports unknown when the page cap truncates the count', async () => {
  const fullPage = Array.from({ length: 100 }, () => ({ draft: false, updated_at: '2026-12-01T00:00:00Z' }));
  const r = await collectRepo({ repo: 'a/b', budget: 1000 }, { fetch: fakeFetch(200, fullPage) }, 7, 10);
  assert.equal(r.status, 'unknown');
  if (r.status === 'unknown') assert.match(r.reason, /truncated/);
});

test('signalsProblems refuses known signals with missing or malformed values', () => {
  assert.ok(signalsProblems(base({ commerce: { status: 'known', value: {} as never, source: 'polar' } })).some((p) => p.includes('orders')));
  assert.ok(signalsProblems(base({ commerce: { status: 'known', source: 'polar' } as never })).some((p) => p.includes('commerce.value')));
  assert.ok(signalsProblems(base({ doors: [{ status: 'known', value: { url: 'x', status: 9999 }, source: 'x' }] })).length > 0);
  assert.ok(signalsProblems(base({ decisions: [{ id: 'd', question: 'q', unlocks: 'u', impact: 9, source: 's' }] })).length > 0);
  assert.ok(signalsProblems(base({ repos: [{ status: 'unknown', source: 'github:a/b' } as never] })).length > 0);
});

test('CLI evolve creates the parent directory for --save-signals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'evolve-save-'));
  const good = join(dir, 'good.json');
  writeFileSync(good, JSON.stringify(base()));
  // --signals replays without network; --save-signals rewrites into a nested, missing directory
  const target = join(dir, 'nested', 'deeper', 'signals.json');
  const io = { out: () => {}, err: () => {} };
  assert.equal(await main(['evolve', '--signals', good, '--save-signals', target], io), 0);
  assert.ok(existsSync(target));
});

test('collectPolar counts only released products and completed payments', async () => {
  const urls: string[] = [];
  const f = (async (u: string) => {
    urls.push(String(u));
    const body = String(u).includes('/orders/')
      ? { items: [{ net_amount: 6700, refunded_amount: 1000, currency: 'usd' }], pagination: { total_count: 1 } }
      : { items: [], pagination: { total_count: 5 } };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  const p = await collectPolar({ rail: 'polar' }, { polarToken: 't', fetch: f });
  const products = urls.find((u) => u.includes('/products/')) ?? '';
  const orders = urls.find((u) => u.includes('/orders/')) ?? '';
  assert.match(products, /visibility=public/);
  assert.match(products, /visibility=private/);
  assert.doesNotMatch(products, /visibility=draft/);
  assert.match(orders, /status=paid/);
  assert.doesNotMatch(orders, /status=(pending|draft|void)/);
  assert.equal(p.status, 'known');
  if (p.status === 'known') assert.deepEqual([p.value.liveProducts, p.value.orders, p.value.netMinor], [5, 1, 5700]);
});

test('collectPolar refuses a revenue total across currencies or a truncated order read', async () => {
  const polarFetch = (orders: unknown) => (async (u: string) => new Response(JSON.stringify(
    String(u).includes('/orders/') ? orders : { items: [], pagination: { total_count: 5 } },
  ), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  const mixed = await collectPolar({ rail: 'polar' }, { polarToken: 't', fetch: polarFetch({ items: [{ net_amount: 100, currency: 'usd' }, { net_amount: 100, currency: 'eur' }], pagination: { total_count: 2 } }) });
  assert.equal(mixed.status, 'unknown');
  if (mixed.status === 'unknown') assert.match(mixed.reason, /currencies/);
  // every page returns the same 1 item while 5000 are claimed: the cap stops it and it reports unknown
  const short = await collectPolar({ rail: 'polar' }, { polarToken: 't', fetch: polarFetch({ items: [{ net_amount: 100, currency: 'usd' }], pagination: { total_count: 5000 } }) });
  assert.equal(short.status, 'unknown');
  if (short.status === 'unknown') assert.match(short.reason, /truncated/);
});
