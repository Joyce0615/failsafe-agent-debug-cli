import { expect, test } from "bun:test";
import { compareTransportTraces } from "../../src/diagnosis/transport-semantic-drift.js";

test("ignores binding envelope and correlates out-of-order observations", () => {
	expect(
		compareTransportTraces(
			[
				{ operation: "one", status: 200 },
				{ operation: "two", status: 499, cancelled: true },
			],
			[
				{ operation: "two", outcome: "cancelled" },
				{ operation: "one", outcome: "ok" },
			],
		),
	).toEqual([]);
});

test("emits semantic mismatches and identifies incomplete trace evidence", () => {
	expect(
		compareTransportTraces(
			[
				{ operation: "one", status: 503, error: "unavailable" },
				{ operation: "two", status: 200 },
			],
			[{ operation: "one", outcome: "error", error: "forbidden" }],
		),
	).toEqual([
		{ operation: "one", reason: "error_class" },
		{ operation: "two", reason: "missing_stdio" },
	]);
});

test("duplicate correlation makes a pair ambiguous", () => {
	expect(
		compareTransportTraces(
			[
				{ operation: "a", status: 200 },
				{ operation: "a", status: 503 },
			],
			[],
		),
	).toEqual([{ operation: "a", reason: "ambiguous" }]);
});
