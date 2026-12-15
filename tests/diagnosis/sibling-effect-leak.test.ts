/** Sibling-effect leak diagnosis tests (item 71). */
import { describe, expect, test } from "bun:test";
import {
	type SiblingAction,
	detectSiblingLeaks,
	firstEscapedEffect,
	renderSiblingLeakFinding,
} from "../../src/diagnosis/sibling-effect-leak.js";

function sibling(id: string, overrides: Partial<SiblingAction> = {}): SiblingAction {
	return {
		id,
		batch_id: "batch-1",
		requested_at_ms: 1_000,
		approval_status: "pending",
		...overrides,
	};
}

describe("detectSiblingLeaks", () => {
	test("a rejected sibling whose effect ran is a rejected_effect_ran leak", () => {
		const findings = detectSiblingLeaks([
			sibling("a", { approval_status: "rejected", effect_applied_at_ms: 2_000 }),
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("rejected_effect_ran");
		expect(findings[0].sibling_id).toBe("a");
	});

	test("a still-pending sibling whose effect ran is a paused_effect_ran leak", () => {
		const findings = detectSiblingLeaks([
			sibling("b", { approval_status: "pending", effect_applied_at_ms: 1_500 }),
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("paused_effect_ran");
	});

	test("an approved sibling with an effect is not a leak", () => {
		const findings = detectSiblingLeaks([
			sibling("c", { approval_status: "approved", effect_applied_at_ms: 3_000 }),
		]);
		expect(findings).toHaveLength(0);
	});

	test("a sibling whose effect never ran produces no finding regardless of status", () => {
		const findings = detectSiblingLeaks([
			sibling("d", { approval_status: "rejected" }),
			sibling("e", { approval_status: "pending" }),
		]);
		expect(findings).toHaveLength(0);
	});
});

describe("firstEscapedEffect", () => {
	test("returns null when no batch has any leak", () => {
		expect(
			firstEscapedEffect([
				[sibling("a", { approval_status: "approved", effect_applied_at_ms: 100 })],
			]),
		).toBeNull();
	});

	test("returns the single earliest leak across multiple batches, breaking ties by id", () => {
		const batches = [
			[
				sibling("z", {
					approval_status: "rejected",
					effect_applied_at_ms: 5_000,
					batch_id: "batch-1",
				}),
			],
			[
				sibling("a", {
					approval_status: "pending",
					effect_applied_at_ms: 1_000,
					batch_id: "batch-2",
				}),
			],
			[
				sibling("b", {
					approval_status: "pending",
					effect_applied_at_ms: 1_000,
					batch_id: "batch-2",
				}),
			],
		];
		const first = firstEscapedEffect(batches);
		expect(first).not.toBeNull();
		expect(first?.sibling_id).toBe("a");
		expect(first?.batch_id).toBe("batch-2");
	});

	test("rendering a finding mentions its kind and detail", () => {
		const finding = detectSiblingLeaks([
			sibling("x", { approval_status: "rejected", effect_applied_at_ms: 10 }),
		])[0];
		const rendered = renderSiblingLeakFinding(finding);
		expect(rendered).toContain("REJECTED_EFFECT_RAN");
		expect(rendered).toContain("x");
	});
});
