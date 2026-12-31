import { expect, test } from "bun:test";
import { detectErrorNormalizationLoss } from "../../src/diagnosis/error-normalization-loss.js";

test("reports dropped fields including explicitly false semantics", () => {
	expect(
		detectErrorNormalizationLoss({ retryable: false, origin: "upstream", terminal: false }, {}),
	).toEqual([
		{ field: "retryable", reason: "lost" },
		{ field: "origin", reason: "lost" },
		{ field: "terminal", reason: "lost" },
	]);
});

test("identifies changed semantics without claiming fields absent at the source", () => {
	expect(
		detectErrorNormalizationLoss(
			{ retryable: true, terminal: false },
			{ retryable: false, origin: "gateway", terminal: false },
		),
	).toEqual([{ field: "retryable", reason: "changed" }]);
	expect(detectErrorNormalizationLoss({ origin: "upstream" }, { origin: "upstream" })).toEqual([]);
});
