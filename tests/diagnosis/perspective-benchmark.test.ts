/** Multi-perspective calibration benchmark tests (item 70). */
import { describe, expect, test } from "bun:test";
import {
	type AttributionPrediction,
	type AttributionTruth,
	type Perspective,
	type PerspectiveRun,
	benchmarkPerspectives,
	scoreRun,
	subsetKey,
} from "../../src/diagnosis/perspective-benchmark.js";

const truth: AttributionTruth[] = Array.from({ length: 10 }, (_, i) => ({
	case_id: `c${i}`,
	agent: "A",
	step: `s${i}`,
}));
function run(
	perspectives: Perspective[],
	make: (i: number) => AttributionPrediction | null,
	conf = 0.9,
): PerspectiveRun {
	return {
		perspectives,
		predictions: truth
			.map((t, i) => make(i) ?? { case_id: t.case_id, agent: null, step: null, confidence: 0 })
			.map((p, i) => ({
				...p,
				case_id: `c${i}`,
				confidence: p.agent === null ? 0 : (p.confidence ?? conf),
			})),
	};
}
const right = (i: number): AttributionPrediction => ({
	case_id: `c${i}`,
	agent: "A",
	step: `s${i}`,
	confidence: 0.9,
});

describe("scoreRun strict attribution", () => {
	test("right agent with wrong step earns no credit", () => {
		const r = run(["agent"], (i) =>
			i < 5 ? right(i) : { case_id: `c${i}`, agent: "A", step: "wrong", confidence: 0.9 },
		);
		const s = scoreRun(r, truth);
		expect(s.strict_accuracy).toBe(0.5);
		expect(s.answered_accuracy).toBe(0.5);
	});

	test("abstention counts as not correct but costs nothing; utility credits it over wrong answers", () => {
		const abstain = scoreRun(
			run(["tool"], () => null),
			truth,
		);
		expect(abstain).toMatchObject({
			coverage: 0,
			strict_accuracy: 0,
			abstention_utility: 0,
			ece: null,
		});
		const guess = scoreRun(
			run(["tool"], (i) => ({ case_id: `c${i}`, agent: "B", step: "x", confidence: 0.9 })),
			truth,
		);
		expect(guess.abstention_utility).toBe(-10);
		expect(abstain.abstention_utility).toBeGreaterThan(guess.abstention_utility);
	});

	test("overconfident wrong answers show a large calibration error; honest confidence a small one", () => {
		const bad = scoreRun(
			run(
				["agent"],
				(i) => (i < 5 ? right(i) : { case_id: `c${i}`, agent: "X", step: "x", confidence: 0.95 }),
				0.95,
			),
			truth,
		);
		const honest = scoreRun(
			run(["agent"], (i) =>
				i < 5
					? { ...right(i), confidence: 0.5 }
					: { case_id: `c${i}`, agent: "X", step: "x", confidence: 0.5 },
			),
			truth,
		);
		expect((bad.ece ?? 0) > 0.4).toBe(true);
		expect(honest.ece ?? 1).toBeLessThan(0.05);
	});
});

describe("benchmarkPerspectives monotonic confidence loss", () => {
	const conf =
		(c: number) =>
		(i: number): AttributionPrediction => ({ ...right(i), confidence: c });
	test("confidence that falls as perspectives are removed is monotonic", () => {
		const rep = benchmarkPerspectives(
			[
				run(["operator", "agent", "tool", "protocol"], conf(0.9)),
				run(["operator", "agent"], conf(0.7)),
				run(["operator"], conf(0.5)),
			],
			truth,
		);
		expect(rep.monotonic_confidence_loss).toBe(true);
		expect(rep.violations).toEqual([]);
	});

	test("a subset MORE confident than its superset is reported as a violation", () => {
		const rep = benchmarkPerspectives(
			[run(["operator", "agent"], conf(0.6)), run(["operator"], conf(0.95))],
			truth,
		);
		expect(rep.monotonic_confidence_loss).toBe(false);
		expect(rep.violations).toHaveLength(1);
		expect(rep.violations[0]).toMatchObject({ larger: "agent+operator", smaller: "operator" });
		expect(rep.violations[0].larger_conf).toBeCloseTo(0.6, 9);
		expect(rep.violations[0].smaller_conf).toBeCloseTo(0.95, 9);
	});

	test("unrelated subsets are not compared, and missing subsets are listed", () => {
		const rep = benchmarkPerspectives(
			[run(["tool"], conf(0.9)), run(["protocol"], conf(0.2))],
			truth,
		);
		expect(rep.violations).toEqual([]);
		expect(rep.missing_subsets).toHaveLength(13);
		expect(rep.missing_subsets).not.toContain(subsetKey(["tool"]));
	});
});
