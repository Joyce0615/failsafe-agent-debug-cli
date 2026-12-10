/** Evidence-sufficiency challenges applied to item 51-53 diagnosers (item 66). */
import { describe, expect, test } from "bun:test";
import { diagnoseMrtrExchange } from "../../src/diagnosis/mrtr.js";
import {
	DIAGNOSER_ADAPTERS,
	bundleToMrtrRounds,
	bundleToRaceInput,
	bundleToSubscriptionEvents,
	findChallengeViolations,
} from "../../src/testing/diagnoser-challenges.js";
import { DEFAULT_EVIDENCE_BUNDLE } from "../../src/testing/evidence-sufficiency.js";

describe("adapters map the bundle onto real diagnoser inputs", () => {
	test("default bundle yields a clean, non-empty exchange for each diagnoser", () => {
		expect(diagnoseMrtrExchange(bundleToMrtrRounds(DEFAULT_EVIDENCE_BUNDLE)).findings).toEqual([]);
		expect(bundleToSubscriptionEvents(DEFAULT_EVIDENCE_BUNDLE)).toHaveLength(12);
		expect(bundleToRaceInput(DEFAULT_EVIDENCE_BUNDLE).operations).toHaveLength(4);
	});
});

describe("CI gate", () => {
	test("every item 51-53 adapter passes all five challenges when gated by evidence sufficiency", () => {
		expect(DIAGNOSER_ADAPTERS.map((a) => a.item)).toEqual([51, 52, 53]);
		expect(findChallengeViolations()).toEqual([]);
	});

	test("output-only confidence FAILS the challenges for each diagnoser (gate is sensitive, not vacuous)", () => {
		const naive = findChallengeViolations(
			DIAGNOSER_ADAPTERS,
			DEFAULT_EVIDENCE_BUNDLE,
			(a) => a.naiveConfidence,
		);
		for (const item of [51, 52, 53]) {
			expect(naive.some((v) => v.item === item)).toBe(true);
		}
		// Clock skew leaves every mapped input unchanged, so no output-only diagnoser can notice it.
		expect(
			naive
				.filter((v) => v.kind === "skew_clocks")
				.map((v) => v.item)
				.sort(),
		).toEqual([51, 52, 53]);
	});

	test("a violation names the diagnoser and challenge kind", () => {
		const v = findChallengeViolations(
			DIAGNOSER_ADAPTERS.slice(0, 1),
			DEFAULT_EVIDENCE_BUNDLE,
			(a) => a.naiveConfidence,
		)[0];
		expect(v.diagnoser).toBe("mrtr");
		expect(v.detail).toContain("neither lowered confidence nor abstained");
	});
});
