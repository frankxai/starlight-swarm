/**
 * evolve.ts — the Queen's god-mode read of the estate.
 *
 * One question, asked every run: what single move advances the business most
 * right now, and what only the founder can decide? It answers from measured
 * signals (pull-request load per repo, live products and orders on the
 * commerce rail, demand doors that answer or do not) and ranks the moves that
 * follow from them. It reads. It never merges, posts, buys or deploys.
 *
 * Three rules hold everywhere in this file:
 *   1. Unknown is never ok. A signal that could not be read is a measurement
 *      gap and is ranked as a move of its own, never silently dropped and never
 *      scored as healthy (charter clause 1, fail closed).
 *   2. Revenue outranks motion. Levers carry weights, and a move that brings a
 *      buyer closer to a checkout outranks a move that tidies a queue.
 *   3. The founder's list is separate. Anything that moves money, picks a
 *      price, sends outward or re-rules doctrine is a decision, not a move, and
 *      is listed for the founder with its consequence (charter clause 2).
 *
 * Split: rankMoves() and renderBoard() are pure and unit-tested. The
 * collect*() functions do read-only network I/O, each failing closed into an
 * Unknown with a reason a human can act on.
 */

export const EVOLVE_SCHEMA = 'starlight.queen-evolve.v1';

/** A measured value, or an honest gap. */
export type Signal<T> =
  | { status: 'known'; value: T; source: string }
  | { status: 'unknown'; reason: string; source: string };

export interface RepoLoad {
  repo: string;
  openPrs: number;
  drafts: number;
  /** Drafts with no update in `staleDays`. Candidates for harvest-then-close. */
  staleDrafts: number;
  /** Open-PR budget for this repo. Over budget means the queue outgrows review. */
  budget: number;
}

export interface CommerceState {
  rail: string;
  liveProducts: number;
  orders: number;
  /** Net revenue in the currency's smallest unit, over the orders read. */
  netMinor: number;
  currency: string;
}

export interface DoorState {
  url: string;
  /** HTTP status of the final response. */
  status: number;
}

/** A standing founder decision carried in config, with where it is recorded. */
export interface OpenDecision {
  id: string;
  question: string;
  /** What changes once it is decided. */
  unlocks: string;
  /** 1–5: how much business value waits on it. */
  impact: number;
  /** Where the decision is recorded, e.g. "starlight-estate TRUTH.md §6.15". */
  source: string;
}

export interface EvolveSignals {
  schema: typeof EVOLVE_SCHEMA;
  measuredAt: string;
  repos: Signal<RepoLoad>[];
  commerce: Signal<CommerceState>;
  doors: Signal<DoorState>[];
  decisions: OpenDecision[];
}

export type Lever = 'revenue' | 'demand' | 'measurement' | 'convergence' | 'leverage';

/** Lever weights. Revenue first; measurement is high because ranking blind is worse than not ranking. */
export const LEVER_WEIGHT: Readonly<Record<Lever, number>> = Object.freeze({
  revenue: 3,
  demand: 2.5,
  measurement: 2,
  convergence: 1.5,
  leverage: 1,
});

export interface Move {
  id: string;
  title: string;
  lever: Lever;
  /** Who acts. 'agent' moves are dispatchable as Briefs; 'founder' moves need a person. */
  owner: 'agent' | 'founder';
  /** The verifiable artifact that proves the move happened. Never a report. */
  artifact: string;
  /** 1–5 */
  impact: number;
  /** 0–1: how sure we are the move lands the impact. */
  confidence: number;
  /** 1–5: relative cost in attention and compute. */
  effort: number;
  evidence: string[];
  score: number;
}

export interface FounderDecision {
  id: string;
  question: string;
  unlocks: string;
  impact: number;
  evidence: string[];
}

export interface EvolveBoard {
  schema: typeof EVOLVE_SCHEMA;
  measuredAt: string;
  scoreboard: {
    liveProducts: number | null;
    orders: number | null;
    netMinor: number | null;
    currency: string | null;
    doorsOpen: number;
    doorsKnown: number;
    doorsTotal: number;
    reposOverBudget: number;
    reposKnown: number;
    openPrs: number;
    unknownSignals: number;
  };
  moves: Move[];
  decisions: FounderDecision[];
}

type MoveDraft = Omit<Move, 'score'>;

export function scoreMove(m: Pick<Move, 'impact' | 'confidence' | 'effort' | 'lever'>): number {
  const effort = Math.max(1, m.effort);
  const confidence = Math.min(1, Math.max(0, m.confidence));
  return Math.round(((m.impact * confidence * LEVER_WEIGHT[m.lever]) / effort) * 100) / 100;
}

export function doorIsOpen(status: number): boolean {
  return status >= 200 && status < 400;
}

function finalize(d: MoveDraft): Move {
  return { ...d, score: scoreMove(d) };
}

/**
 * Derive and rank moves from signals. Pure: same signals, same board.
 * Ties break on id so the order is stable across runs.
 */
export function rankMoves(signals: EvolveSignals): EvolveBoard {
  const moves: MoveDraft[] = [];
  const decisions: FounderDecision[] = [];
  let unknownSignals = 0;

  // ── Commerce ────────────────────────────────────────────────────────────
  const c = signals.commerce;
  if (c.status === 'unknown') {
    unknownSignals += 1;
    moves.push({
      id: 'measure-commerce',
      title: 'Connect a read-only commerce signal so revenue can be ranked',
      lever: 'measurement', owner: 'founder',
      artifact: 'evolve run whose commerce signal reads "known"',
      impact: 4, confidence: 0.9, effort: 1,
      evidence: [`${c.source}: ${c.reason}`],
    });
  } else if (c.value.liveProducts > 0 && c.value.orders === 0) {
    moves.push({
      id: 'first-order',
      title: `Put buyers in front of the ${c.value.liveProducts} live ${c.value.rail} products: ${c.value.orders} orders so far`,
      lever: 'revenue', owner: 'agent',
      artifact: 'a first completed order on the rail, plus the page and channel that sent the buyer',
      impact: 5, confidence: 0.55, effort: 2,
      evidence: [`${c.source}: ${c.value.liveProducts} live products, ${c.value.orders} orders`],
    });
    if (c.value.liveProducts > 2) {
      decisions.push({
        id: 'pick-one-product',
        question: `Which one of the ${c.value.liveProducts} live products does the whole swarm drive this week?`,
        unlocks: 'Every distribution, page and content lane points at one checkout instead of spreading thin across all of them.',
        impact: 5,
        evidence: [`${c.source}: ${c.value.liveProducts} live, ${c.value.orders} orders`],
      });
    }
  } else if (c.value.liveProducts === 0) {
    moves.push({
      id: 'first-product-live',
      title: `List one gated product on ${c.value.rail}`,
      lever: 'revenue', owner: 'agent',
      artifact: 'a product with a release-gate receipt and a live checkout link',
      impact: 5, confidence: 0.6, effort: 3,
      evidence: [`${c.source}: 0 live products`],
    });
  } else {
    moves.push({
      id: 'compound-buyers',
      title: `Turn ${c.value.orders} orders into evidence: receipts, a price band per buyer, one public case`,
      lever: 'leverage', owner: 'agent',
      artifact: 'price-band evidence attached to each product row, and one published buyer case',
      impact: 4, confidence: 0.7, effort: 2,
      evidence: [`${c.source}: ${c.value.orders} orders, net ${c.value.netMinor} ${c.value.currency} minor units`],
    });
  }

  // ── Demand doors ────────────────────────────────────────────────────────
  let doorsOpen = 0;
  let doorsKnown = 0;
  const darkDoors: string[] = [];
  for (const d of signals.doors) {
    if (d.status === 'unknown') {
      unknownSignals += 1;
      darkDoors.push(`${d.source}: ${d.reason}`);
      continue;
    }
    doorsKnown += 1;
    if (doorIsOpen(d.value.status)) { doorsOpen += 1; continue; }
    moves.push({
      id: `open-door:${d.value.url}`,
      title: `Open the demand door ${d.value.url} (answers ${d.value.status})`,
      lever: 'demand', owner: 'agent',
      artifact: 'the door answers 2xx and writes a DemandSignal with a price band',
      impact: 4, confidence: 0.8, effort: 2,
      evidence: [`${d.source}: HTTP ${d.value.status}`],
    });
  }

  if (darkDoors.length > 0) {
    moves.push({
      id: 'measure-doors',
      title: `Probe ${darkDoors.length} demand door${darkDoors.length === 1 ? '' : 's'} from a network that can reach ${darkDoors.length === 1 ? 'it' : 'them'}`,
      lever: 'measurement', owner: 'agent',
      artifact: 'an evolve run where every declared door reads a real HTTP status',
      impact: Math.min(4, 1 + darkDoors.length), confidence: 0.9, effort: 1,
      evidence: darkDoors,
    });
  }

  // ── Repo load ───────────────────────────────────────────────────────────
  let reposOverBudget = 0;
  let reposKnown = 0;
  let openPrs = 0;
  const darkRepos: string[] = [];
  for (const r of signals.repos) {
    if (r.status === 'unknown') {
      unknownSignals += 1;
      darkRepos.push(`${r.source}: ${r.reason}`);
      continue;
    }
    reposKnown += 1;
    const v = r.value;
    openPrs += v.openPrs;
    const over = v.openPrs - v.budget;
    if (over > 0) {
      reposOverBudget += 1;
      moves.push({
        id: `drain:${v.repo}`,
        title: `Land or close ${over} pull requests in ${v.repo} (${v.openPrs} open, budget ${v.budget})`,
        lever: 'convergence', owner: 'agent',
        artifact: 'merged SHAs and closed PR numbers; open count at or under budget',
        impact: Math.min(4, 2 + Math.floor(over / 10)), confidence: 0.75,
        effort: Math.min(5, 1 + Math.ceil(over / 20)),
        evidence: [`${r.source}: ${v.openPrs} open / ${v.drafts} drafts / budget ${v.budget}`],
      });
    }
    if (v.staleDrafts > 0) {
      moves.push({
        id: `harvest:${v.repo}`,
        title: `Harvest ${v.staleDrafts} idle drafts in ${v.repo} into idea cards, then close them`,
        lever: 'convergence', owner: 'agent',
        artifact: 'one idea card per closed draft, each draft reopenable',
        impact: 2, confidence: 0.9, effort: 1,
        evidence: [`${r.source}: ${v.staleDrafts} drafts idle past the stale window`],
      });
    }
  }

  if (darkRepos.length > 0) {
    moves.push({
      id: 'measure-repos',
      title: `Read the pull-request queues of ${darkRepos.length} repo${darkRepos.length === 1 ? '' : 's'} this run could not see`,
      lever: 'measurement', owner: 'agent',
      artifact: 'an evolve run where every declared repo reads "known"',
      impact: Math.min(3, 1 + Math.ceil(darkRepos.length / 2)), confidence: 0.9, effort: 1,
      evidence: darkRepos,
    });
  }

  // ── Standing founder decisions ──────────────────────────────────────────
  for (const d of signals.decisions) {
    decisions.push({ id: d.id, question: d.question, unlocks: d.unlocks, impact: d.impact, evidence: [d.source] });
  }

  const ranked = moves.map(finalize).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  decisions.sort((a, b) => b.impact - a.impact || a.id.localeCompare(b.id));

  return {
    schema: EVOLVE_SCHEMA,
    measuredAt: signals.measuredAt,
    scoreboard: {
      liveProducts: c.status === 'known' ? c.value.liveProducts : null,
      orders: c.status === 'known' ? c.value.orders : null,
      netMinor: c.status === 'known' ? c.value.netMinor : null,
      currency: c.status === 'known' ? c.value.currency : null,
      doorsOpen, doorsKnown, doorsTotal: signals.doors.length,
      reposOverBudget, reposKnown, openPrs, unknownSignals,
    },
    moves: ranked,
    decisions,
  };
}

const n = (v: number | null): string => (v === null ? 'unknown' : String(v));

/** Markdown decision board. Pure. */
export function renderBoard(board: EvolveBoard, top = 7): string {
  const s = board.scoreboard;
  const agentMoves = board.moves.filter((m) => m.owner === 'agent').slice(0, top);
  const founderMoves = board.moves.filter((m) => m.owner === 'founder');
  const lines: string[] = [];
  lines.push(`# Queen evolve board — ${board.measuredAt}`);
  lines.push('');
  lines.push('## Scoreboard');
  lines.push('');
  lines.push(`- Live products: ${n(s.liveProducts)} · orders: ${n(s.orders)} · net: ${s.netMinor === null ? 'unknown' : `${s.netMinor} ${s.currency} (minor units)`}`);
  lines.push(`- Demand doors open: ${s.doorsOpen} of ${s.doorsKnown} measured (${s.doorsTotal} declared)`);
  lines.push(`- Repos over PR budget: ${s.reposOverBudget} of ${s.reposKnown} measured · open PRs: ${s.openPrs}`);
  lines.push(`- Signals that could not be read: ${s.unknownSignals}${s.unknownSignals > 0 ? ' (each is ranked below as a measurement move; unknown is never ok)' : ''}`);
  lines.push('');
  lines.push('## Moves the swarm can make now');
  lines.push('');
  if (agentMoves.length === 0) lines.push('None derived from these signals.');
  agentMoves.forEach((m, i) => {
    lines.push(`${i + 1}. **${m.title}** — score ${m.score} · ${m.lever}`);
    lines.push(`   Done means: ${m.artifact}. Evidence: ${m.evidence.join('; ')}.`);
  });
  lines.push('');
  lines.push('## Only the founder can do these');
  lines.push('');
  if (founderMoves.length === 0 && board.decisions.length === 0) lines.push('Nothing waits on the founder.');
  for (const m of founderMoves) lines.push(`- **${m.title}** — ${m.artifact}. Evidence: ${m.evidence.join('; ')}.`);
  for (const d of board.decisions) lines.push(`- **${d.question}** Unlocks: ${d.unlocks} (impact ${d.impact}/5; ${d.evidence.join('; ')})`);
  lines.push('');
  lines.push('_Read-only. Nothing on this board was merged, posted, bought or deployed by producing it._');
  return lines.join('\n');
}

// ── Collectors (read-only I/O, fail closed) ───────────────────────────────

export interface EvolveTargets {
  repos: { repo: string; budget?: number }[];
  doors: string[];
  commerce?: { rail: 'polar'; organizationId?: string };
  decisions?: OpenDecision[];
  staleDays?: number;
  defaultBudget?: number;
}

export interface CollectEnv {
  githubToken?: string;
  polarToken?: string;
  fetch?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

async function getJson(f: typeof fetch, url: string, headers: Record<string, string>, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const res = await f(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  const body = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  return { status: res.status, body };
}

/** Page cap for one repo's PR list. Past it the count is incomplete and reported unknown, never partial. */
export const MAX_PR_PAGES = 10;

export async function collectRepo(target: { repo: string; budget?: number }, env: CollectEnv, staleDays: number, defaultBudget: number): Promise<Signal<RepoLoad>> {
  const source = `github:${target.repo}`;
  const f = env.fetch ?? fetch;
  const headers: Record<string, string> = { accept: 'application/vnd.github+json', 'user-agent': 'starlight-queen-evolve' };
  if (env.githubToken) headers.authorization = `Bearer ${env.githubToken}`;
  const now = (env.now ?? (() => new Date()))().getTime();
  const staleBefore = now - staleDays * 86_400_000;
  let openPrs = 0, drafts = 0, staleDrafts = 0;
  let exhausted = false;
  try {
    for (let page = 1; page <= MAX_PR_PAGES; page += 1) {
      const { status, body } = await getJson(f, `https://api.github.com/repos/${target.repo}/pulls?state=open&per_page=100&page=${page}`, headers, env.timeoutMs ?? 15_000);
      if (status !== 200 || !Array.isArray(body)) return { status: 'unknown', reason: `GitHub answered ${status}${env.githubToken ? '' : ' (no token set)'}`, source };
      for (const pr of body as { draft?: boolean; updated_at?: string }[]) {
        openPrs += 1;
        if (pr.draft) {
          drafts += 1;
          const t = Date.parse(pr.updated_at ?? '');
          if (Number.isFinite(t) && t < staleBefore) staleDrafts += 1;
        }
      }
      if (body.length < 100) { exhausted = true; break; }
    }
  } catch (e) {
    return { status: 'unknown', reason: `cannot reach GitHub: ${(e as Error).message}`, source };
  }
  if (!exhausted) return { status: 'unknown', reason: `more than ${MAX_PR_PAGES * 100} open PRs; count truncated at the page cap`, source };
  return { status: 'known', value: { repo: target.repo, openPrs, drafts, staleDrafts, budget: target.budget ?? defaultBudget }, source };
}

export async function collectDoor(url: string, env: CollectEnv): Promise<Signal<DoorState>> {
  const f = env.fetch ?? fetch;
  try {
    const res = await f(url, { redirect: 'follow', headers: { 'user-agent': 'starlight-queen-evolve' }, signal: AbortSignal.timeout(env.timeoutMs ?? 15_000) });
    return { status: 'known', value: { url, status: res.status }, source: url };
  } catch (e) {
    return { status: 'unknown', reason: `no answer: ${(e as Error).message}`, source: url };
  }
}

export async function collectPolar(target: EvolveTargets['commerce'], env: CollectEnv): Promise<Signal<CommerceState>> {
  const source = 'polar';
  if (!target) return { status: 'unknown', reason: 'no commerce rail declared in targets', source };
  if (!env.polarToken) return { status: 'unknown', reason: 'POLAR_ACCESS_TOKEN is not set (a read-only token is enough)', source };
  const f = env.fetch ?? fetch;
  const headers = { authorization: `Bearer ${env.polarToken}`, accept: 'application/json' };
  const org = target.organizationId ? `&organization_id=${encodeURIComponent(target.organizationId)}` : '';
  const t = env.timeoutMs ?? 15_000;
  try {
    // Live = unarchived and released (public or private link). Draft products are not purchasable.
    const products = await getJson(f, `https://api.polar.sh/v1/products/?is_archived=false&visibility=public&visibility=private&limit=1${org}`, headers, t);
    // A buyer is a completed payment: pending, draft, void and fully refunded orders are not purchases.
    const orders = await getJson(f, `https://api.polar.sh/v1/orders/?status=paid&status=partially_refunded&limit=100${org}`, headers, t);
    if (products.status !== 200 || orders.status !== 200) return { status: 'unknown', reason: `Polar answered ${products.status}/${orders.status}`, source };
    const pb = products.body as { pagination?: { total_count?: number } };
    const ob = orders.body as { items?: { net_amount?: number; refunded_amount?: number; currency?: string }[]; pagination?: { total_count?: number } };
    const liveProducts = pb.pagination?.total_count;
    const orderCount = ob.pagination?.total_count;
    if (typeof liveProducts !== 'number' || typeof orderCount !== 'number') return { status: 'unknown', reason: 'Polar response had no pagination counts', source };
    // Revenue must cover every paid order, so page until the total is reached; a capped or short read is unknown, not a smaller number.
    const items = [...(ob.items ?? [])];
    for (let page = 2; items.length < orderCount && page <= MAX_PR_PAGES; page++) {
      const next = await getJson(f, `https://api.polar.sh/v1/orders/?status=paid&status=partially_refunded&limit=100&page=${page}${org}`, headers, t);
      if (next.status !== 200) return { status: 'unknown', reason: `Polar answered ${next.status} on orders page ${page}`, source };
      const more = (next.body as typeof ob).items ?? [];
      if (more.length === 0) break;
      items.push(...more);
    }
    if (items.length < orderCount) return { status: 'unknown', reason: `read ${items.length} of ${orderCount} paid orders; revenue would be truncated`, source };
    // Minor units of different currencies cannot be added; report unknown rather than a mislabelled total.
    const currencies = [...new Set(items.map((o) => (o.currency ?? '').toLowerCase()).filter(Boolean))];
    if (currencies.length > 1) return { status: 'unknown', reason: `paid orders span currencies ${currencies.join(', ')}; no single revenue total`, source };
    const fin = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
    const netMinor = items.reduce((sum, o) => sum + Math.max(0, fin(o.net_amount) - fin(o.refunded_amount)), 0);
    return { status: 'known', value: { rail: 'Polar', liveProducts, orders: orderCount, netMinor, currency: currencies[0] ?? 'usd' }, source };
  } catch (e) {
    return { status: 'unknown', reason: `cannot reach Polar: ${(e as Error).message}`, source };
  }
}

export async function collectSignals(targets: EvolveTargets, env: CollectEnv = {}): Promise<EvolveSignals> {
  const staleDays = targets.staleDays ?? 7;
  const defaultBudget = targets.defaultBudget ?? 10;
  const [repos, doors, commerce] = await Promise.all([
    Promise.all(targets.repos.map((r) => collectRepo(r, env, staleDays, defaultBudget))),
    Promise.all(targets.doors.map((d) => collectDoor(d, env))),
    collectPolar(targets.commerce, env),
  ]);
  return {
    schema: EVOLVE_SCHEMA,
    measuredAt: (env.now ?? (() => new Date()))().toISOString(),
    repos, doors, commerce,
    decisions: targets.decisions ?? [],
  };
}

/** Shape check for a saved signals file, so a hand-edited or malformed file cannot pass as measured. */
export function signalsProblems(v: unknown): string[] {
  if (!v || typeof v !== 'object') return ['signals is not an object'];
  const s = v as Record<string, unknown>;
  const p: string[] = [];
  const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  const str = (x: unknown) => typeof x === 'string' && x.trim().length > 0;
  const count = (x: unknown) => typeof x === 'number' && Number.isInteger(x) && x >= 0;
  if (s.schema !== EVOLVE_SCHEMA) p.push(`schema must be ${EVOLVE_SCHEMA}`);
  if (typeof s.measuredAt !== 'string' || Number.isNaN(Date.parse(s.measuredAt))) p.push('measuredAt must be an ISO date');

  const signal = (x: unknown, label: string, value: (v: Record<string, unknown>) => string[]) => {
    if (!obj(x)) { p.push(`${label} must be an object`); return; }
    if (!str(x.source)) p.push(`${label}.source must be a non-empty string`);
    if (x.status === 'unknown') { if (!str(x.reason)) p.push(`${label}.reason must be a non-empty string`); return; }
    if (x.status !== 'known') { p.push(`${label}.status must be "known" or "unknown"`); return; }
    if (!obj(x.value)) { p.push(`${label}.value must be an object`); return; }
    for (const e of value(x.value)) p.push(`${label}.value.${e}`);
  };

  signal(s.commerce, 'commerce', (c) => [
    ...(str(c.rail) ? [] : ['rail must be a non-empty string']),
    ...(str(c.currency) ? [] : ['currency must be a non-empty string']),
    ...(['liveProducts', 'orders'] as const).filter((k) => !count(c[k])).map((k) => `${k} must be a non-negative integer`),
    ...(typeof c.netMinor === 'number' && Number.isFinite(c.netMinor) ? [] : ['netMinor must be a finite number']),
  ]);
  if (!Array.isArray(s.repos)) p.push('repos must be an array');
  else s.repos.forEach((r, i) => signal(r, `repos[${i}]`, (v) => [
    ...(str(v.repo) ? [] : ['repo must be a non-empty string']),
    ...(['openPrs', 'drafts', 'staleDrafts', 'budget'] as const).filter((k) => !count(v[k])).map((k) => `${k} must be a non-negative integer`),
  ]));
  if (!Array.isArray(s.doors)) p.push('doors must be an array');
  else s.doors.forEach((d, i) => signal(d, `doors[${i}]`, (v) => [
    ...(str(v.url) ? [] : ['url must be a non-empty string']),
    ...(typeof v.status === 'number' && Number.isInteger(v.status) && v.status >= 100 && v.status <= 599 ? [] : ['status must be an HTTP status code']),
  ]));
  if (!Array.isArray(s.decisions)) p.push('decisions must be an array');
  else s.decisions.forEach((d, i) => {
    if (!obj(d)) { p.push(`decisions[${i}] must be an object`); return; }
    for (const k of ['id', 'question', 'unlocks', 'source']) if (!str(d[k])) p.push(`decisions[${i}].${k} must be a non-empty string`);
    if (!(typeof d.impact === 'number' && Number.isInteger(d.impact) && d.impact >= 1 && d.impact <= 5)) p.push(`decisions[${i}].impact must be an integer 1–5`);
  });
  return p;
}
