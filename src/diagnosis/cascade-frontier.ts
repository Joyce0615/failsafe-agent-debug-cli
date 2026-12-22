/**
 * Reconstruct cascade frontiers (item 79, module-header numbering: item
 * 142, next-free after item 141 from item 78's `monotone-contract.ts`).
 *
 * `causal-graph.ts` (item 38) already ranks root causes within one
 * snapshot and already computes, per root, `downstream_failures` (a
 * COUNT of reachable failed nodes) and `evidence_path` (one linear chain
 * from root to its deepest failed symptom). Neither is the thing this
 * item asks for: a single caller-facing report naming the ONE first
 * failure, every propagation EDGE that carries the fault forward (not
 * just a count), and the FRONTIER of nodes actually affected — without
 * double-counting a node that is reachable from the first root through
 * more than one path, and without silently including a second,
 * independent root's own failures as if they cascaded from the first.
 * `grep -rln "cascade.*frontier\|frontier\|propagation.*edge" src
 * --include="*.ts" -i` before this module returned nothing (the two
 * incidental `cascade`/`frontier`-adjacent hits elsewhere — `custody.ts`'s
 * "cascades" prose and `trace/normalize.ts`'s unrelated usage — are not
 * this shape).
 *
 * `buildCascadeFrontier` takes an already-built `CausalGraph` (reused
 * UNMODIFIED, never re-derived) and the already-computed `CausalRanking`
 * from `rankRootCauses` (same discipline). It reports ONLY the cascade
 * rooted at the SINGLE earliest root cause (`ranking.root_causes[0]`,
 * which `rankRootCauses` itself already orders earliest-first) — a
 * caller with multiple independent chains gets `null` back rather than a
 * report that silently picks one arbitrarily, mirroring `causal-graph.
 * ts`'s own `uncertainty` string for "multiple independent failure
 * chains detected."
 *
 * The frontier is built with a visited-set BFS over `downstream` edges
 * starting at the first root — every edge traversed is recorded in
 * `propagation_edges` EXACTLY ONCE regardless of how many paths reach its
 * target node (the visited-set check prevents a diamond-shaped cascade
 * from inflating the edge list), and `affected_frontier` lists every
 * FAILED node reached, each exactly once, in the order first discovered
 * (deterministic BFS, not re-sorted by any other key) — the same
 * "report each distinct fact once" discipline this project already
 * applies elsewhere to avoid double-counting repeated symptoms as
 * independent root causes (`retry-amplification.ts`, item 58).
 *
 * Pure: no fs/network/process/clock. Caller supplies the already-built
 * `CausalGraph` and `CausalRanking`; this module never re-derives either.
 */
import type { CausalEdge, CausalGraph, CausalRanking } from "./causal-graph.js";

export type CascadeFrontier = {
	first_failure: string;
	/** Every edge traversed while propagating the cascade, each listed exactly once. */
	propagation_edges: CausalEdge[];
	/** Every distinct failed node reached from the first failure, in discovery order. */
	affected_frontier: string[];
};

/**
 * Build the cascade frontier rooted at the single earliest root cause.
 * Returns `null` when there is no root cause at all, or when more than
 * one independent failure chain was detected (`ranking.uncertainty`
 * names it; this function reads that signal directly rather than
 * recomputing independence itself) — reporting one cascade as if it
 * were the whole picture would misrepresent the evidence.
 */
export function buildCascadeFrontier(
	graph: CausalGraph,
	ranking: CausalRanking,
): CascadeFrontier | null {
	if (ranking.root_causes.length === 0) return null;
	const multipleChains = ranking.uncertainty.some((u) => u.includes("independent failure chains"));
	if (multipleChains) return null;

	const first = ranking.root_causes[0].node_id;
	const visited = new Set<string>([first]);
	const propagationEdges: CausalEdge[] = [];
	const affectedFrontier: string[] = [];
	const queue = [first];

	while (queue.length > 0) {
		const current = queue.shift()!;
		for (const to of graph.downstream.get(current) ?? []) {
			const edge = graph.edges.find((e) => e.from === current && e.to === to);
			if (edge) propagationEdges.push(edge);
			if (visited.has(to)) continue;
			visited.add(to);
			if (graph.nodes.get(to)?.status === "failed") {
				affectedFrontier.push(to);
			}
			queue.push(to);
		}
	}

	return {
		first_failure: first,
		propagation_edges: propagationEdges,
		affected_frontier: affectedFrontier,
	};
}

/** Render a cascade frontier as a multi-line text report. */
export function renderCascadeFrontier(frontier: CascadeFrontier): string {
	const lines = [
		`First failure: ${frontier.first_failure}`,
		`Propagation edges: ${frontier.propagation_edges.length}`,
		...frontier.propagation_edges.map((e) => `  ${e.from} -> ${e.to} (${e.type})`),
		`Affected frontier (${frontier.affected_frontier.length}): ${frontier.affected_frontier.join(", ")}`,
	];
	return lines.join("\n");
}
