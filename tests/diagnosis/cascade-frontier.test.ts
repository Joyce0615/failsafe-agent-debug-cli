/** Cascade frontier reconstruction tests (item 79). */
import { describe, expect, test } from "bun:test";
import {
	buildCascadeFrontier,
	renderCascadeFrontier,
} from "../../src/diagnosis/cascade-frontier.js";
import {
	type CausalEdge,
	type CausalNode,
	buildCausalGraph,
	rankRootCauses,
} from "../../src/diagnosis/causal-graph.js";

function node(id: string, status: CausalNode["status"], ts: number): CausalNode {
	return { id, kind: "service", status, ts };
}

describe("buildCascadeFrontier", () => {
	test("a linear cascade reports the first failure, its edges, and the affected frontier", () => {
		const nodes = [node("a", "failed", 1), node("b", "failed", 2), node("c", "failed", 3)];
		const edges: CausalEdge[] = [
			{ from: "a", to: "b", type: "causes" },
			{ from: "b", to: "c", type: "causes" },
		];
		const graph = buildCausalGraph(nodes, edges);
		const ranking = rankRootCauses(graph);
		const frontier = buildCascadeFrontier(graph, ranking);
		expect(frontier).not.toBeNull();
		expect(frontier?.first_failure).toBe("a");
		expect(frontier?.affected_frontier).toEqual(["b", "c"]);
		expect(frontier?.propagation_edges).toHaveLength(2);
	});

	test("a diamond-shaped cascade reaching one node through two paths does not double-count that node", () => {
		const nodes = [
			node("a", "failed", 1),
			node("b", "failed", 2),
			node("c", "failed", 2),
			node("d", "failed", 3),
		];
		const edges: CausalEdge[] = [
			{ from: "a", to: "b", type: "causes" },
			{ from: "a", to: "c", type: "causes" },
			{ from: "b", to: "d", type: "causes" },
			{ from: "c", to: "d", type: "causes" },
		];
		const graph = buildCausalGraph(nodes, edges);
		const ranking = rankRootCauses(graph);
		const frontier = buildCascadeFrontier(graph, ranking);
		expect(frontier?.affected_frontier.filter((id) => id === "d")).toHaveLength(1);
		expect(frontier?.propagation_edges).toHaveLength(4);
	});

	test("returns null when there is no root cause at all", () => {
		const graph = buildCausalGraph([node("a", "ok", 1)], []);
		const ranking = rankRootCauses(graph);
		expect(buildCascadeFrontier(graph, ranking)).toBeNull();
	});

	test("returns null when multiple independent failure chains were detected", () => {
		const nodes = [
			node("a", "failed", 1),
			node("b", "failed", 2),
			node("x", "failed", 1),
			node("y", "failed", 2),
		];
		const edges: CausalEdge[] = [
			{ from: "a", to: "b", type: "causes" },
			{ from: "x", to: "y", type: "causes" },
		];
		const graph = buildCausalGraph(nodes, edges);
		const ranking = rankRootCauses(graph);
		expect(ranking.root_causes.length).toBeGreaterThan(1);
		expect(buildCascadeFrontier(graph, ranking)).toBeNull();
	});

	test("rendering mentions the first failure and every frontier node", () => {
		const nodes = [node("a", "failed", 1), node("b", "failed", 2)];
		const edges: CausalEdge[] = [{ from: "a", to: "b", type: "causes" }];
		const graph = buildCausalGraph(nodes, edges);
		const ranking = rankRootCauses(graph);
		const frontier = buildCascadeFrontier(graph, ranking)!;
		const rendered = renderCascadeFrontier(frontier);
		expect(rendered).toContain("First failure: a");
		expect(rendered).toContain("b");
	});
});
