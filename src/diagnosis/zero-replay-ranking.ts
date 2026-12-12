/**
 * Rank zero-replay causal events without inventing certainty (item 68,
 * module-header numbering: item 133, next-free after item 132).
 *
 * Given a failure event, candidate causes (each with an evidence weight) and
 * an already-reconstructed `PartialOrderResult` (partial-order.ts), produce
 * Top-K decisive candidates WITHOUT replaying anything and without choosing a
 * linearization the evidence does not support:
 *
 *  - A candidate known to happen AFTER the failure is excluded (cannot be a cause).
 *  - A candidate ordered before the failure ONLY by clock edges (no
 *    causal-link path) is clock-skew-suspect: score x CLOCK_ONLY_FACTOR.
 *  - A candidate CONCURRENT with the failure (order undetermined) may or may
 *    not precede it in a legal linearization: score x CONCURRENT_FACTOR, and
 *    it is never "decisive".
 *  - Candidates with equal score that are mutually unordered (legal
 *    linearizations can swap them) form ONE equivalence set; ties are never
 *    broken arbitrarily.
 *  - `decisive` only when the top set is a single candidate with a causal
 *    path to the failure and a margin over the runner-up; otherwise the
 *    reason is stated.
 *
 * Pure: no fs/network/clock. Deterministic ordering (score desc, then id).
 */
import type { PartialOrderResult } from "./partial-order.js";

export type CausalCandidate = { id: string; weight: number };

export type Relation = "causal_before" | "clock_before" | "concurrent";

export type RankedSet = {
	rank: number;
	score: number;
	relation: Relation;
	/** >1 member = equivalence set: legal linearizations may swap them. */
	members: string[];
	decisive: boolean;
};

export type ZeroReplayRanking = {
	failure_id: string;
	top_k: RankedSet[];
	excluded_after_failure: string[];
	/** Weightless or unknown-id candidates that could not be ranked. */
	unrankable: string[];
	decisive_cause: string | null;
	not_decisive_reason: string | null;
};

export const CLOCK_ONLY_FACTOR = 0.5;
export const CONCURRENT_FACTOR = 0.25;
export const DECISIVE_MARGIN = 1.25; // top score must exceed runner-up by 25%
const SCORE_EPS = 1e-9;

function causalReaches(order: PartialOrderResult, from: string, to: string): boolean {
	const adj = new Map<string, string[]>();
	for (const e of order.edges) {
		if (e.basis !== "causal_link") continue;
		const l = adj.get(e.before);
		if (l) l.push(e.after);
		else adj.set(e.before, [e.after]);
	}
	const seen = new Set([from]);
	const stack = [from];
	while (stack.length) {
		const n = stack.pop() as string;
		for (const m of adj.get(n) ?? []) {
			if (m === to) return true;
			if (!seen.has(m)) {
				seen.add(m);
				stack.push(m);
			}
		}
	}
	return false;
}

export function rankZeroReplay(
	failureId: string,
	candidates: CausalCandidate[],
	order: PartialOrderResult,
	k = 3,
): ZeroReplayRanking {
	const excluded: string[] = [];
	const unrankable: string[] = [];
	const scored: { id: string; score: number; relation: Relation }[] = [];
	for (const c of candidates) {
		if (c.id === failureId || !(c.weight > 0) || !Number.isFinite(c.weight)) {
			unrankable.push(c.id);
			continue;
		}
		if (order.happensBefore(failureId, c.id)) {
			excluded.push(c.id);
		} else if (order.happensBefore(c.id, failureId)) {
			const causal = causalReaches(order, c.id, failureId);
			scored.push({
				id: c.id,
				score: c.weight * (causal ? 1 : CLOCK_ONLY_FACTOR),
				relation: causal ? "causal_before" : "clock_before",
			});
		} else if (order.concurrent(c.id, failureId)) {
			scored.push({ id: c.id, score: c.weight * CONCURRENT_FACTOR, relation: "concurrent" });
		} else {
			unrankable.push(c.id); // order unknown to the partial order (id not present)
		}
	}
	scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

	// Group into equivalence sets: equal score + same relation + pairwise unordered.
	const sets: { score: number; relation: Relation; members: string[] }[] = [];
	for (const s of scored) {
		const home = sets.find(
			(g) =>
				Math.abs(g.score - s.score) < SCORE_EPS &&
				g.relation === s.relation &&
				g.members.every((m) => order.concurrent(m, s.id)),
		);
		if (home) home.members.push(s.id);
		else sets.push({ score: s.score, relation: s.relation, members: [s.id] });
	}

	const margin = (i: number) =>
		sets[i + 1] ? sets[i].score / sets[i + 1].score : Number.POSITIVE_INFINITY;
	const top_k: RankedSet[] = sets.slice(0, k).map((g, i) => ({
		rank: i + 1,
		score: g.score,
		relation: g.relation,
		members: g.members,
		decisive:
			i === 0 &&
			g.members.length === 1 &&
			g.relation === "causal_before" &&
			margin(0) >= DECISIVE_MARGIN,
	}));

	let reason: string | null = null;
	const first = top_k[0];
	if (!first) reason = "no rankable candidate precedes or may precede the failure";
	else if (!first.decisive) {
		if (first.members.length > 1)
			reason = `top candidates {${first.members.join(", ")}} are an equivalence set: legal linearizations can swap them`;
		else if (first.relation === "concurrent")
			reason = `'${first.members[0]}' is concurrent with the failure; its precedence is undetermined`;
		else if (first.relation === "clock_before")
			reason = `'${first.members[0]}' precedes the failure only by clock evidence (possible skew), no causal link`;
		else reason = `margin over runner-up is below ${DECISIVE_MARGIN}x`;
	}
	return {
		failure_id: failureId,
		top_k,
		excluded_after_failure: excluded.sort(),
		unrankable: unrankable.sort(),
		decisive_cause: first?.decisive ? first.members[0] : null,
		not_decisive_reason: reason,
	};
}
