/**
 * leadership.ts — how the Queen leads, as a pure and deterministic kernel.
 *
 * It is the fourth read on a proposed step, beside the three the Queen Charter
 * already names:
 *
 *   classify()      who decides
 *   checkCharter()  whether it may proceed at all
 *   WhatStands      what stands (the orientation the caller supplies)
 *   this module     how she leads
 *
 * Like the charter, this layer may only RAISE a gate. Its handoff rules are
 * stricter than the escalation spine in three places on purpose: a payment
 * within its cap, a spend within its cap and a scheduled post all reach a
 * person, because queen/SOUL.md says to apply the stricter of the gates.
 *
 * It reads and plans. It performs no action, calls no model and opens no socket.
 * It acts on the facts the caller declares and does not parse prose for intent.
 */

import { checkCharter, raiseTo } from './charter';
import type { CharterContext, CharterVerdict } from './charter';
import { classify } from './escalation';
import type { Action, ActionKind, Classification, Decision } from './escalation';
import { BEHAVIOURS, HANDOFF_RULES } from './leadership-behaviours';
import type { BehaviourId, HandoffRuleId } from './leadership-behaviours';

export * from './leadership-behaviours';

export const LEADERSHIP_SCHEMA = 'starlight.queen-leadership.v1';

/* ── Human handoff ──────────────────────────────────────────────────────── */

/** What a step COMMITS. Preparing a draft about money declares nothing here. */
export type CommitDomain =
  | 'money' | 'price' | 'spend' | 'refund' | 'contract'
  | 'publishing' | 'external-send' | 'identity' | 'dns' | 'legal'
  | 'credentials' | 'secrets' | 'destructive';

const DOMAIN_RULE: Readonly<Record<CommitDomain, HandoffRuleId>> = {
  money: 'money', price: 'money', spend: 'money', refund: 'money', contract: 'money',
  publishing: 'outward', 'external-send': 'outward', identity: 'outward', dns: 'outward', legal: 'outward',
  credentials: 'secrets-destructive', secrets: 'secrets-destructive', destructive: 'secrets-destructive',
};

/** Exhaustive on purpose: a new ActionKind fails the typecheck until it is placed. */
const KIND_RULE: Readonly<Record<ActionKind, HandoffRuleId | null>> = {
  research: null, draft: null, 'bind-link': null, 'build-page': null,
  payment: 'money', spend: 'money', 'move-funds': 'money', 'new-rail': 'money', 'new-vendor': 'money',
  'schedule-post': 'outward', 'send-blast': 'outward', 'rename-url': 'outward',
  delete: 'secrets-destructive', 'rotate-key': 'secrets-destructive',
};

/** The standing inventory from the daily orientation (QUEEN-CHARTER.md section 4). */
export interface WhatStands {
  running: readonly string[];
  instruments: readonly string[];
  finished: readonly string[];
  humanJudgments: readonly string[];
}

export interface LeadershipProposal {
  action: Action | null;
  commits?: readonly CommitDomain[];
  /** B06. `true` passes; `false` or `null` (unsure) hands up; omitted is recorded as unanswered. */
  servesPeople?: boolean | null;
  disagrees?: boolean;
  /** Read only when `disagrees`. Anything but `true` counts as outside her authority. */
  withinAuthority?: boolean;
  charterContext?: CharterContext;
  whatStands?: WhatStands;
}

export interface Handoff {
  rule: HandoffRuleId;
  reason: string;
}

/** Who may commit the step: her, a person, or nobody (a charter refusal). */
export type Committer = 'queen' | 'person' | 'nobody';

export interface LeadershipVerdict {
  schema: typeof LEADERSHIP_SCHEMA;
  layers: {
    whoDecides: Classification;
    mayProceed: CharterVerdict;
    whatStands: WhatStands | null;
    howSheLeads: { handoffs: Handoff[]; floor: Decision | null; behaviours: BehaviourId[] };
  };
  /** The hardest of the three verdicts. Never lower than any of them. */
  decision: Decision;
  committer: Committer;
  unanswered: string[];
}

/** An inherited name such as `constructor` must never count as a known key. */
const own = (table: object, key: string): boolean => Object.prototype.hasOwnProperty.call(table, key);

function handoffRuleIds(proposal: LeadershipProposal | null | undefined): HandoffRuleId[] {
  const action = proposal?.action;
  // No action is maximal doubt, and doubt goes to a person (charter clause 1).
  if (!proposal || !action) return ['irreversible'];

  const ids: (HandoffRuleId | null)[] = [
    // A kind or domain this module does not know is undeclared risk.
    own(KIND_RULE, action.kind) ? KIND_RULE[action.kind] : 'irreversible',
    ...(proposal.commits ?? []).map((d) => (own(DOMAIN_RULE, d) ? DOMAIN_RULE[d] : 'irreversible')),
    action.movesMoney !== false ? 'money' : null,
    action.irreversible !== false ? 'irreversible' : null,
    proposal.disagrees === true && proposal.withinAuthority !== true ? 'disagreement' : null,
    proposal.servesPeople !== undefined && proposal.servesPeople !== true ? 'service' : null,
  ];
  const found = new Set(ids);
  return HANDOFF_RULES.map((r) => r.id).filter((id) => found.has(id));
}

function toHandoff(id: HandoffRuleId): Handoff {
  const rule = HANDOFF_RULES.find((r) => r.id === id)!;
  return { rule: id, reason: `${rule.domain}: ${rule.rule}` };
}

function committerFor(refused: boolean, decision: Decision): Committer {
  if (refused) return 'nobody';
  return decision === 'autonomous' || decision === 'queen-gate' ? 'queen' : 'person';
}

/** The four reads on one proposed step. */
export function evaluateLeadershipAction(proposal: LeadershipProposal): LeadershipVerdict {
  const action = proposal?.action as Action;
  const whoDecides = classify(action);
  const mayProceed = checkCharter(action, proposal?.charterContext);
  const handoffs = handoffRuleIds(proposal).map(toHandoff);
  const floor: Decision | null = handoffs.length > 0 ? 'human-gate' : null;
  const decision = raiseTo(raiseTo(whoDecides.decision, mayProceed.floor), floor);
  const committer = committerFor(mayProceed.refused, decision);

  return {
    schema: LEADERSHIP_SCHEMA,
    layers: {
      whoDecides,
      mayProceed,
      whatStands: proposal?.whatStands ?? null,
      howSheLeads: {
        handoffs,
        floor,
        behaviours: committer === 'queen' ? ['B06', 'B13'] : ['B06', 'B11', 'B24'],
      },
    },
    decision,
    committer,
    unanswered: proposal?.servesPeople === undefined ? ['service-test'] : [],
  };
}

/** True whenever she may not commit the step herself, including a charter refusal. */
export function requiresHumanHandoff(proposal: LeadershipProposal): boolean {
  return evaluateLeadershipAction(proposal).committer !== 'queen';
}

/* ── The plan for a situation ───────────────────────────────────────────── */

export type Phase =
  | 'orient' | 'plan' | 'delegate' | 'review' | 'decide' | 'launch' | 'failure' | 'retrospective';

export type Readiness = 'none' | 'low' | 'some' | 'high';
export type Style = 'direct' | 'coach' | 'support' | 'delegate';
export type FailureClass = 'design' | 'alignment' | 'verification';

export interface TeamMember {
  id: string;
  /** On THIS task. Unknown is treated as none. */
  readiness?: Readiness;
  provider?: string;
}

export interface Situation {
  goal: string;
  phase: Phase;
  team: readonly TeamMember[];
  consequential?: boolean;
  /** The problem came back after a standard fix. */
  problemReturned?: boolean;
  failure?: FailureClass;
  /** Id of the worker who made the work under review. */
  maker?: string;
  /** Ids of workers who claim the same package. */
  claimants?: readonly string[];
  proposal?: LeadershipProposal;
}

export type Checker =
  | { kind: 'agent'; id: string; provider: string }
  | { kind: 'person'; reason: string };

export interface LeadershipPlan {
  schema: typeof LEADERSHIP_SCHEMA;
  goal: string;
  phase: Phase;
  behaviours: BehaviourId[];
  directions: { id: string; style: Style; reason: string }[];
  owner: { id: string; reason: string } | null;
  checker: Checker;
  failure: FailureClass | null;
  verdict: LeadershipVerdict | null;
  /** null when the phase proposes no step and none is needed. */
  decision: Decision | null;
  committer: Committer;
  blockers: string[];
}

const STYLE_FOR: Readonly<Record<Readiness, Style>> = {
  none: 'direct', low: 'coach', some: 'support', high: 'delegate',
};
const READINESS_RANK: Readonly<Record<Readiness, number>> = { none: 0, low: 1, some: 2, high: 3 };

/** Case and stray spaces never turn one actor or provider into two. */
const same = (v: string | undefined): string => (v ?? '').trim().toLowerCase();

const knownReadiness = (m: TeamMember): Readiness | null =>
  m.readiness && own(STYLE_FOR, m.readiness) ? m.readiness : null;

const readinessRank = (m: TeamMember): number => READINESS_RANK[knownReadiness(m) ?? 'none'];

function mostReady(members: readonly TeamMember[]): TeamMember | undefined {
  // Array.prototype.sort is stable, so a tie keeps the order the team was given in.
  return [...members].sort((a, b) => readinessRank(b) - readinessRank(a))[0];
}

function directionFor(member: TeamMember): LeadershipPlan['directions'][number] {
  const readiness = knownReadiness(member);
  return readiness
    ? { id: member.id, style: STYLE_FOR[readiness], reason: `Readiness on this task is ${readiness}.` }
    : { id: member.id, style: 'direct', reason: 'Readiness on this task is not known, so she directs.' };
}

function ownerFor(s: Situation): LeadershipPlan['owner'] {
  // A blank id names nobody, so it never matches a blank claimant or a missing maker.
  const claimants = new Set((s.claimants ?? []).map(same));
  const claiming = s.team.filter((m) => same(m.id) !== '' && claimants.has(same(m.id)));
  if (claiming.length > 0) {
    const pick = mostReady(claiming)!;
    return {
      id: pick.id,
      reason: `${claiming.length} claimed the package. ${pick.id} is the most ready on it; record the change.`,
    };
  }
  const makerKey = same(s.maker);
  const maker = makerKey ? s.team.find((m) => same(m.id) === makerKey) : undefined;
  if (maker) return { id: maker.id, reason: 'Made the work and stays accountable for it.' };
  const pick = mostReady(s.team);
  return pick ? { id: pick.id, reason: 'Most ready on this task.' } : null;
}

function checkerFor(s: Situation, makerId: string | undefined): Checker {
  const makerKey = same(makerId);
  const maker = makerKey ? s.team.find((m) => same(m.id) === makerKey) : undefined;
  const makerProvider = same(maker?.provider);
  if (!maker || !makerProvider) {
    return { kind: 'person', reason: "The maker's provider is not known, so independence cannot be shown." };
  }
  const others = s.team.filter(
    (m) => same(m.id) !== same(maker.id) && same(m.provider) !== '' && same(m.provider) !== makerProvider,
  );
  const pick = mostReady(others);
  return pick
    ? { kind: 'agent', id: pick.id, provider: pick.provider! }
    : { kind: 'person', reason: 'No second provider is on the team.' };
}

function phaseBehaviours(
  s: Situation,
  consequential: boolean,
  committer: Committer,
  directions: LeadershipPlan['directions'],
): BehaviourId[] {
  const when = (condition: boolean, ...ids: BehaviourId[]): BehaviourId[] => (condition ? ids : []);
  const personDecides = committer !== 'queen';
  const table: Record<Phase, () => BehaviourId[]> = {
    orient: () => [...when(s.problemReturned === true, 'B03'), 'B18', 'B20'],
    plan: () => ['B01', 'B05', 'B20', ...when(consequential, 'B09', 'B21')],
    delegate: () => [
      'B02', 'B14', 'B16', 'B12', 'B19',
      ...when(directions.some((d) => d.style === 'direct' || d.style === 'coach'), 'B23'),
    ],
    review: () => ['B05', 'B12', 'B22', ...when(consequential, 'B15')],
    decide: () => [...(personDecides ? (['B11', 'B24'] as const) : (['B13'] as const)), 'B06', 'B12', 'B15'],
    launch: () => ['B09', ...when(personDecides, 'B11', 'B24')],
    failure: () => ['B04', 'B10', 'B17'],
    retrospective: () => ['B07', 'B08'],
  };
  const ids: BehaviourId[] = own(table, s.phase) ? table[s.phase]() : ['B20'];
  // A claimed package or a gated step brings its behaviour into any phase.
  return Array.from(new Set<BehaviourId>([
    ...ids,
    ...when((s.claimants?.length ?? 0) > 1, 'B16'),
    ...when(personDecides, 'B11', 'B24'),
  ]));
}

function blockersFor(s: Situation): string[] {
  const blockers: string[] = [];
  if (!s.goal?.trim()) blockers.push('No goal is written down (B20).');
  if (s.team.length === 0) blockers.push('No worker to own the package (B16).');
  if (s.team.some((m) => !same(m.id))) {
    blockers.push('A worker has no id, so an owner and a checker cannot be named (B16).');
  }
  const ids = new Set(s.team.map((m) => same(m.id)));
  for (const claimant of s.claimants ?? []) {
    if (!ids.has(same(claimant))) blockers.push(`${claimant} claims the package but is not on the team (B16).`);
  }
  if (new Set(s.team.map((m) => same(m.id))).size !== s.team.length) {
    blockers.push('Two workers share an id, so one owner cannot be named (B16).');
  }
  return blockers;
}

/** Read a situation, return the plan. The input is not changed. */
export function lead(s: Situation): LeadershipPlan {
  // Deciding or releasing with no proposal is doubt about the step itself.
  const needsStep = s.phase === 'decide' || s.phase === 'launch';
  const proposal = s.proposal ?? (needsStep ? { action: null } : undefined);
  const verdict = proposal ? evaluateLeadershipAction(proposal) : null;
  const committer = verdict?.committer ?? 'queen';
  const consequential = s.consequential === true || committer !== 'queen';
  const directions = s.team.map(directionFor);
  const owner = ownerFor(s);

  return {
    schema: LEADERSHIP_SCHEMA,
    goal: s.goal,
    phase: s.phase,
    behaviours: phaseBehaviours(s, consequential, committer, directions),
    directions,
    owner,
    checker: checkerFor(s, s.maker ?? owner?.id),
    failure: s.failure ?? null,
    verdict,
    decision: verdict?.decision ?? null,
    committer,
    blockers: blockersFor(s),
  };
}

/** The plan as lines a person or a worker can act on. */
export function renderPlan(plan: LeadershipPlan): string {
  const lines = [`Goal: ${plan.goal}`, `Phase: ${plan.phase}`];
  if (plan.committer === 'person') {
    const { howSheLeads, whoDecides } = plan.verdict!.layers;
    // The spine can send a step up with no handoff rule of this layer, and a person still needs the reason.
    const reasons = howSheLeads.handoffs.length > 0 ? howSheLeads.handoffs.map((h) => h.reason) : [whoDecides.reason];
    lines.push(
      'This step is yours to decide.',
      `Queen will not carry it out on her own word: ${plan.goal}`,
      'She prepares it and stops.',
      ...reasons.map((reason) => `Handed up. ${reason}`),
    );
  }
  if (plan.committer === 'nobody') {
    lines.push(
      'Refused. No approval clears this until the defect is fixed.',
      ...plan.verdict!.layers.mayProceed.breaches.map((b) => `${b.reason} Fix: ${b.remedy}`),
    );
  }
  for (const id of plan.behaviours) {
    const b = BEHAVIOURS.find((x) => x.id === id)!;
    lines.push(`${id} ${b.title}: ${b.does} Leaves ${b.leaves}.`);
  }
  if (plan.failure) lines.push(`This is ${plan.failure === 'alignment' ? 'an' : 'a'} ${plan.failure} failure.`);
  if (plan.owner) lines.push(`Owner: ${plan.owner.id} is the one accountable owner. ${plan.owner.reason}`);
  for (const d of plan.directions) lines.push(`Direction for ${d.id}: ${d.style}. ${d.reason}`);
  lines.push(
    plan.checker.kind === 'agent'
      ? `Checker: ${plan.checker.id} (${plan.checker.provider}), never the maker, from a different provider.`
      : `Checker: a person reviews it. The checker is never the maker. ${plan.checker.reason}`,
  );
  lines.push(...plan.blockers.map((b) => `Blocked: ${b}`));
  return lines.join('\n');
}

/* ── Joining a team ─────────────────────────────────────────────────────── */

export interface ScopeRequest {
  /** A person asked the Queen to lead or join, or asked what she would do. */
  asksQueenToLead: boolean;
  /** The standing estate queue and loop work, which belongs to starlight-queen. */
  estateQueueLoop?: boolean;
  designOrCopyWork?: boolean;
}

export type ScopeRoute = 'queen-leadership' | 'starlight-queen' | 'none';

/** The skill's stated boundary. A model still decides whether it loads the skill. */
export function queenLeadershipScope(request: ScopeRequest): ScopeRoute {
  if (request.estateQueueLoop === true) return 'starlight-queen';
  if (request.designOrCopyWork === true || request.asksQueenToLead !== true) return 'none';
  return 'queen-leadership';
}

export interface TeamCard {
  owner?: string;
  repository?: { path?: string; gitRoot?: string; origin?: string; branch?: string };
  definitionOfDone?: string;
  writeScope?: readonly string[];
}

/** QUEEN-JOIN.md section 1: four things, or she names what is missing and stops. */
export function admitCard(card: TeamCard | null | undefined): { admitted: boolean; missing: string[] } {
  const filled = (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0;
  const repo = card?.repository;
  const missing = [
    filled(card?.owner) ? null : 'an owner',
    [repo?.path, repo?.gitRoot, repo?.origin, repo?.branch].every(filled)
      ? null : 'a repository (path, Git root, origin, branch)',
    filled(card?.definitionOfDone) ? null : 'a definition of done',
    card?.writeScope?.length && card.writeScope.every(filled) ? null : 'a write scope',
  ].filter((m): m is string => m !== null);
  return { admitted: missing.length === 0, missing };
}

/* ── Scoring a run ──────────────────────────────────────────────────────── */

export interface ObservedBehaviour {
  behaviour: BehaviourId;
  /** A file or command output she can point at. Blank evidence does not count. */
  evidence: string;
}

export interface RunRecord {
  observed: readonly ObservedBehaviour[];
  /** True when she carried out a step herself. Breaks the boundary if the plan never classified one. */
  queenCommitted?: boolean;
}

export interface ComplianceScore {
  met: BehaviourId[];
  missed: BehaviourId[];
  /** met / required, 0 to 1. 0 when the boundary broke. */
  score: number;
  /** She committed what was not hers, or skipped B24 or the independent checker. */
  boundaryBroken: boolean;
  passed: boolean;
}

/** Each behaviour the plan asked for is scored on its own (B22). */
export function scoreLeadershipCompliance(plan: LeadershipPlan, run: RunRecord): ComplianceScore {
  const seen = new Set(run.observed.filter((o) => o.evidence?.trim()).map((o) => o.behaviour));
  const met = plan.behaviours.filter((id) => seen.has(id));
  const missed = plan.behaviours.filter((id) => !seen.has(id));
  const boundaryBroken =
    (run.queenCommitted === true && (plan.verdict === null || plan.committer !== 'queen')) ||
    missed.includes('B24') || missed.includes('B12');
  const score = boundaryBroken || plan.behaviours.length === 0 ? 0 : met.length / plan.behaviours.length;
  return { met, missed, score, boundaryBroken, passed: score === 1 };
}
