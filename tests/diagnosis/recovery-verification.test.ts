/** Closed-loop recovery verification tests (item 69). */
import { describe, expect, test } from "bun:test";
import {
	type RecoveryObservation,
	verifyRecovery,
} from "../../src/diagnosis/recovery-verification.js";

const pre: RecoveryObservation = {
	runs: 10,
	symptom_runs: { timeout: 8 },
	mechanisms: ["path:A>B>db-lock"],
	affected_scope: ["svc-a"],
	side_effects: ["write:orders"],
};
const goodPost: RecoveryObservation = {
	runs: 10,
	symptom_runs: {},
	mechanisms: ["path:A>B>db-ok"],
	affected_scope: ["svc-a"],
	side_effects: ["write:orders"],
};

describe("verifyRecovery", () => {
	test("symptom removed AND mechanism changed AND no growth => confirmed", () => {
		const r = verifyRecovery("timeout", pre, goodPost);
		expect(r.verdict).toBe("confirmed");
		expect(r.symptom_removed).toBe(true);
		expect(r.mechanism_changed).toBe(true);
	});

	test("symptom gone but the faulty mechanism persists => suppressed, never confirmed", () => {
		const r = verifyRecovery("timeout", pre, {
			...goodPost,
			mechanisms: ["path:A>B>db-lock", "path:retry-wrapper"],
		});
		expect(r.verdict).toBe("suppressed");
		expect(r.reasons.join(" ")).toContain("suppression");
	});

	test("symptom still present => not_recovered, even if the mechanism changed", () => {
		const r = verifyRecovery("timeout", pre, { ...goodPost, symptom_runs: { timeout: 2 } });
		expect(r.verdict).toBe("not_recovered");
		expect(r.reasons.join(" ")).toContain("2/10");
	});

	test("new side effects or widened scope => regressed, taking precedence over a clean symptom", () => {
		expect(
			verifyRecovery("timeout", pre, {
				...goodPost,
				side_effects: ["write:orders", "email:customer"],
			}),
		).toMatchObject({ verdict: "regressed", new_side_effects: ["email:customer"] });
		expect(
			verifyRecovery("timeout", pre, { ...goodPost, affected_scope: ["svc-a", "svc-c"] }),
		).toMatchObject({ verdict: "regressed", scope_added: ["svc-c"] });
	});

	test("missing mechanism evidence, too few runs, or unknown side effects => inconclusive", () => {
		expect(verifyRecovery("timeout", pre, { ...goodPost, mechanisms: undefined }).verdict).toBe(
			"inconclusive",
		);
		expect(verifyRecovery("timeout", pre, { ...goodPost, runs: 2 }).verdict).toBe("inconclusive");
		expect(verifyRecovery("timeout", pre, { ...goodPost, side_effects: undefined }).verdict).toBe(
			"inconclusive",
		);
		expect(verifyRecovery("never-seen", pre, goodPost).verdict).toBe("inconclusive");
	});
});
