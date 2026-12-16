/**
 * Diagnose cancellation orphans and zombies (item 72, module-header
 * numbering: item 135, next-free after item 134 from item 71's
 * `sibling-effect-leak.ts`).
 *
 * `mcp-task-lifecycle.ts` (item 62) already checks whether a `cancel_
 * requested` event for a TASK is later honored by a terminal `cancelled`
 * status — a single handle's own state transition. `async-lifecycle-race.
 * ts` (item 47) already models a `cancel_requested` BOUNDARY racing against
 * the task's own effect-applying events. Neither has any notion of a
 * cancellation's DESCENDANTS: a parent task can be acknowledged cancelled
 * while a child process, tool call, or subprocess it spawned keeps running
 * (an orphan) or stops running without that stop ever being observed by the
 * cancellation flow (a zombie). `grep -rln "orphan\|zombie" src
 * --include="*.ts" -i` before this module returned nothing project-specific.
 *
 * Two independently-reportable finding kinds per descendant:
 *
 * - `orphan`: the parent's cancellation was acknowledged
 *   (`cancel_acked_at_ms` is set) and the descendant has NO recorded
 *   `terminated_at_ms` at all — it is still running (or at least never
 *   proven to have stopped) after the parent that spawned it was told to
 *   stop.
 * - `zombie`: the descendant DID stop (`terminated_at_ms` is set) but its
 *   termination was never acknowledged back into the cancellation flow
 *   (`termination_acked` is false) — a resource that is gone in fact but
 *   still considered live by whatever is tracking cancellation completion,
 *   which is exactly the shape of a leaked handle or an unreaped process
 *   table entry.
 *
 * A descendant that terminated AND was acknowledged is never a finding: the
 * cancellation worked end-to-end. A descendant whose parent cancellation was
 * never acknowledged at all is also never a finding here — this module only
 * grades descendants of a cancellation that itself completed; an
 * unacknowledged cancellation at the PARENT level is `mcp-task-lifecycle.
 * ts`'s own `cancellation_not_honored` finding, not duplicated here.
 *
 * Pure: no fs/network/process/clock. Every cancellation and descendant
 * record is caller-supplied, already-captured evidence.
 */

export type DescendantKind = "child_task" | "tool_call" | "process";

export type CancellationEvent = {
	task_id: string;
	requested_at_ms: number;
	/** Absent when the cancellation was never acknowledged at all. */
	acked_at_ms?: number;
};

export type Descendant = {
	id: string;
	parent_task_id: string;
	kind: DescendantKind;
	started_at_ms: number;
	/** Absent when the descendant has never been observed to stop. */
	terminated_at_ms?: number;
	/** Whether the descendant's own termination was fed back into the cancellation flow. */
	termination_acked: boolean;
};

export const CANCELLATION_FINDING_KINDS = ["orphan", "zombie"] as const;
export type CancellationFindingKind = (typeof CANCELLATION_FINDING_KINDS)[number];

export type CancellationFinding = {
	task_id: string;
	descendant_id: string;
	kind: CancellationFindingKind;
	descendant_kind: DescendantKind;
	detail: string;
};

/**
 * Correlate one acknowledged cancellation against its descendants.
 * Descendants of a cancellation that was never acknowledged produce no
 * finding here — the parent-level failure is `mcp-task-lifecycle.ts`'s own
 * concern, not re-reported by this module.
 */
export function correlateCancellation(
	cancellation: CancellationEvent,
	descendants: Descendant[],
): CancellationFinding[] {
	if (cancellation.acked_at_ms === undefined) return [];

	const findings: CancellationFinding[] = [];
	for (const d of descendants) {
		if (d.parent_task_id !== cancellation.task_id) continue;
		if (d.terminated_at_ms === undefined) {
			findings.push({
				task_id: cancellation.task_id,
				descendant_id: d.id,
				kind: "orphan",
				descendant_kind: d.kind,
				detail: `${d.kind} '${d.id}' has no recorded termination after parent task '${cancellation.task_id}' was cancel-acknowledged at ${cancellation.acked_at_ms}ms`,
			});
		} else if (!d.termination_acked) {
			findings.push({
				task_id: cancellation.task_id,
				descendant_id: d.id,
				kind: "zombie",
				descendant_kind: d.kind,
				detail: `${d.kind} '${d.id}' terminated at ${d.terminated_at_ms}ms but its termination was never acknowledged back into the cancellation flow for '${cancellation.task_id}'`,
			});
		}
	}
	return findings;
}

/** Correlate many cancellations against a shared descendant pool at once. */
export function correlateCancellations(
	cancellations: CancellationEvent[],
	descendants: Descendant[],
): CancellationFinding[] {
	return cancellations.flatMap((c) => correlateCancellation(c, descendants));
}

/** Render a finding as one line for a text report. */
export function renderCancellationFinding(finding: CancellationFinding): string {
	return `[${finding.kind.toUpperCase()}] task=${finding.task_id} — ${finding.detail}`;
}
