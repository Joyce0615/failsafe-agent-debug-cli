/** Monotone diagnostic contract tests (item 78). */
import { describe, expect, test } from "bun:test";
import {
	checkMonotoneSequence,
	checkMonotoneTransition,
	isMonotoneSequence,
	renderMonotoneViolation,
} from "../../src/diagnosis/monotone-contract.js";

describe("checkMonotoneTransition", () => {
	test("identical verdicts are always fine", () => {
		expect(checkMonotoneTransition("supported", "supported")).toBeNull();
		expect(checkMonotoneTransition("unknown", "unknown")).toBeNull();
	});

	test("degrading toward unknown from any verdict is always fine", () => {
		expect(checkMonotoneTransition("supported", "unknown")).toBeNull();
		expect(checkMonotoneTransition("ruled_out", "unknown")).toBeNull();
	});

	test("becoming definite after having been unknown is regained_certainty", () => {
		expect(checkMonotoneTransition("unknown", "supported")).toBe("regained_certainty");
		expect(checkMonotoneTransition("unknown", "ruled_out")).toBe("regained_certainty");
	});

	test("flipping directly between definite verdicts is direct_flip", () => {
		expect(checkMonotoneTransition("supported", "ruled_out")).toBe("direct_flip");
		expect(checkMonotoneTransition("ruled_out", "supported")).toBe("direct_flip");
	});
});

describe("checkMonotoneSequence", () => {
	test("a sequence that only ever degrades toward unknown has no violations", () => {
		const violations = checkMonotoneSequence(["supported", "supported", "unknown", "unknown"]);
		expect(violations).toHaveLength(0);
		expect(isMonotoneSequence(["supported", "supported", "unknown", "unknown"])).toBe(true);
	});

	test("reports a violation at the correct index and renders a line", () => {
		const violations = checkMonotoneSequence(["supported", "unknown", "ruled_out"]);
		expect(violations).toHaveLength(1);
		expect(violations[0].index).toBe(1);
		expect(violations[0].kind).toBe("regained_certainty");
		expect(renderMonotoneViolation(violations[0])).toContain("REGAINED_CERTAINTY");
	});

	test("reports multiple violations across one sequence", () => {
		const violations = checkMonotoneSequence(["supported", "ruled_out", "unknown", "supported"]);
		expect(violations.map((v) => v.kind)).toEqual(["direct_flip", "regained_certainty"]);
		expect(isMonotoneSequence(["supported", "ruled_out", "unknown", "supported"])).toBe(false);
	});
});
