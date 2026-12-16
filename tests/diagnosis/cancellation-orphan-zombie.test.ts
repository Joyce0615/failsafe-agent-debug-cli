/** Cancellation orphan/zombie diagnosis tests (item 72). */
import { describe, expect, test } from "bun:test";
import {
	type CancellationEvent,
	type Descendant,
	correlateCancellation,
	correlateCancellations,
	renderCancellationFinding,
} from "../../src/diagnosis/cancellation-orphan-zombie.js";

function cancellation(overrides: Partial<CancellationEvent> = {}): CancellationEvent {
	return { task_id: "t1", requested_at_ms: 1_000, acked_at_ms: 1_050, ...overrides };
}
function descendant(id: string, overrides: Partial<Descendant> = {}): Descendant {
	return {
		id,
		parent_task_id: "t1",
		kind: "process",
		started_at_ms: 500,
		termination_acked: false,
		...overrides,
	};
}

describe("correlateCancellation", () => {
	test("a descendant with no recorded termination after ack is an orphan", () => {
		const findings = correlateCancellation(cancellation(), [descendant("p1")]);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("orphan");
	});

	test("a descendant that terminated without acknowledgment is a zombie", () => {
		const findings = correlateCancellation(cancellation(), [
			descendant("p2", { terminated_at_ms: 2_000, termination_acked: false }),
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("zombie");
	});

	test("a descendant that terminated and was acknowledged is not a finding", () => {
		const findings = correlateCancellation(cancellation(), [
			descendant("p3", { terminated_at_ms: 2_000, termination_acked: true }),
		]);
		expect(findings).toHaveLength(0);
	});

	test("an unacknowledged cancellation produces no findings at all", () => {
		const findings = correlateCancellation(cancellation({ acked_at_ms: undefined }), [
			descendant("p4"),
		]);
		expect(findings).toHaveLength(0);
	});

	test("a descendant belonging to a different parent task is ignored", () => {
		const findings = correlateCancellation(cancellation(), [
			descendant("p5", { parent_task_id: "other-task" }),
		]);
		expect(findings).toHaveLength(0);
	});

	test("correlateCancellations aggregates across multiple cancellations and renders a line", () => {
		const findings = correlateCancellations(
			[cancellation({ task_id: "t1" }), cancellation({ task_id: "t2", acked_at_ms: 3_000 })],
			[
				descendant("c1", { parent_task_id: "t1" }),
				descendant("c2", {
					parent_task_id: "t2",
					terminated_at_ms: 3_100,
					termination_acked: false,
				}),
			],
		);
		expect(findings).toHaveLength(2);
		const rendered = renderCancellationFinding(findings[0]);
		expect(rendered).toContain("task=t1");
	});
});
