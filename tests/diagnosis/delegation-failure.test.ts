import { expect, test } from "bun:test";
import { diagnoseDelegationFailure } from "../../src/diagnosis/delegation-failure.js";

test("distinguishes proof freshness, replay, and key evidence", () => {
	expect(
		diagnoseDelegationFailure({ event: "proof", fresh: false, replayed: true, keyMatched: false }),
	).toEqual({ event: "proof", reasons: ["stale_proof", "replayed_proof", "key_mismatch"] });
});

test("distinguishes audience drift and authority expansion", () => {
	expect(
		diagnoseDelegationFailure({ event: "child", audienceMatched: false, scopeContained: false })
			.reasons,
	).toEqual(["audience_drift", "excess_delegation"]);
});

test("reports no confirmed cause for missing or passing verifier evidence", () => {
	expect(
		diagnoseDelegationFailure({ event: "child", fresh: true, replayed: false }).reasons,
	).toEqual([]);
});
