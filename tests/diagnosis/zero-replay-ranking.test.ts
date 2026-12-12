/** Zero-replay causal ranking tests (item 68). */
import { describe, expect, test } from "bun:test";
import { type CausalLink, reconstructPartialOrder } from "../../src/diagnosis/partial-order.js";
import { type RawEvent, normalizeTimeline } from "../../src/diagnosis/timeline.js";
import { rankZeroReplay } from "../../src/diagnosis/zero-replay-ranking.js";

const ev = (id: string, ts_ms: number, precision_ms = 1): RawEvent => ({
	id,
	source: "trace",
	clock: "local",
	ts_ms,
	precision_ms,
	label: id,
});
const orderOf = (raw: RawEvent[], links: CausalLink[] = []) =>
	reconstructPartialOrder(normalizeTimeline(raw).events, links);

describe("rankZeroReplay", () => {
	test("a causally linked predecessor with clear margin is decisive; later events are excluded", () => {
		const order = orderOf(
			[ev("c1", 0), ev("c2", 100), ev("fail", 200), ev("after", 300)],
			[
				{ before: "c1", after: "fail", reason: "parent/child" },
				{ before: "c2", after: "fail", reason: "parent/child" },
			],
		);
		const r = rankZeroReplay(
			"fail",
			[
				{ id: "c1", weight: 10 },
				{ id: "c2", weight: 2 },
				{ id: "after", weight: 50 },
			],
			order,
		);
		expect(r.decisive_cause).toBe("c1");
		expect(r.excluded_after_failure).toEqual(["after"]);
		expect(r.top_k.map((s) => s.members)).toEqual([["c1"], ["c2"]]);
	});

	test("equal-score mutually concurrent candidates form an equivalence set, never an arbitrary winner", () => {
		const order = orderOf(
			[ev("a", 100, 500), ev("b", 100, 500), ev("fail", 5000)],
			[
				{ before: "a", after: "fail", reason: "link" },
				{ before: "b", after: "fail", reason: "link" },
			],
		);
		const r = rankZeroReplay(
			"fail",
			[
				{ id: "a", weight: 5 },
				{ id: "b", weight: 5 },
			],
			order,
		);
		expect(r.top_k[0].members).toEqual(["a", "b"]);
		expect(r.decisive_cause).toBeNull();
		expect(r.not_decisive_reason).toContain("equivalence set");
	});

	test("clock-only precedence is down-weighted and never decisive", () => {
		const order = orderOf([ev("c", 0), ev("fail", 10_000)]);
		const r = rankZeroReplay("fail", [{ id: "c", weight: 10 }], order);
		expect(r.top_k[0]).toMatchObject({ relation: "clock_before", score: 5, decisive: false });
		expect(r.not_decisive_reason).toContain("clock evidence");
	});

	test("a candidate concurrent with the failure is kept but heavily discounted and not decisive", () => {
		const order = orderOf([ev("c", 100, 500), ev("fail", 100, 500)]);
		const r = rankZeroReplay("fail", [{ id: "c", weight: 8 }], order);
		expect(r.top_k[0]).toMatchObject({ relation: "concurrent", score: 2, decisive: false });
		expect(r.not_decisive_reason).toContain("concurrent");
	});

	test("a causal link beats a clock-skewed order: skew that would hide the cause does not exclude it", () => {
		// Clock says the cause happened AFTER the failure; the causal link says before.
		const order = orderOf(
			[ev("fail", 100), ev("cause", 200)],
			[{ before: "cause", after: "fail", reason: "request/response" }],
		);
		const r = rankZeroReplay("fail", [{ id: "cause", weight: 4 }], order);
		expect(r.excluded_after_failure).toEqual([]);
		expect(r.decisive_cause).toBe("cause");
	});

	test("no usable candidates abstains with a reason; invalid weights are unrankable", () => {
		const order = orderOf([ev("fail", 0)]);
		const r = rankZeroReplay(
			"fail",
			[
				{ id: "x", weight: 0 },
				{ id: "ghost", weight: 1 },
			],
			order,
		);
		expect(r.top_k).toEqual([]);
		expect(r.unrankable).toEqual(["ghost", "x"]);
		expect(r.not_decisive_reason).toContain("no rankable");
	});

	test("top-K truncates without hiding the leader's margin check", () => {
		const events = [ev("a", 0), ev("b", 10), ev("c", 20), ev("d", 30), ev("fail", 40)];
		const links = ["a", "b", "c", "d"].map((x) => ({ before: x, after: "fail", reason: "l" }));
		const order = orderOf(events, [
			...links,
			{ before: "a", after: "b", reason: "l" },
			{ before: "b", after: "c", reason: "l" },
			{ before: "c", after: "d", reason: "l" },
		]);
		const r = rankZeroReplay(
			"fail",
			[
				{ id: "a", weight: 9 },
				{ id: "b", weight: 8 },
				{ id: "c", weight: 7 },
				{ id: "d", weight: 6 },
			],
			order,
			2,
		);
		expect(r.top_k).toHaveLength(2);
		expect(r.top_k[0].decisive).toBe(false); // 9/8 < 1.25x margin
		expect(r.not_decisive_reason).toContain("margin");
	});
});
