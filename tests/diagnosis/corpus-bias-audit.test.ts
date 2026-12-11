/** Corpus selection-bias and coverage audit (item 67). */
import { describe, expect, test } from "bun:test";
import { type CorpusRecord, auditCorpus } from "../../src/diagnosis/corpus-bias-audit.js";

function rec(over: Partial<CorpusRecord>, n = 1): CorpusRecord[] {
	const base: CorpusRecord = {
		workflow: "w",
		executor: "e",
		fault: "f",
		version: "v1",
		provider: "p",
		outcome: "success",
	};
	return Array.from({ length: n }, () => ({ ...base, ...over }));
}

describe("auditCorpus", () => {
	test("a fully covered, unfiltered corpus is acceptable", () => {
		const recs = [
			...rec({ provider: "p1", outcome: "success" }),
			...rec({ provider: "p1", outcome: "failure" }),
			...rec({ provider: "p2", outcome: "success" }),
			...rec({ provider: "p2", outcome: "failure" }),
		];
		const a = auditCorpus(recs);
		expect(a.missing_cell_count).toBe(0);
		expect(a.conditional_filters).toEqual([]);
		expect(a.claim_acceptable).toBe(true);
	});

	test("missing workflow x provider x outcome cells are listed as unmeasured, not zero", () => {
		const recs = [
			...rec({ provider: "p1", outcome: "success" }),
			...rec({ provider: "p1", outcome: "failure" }),
			...rec({ provider: "p2", outcome: "success" }),
		];
		const a = auditCorpus(recs);
		expect(a.missing_cell_count).toBe(1);
		expect(a.missing_cells[0]).toMatchObject({ outcome: "failure", cell: { provider: "p2" } });
		expect(a.claim_acceptable).toBe(false);
		expect(
			auditCorpus(recs, { min_coverage: 0.5 }).reasons.some((r) => r.startsWith("coverage")),
		).toBe(false);
	});

	test("a dimension value that only ever succeeded is flagged as outcome-conditional filtering", () => {
		const recs = [
			...rec({ provider: "p1", outcome: "success" }),
			...rec({ provider: "p1", outcome: "failure" }),
			...rec({ provider: "p2", outcome: "success" }, 5),
		];
		const f = auditCorpus(recs).conditional_filters;
		expect(f).toContainEqual({ dimension: "provider", value: "p2", only_outcome: "success", n: 5 });
	});

	test("detects a classic Simpson reversal across a stratifying dimension", () => {
		// Version v2 wins in each workflow, but v1 wins pooled (v1 mostly ran on the easy workflow).
		const mk = (version: string, workflow: string, ok: number, bad: number) => [
			...rec({ version, workflow, outcome: "success" }, ok),
			...rec({ version, workflow, outcome: "failure" }, bad),
		];
		const recs = [
			...mk("v1", "easy", 81, 6),
			...mk("v1", "hard", 6, 25),
			...mk("v2", "easy", 23, 1),
			...mk("v2", "hard", 55, 71),
		];
		const s = auditCorpus(recs).simpson_reversals.find(
			(x) => x.arm_dimension === "version" && x.stratum_dimension === "workflow",
		);
		expect(s).toMatchObject({
			arms: ["v1", "v2"],
			pooled_better_arm: "v1",
			strata_better_arm: "v2",
			comparable_strata: 2,
		});
	});

	test("no reversal when strata agree with the pooled direction, and thin strata are not compared", () => {
		const recs = [
			...rec({ version: "v1", workflow: "a", outcome: "success" }, 5),
			...rec({ version: "v2", workflow: "a", outcome: "failure" }, 5),
			...rec({ version: "v1", workflow: "b", outcome: "success" }, 5),
			...rec({ version: "v2", workflow: "b", outcome: "failure" }, 5),
		];
		expect(auditCorpus(recs).simpson_reversals).toEqual([]);
		expect(
			auditCorpus([...rec({ version: "v1" }, 1), ...rec({ version: "v2", outcome: "failure" }, 1)])
				.simpson_reversals,
		).toEqual([]);
	});

	test("an empty corpus is never acceptable", () => {
		const a = auditCorpus([]);
		expect(a.claim_acceptable).toBe(false);
		expect(a.reasons).toContain("corpus is empty");
	});
});
