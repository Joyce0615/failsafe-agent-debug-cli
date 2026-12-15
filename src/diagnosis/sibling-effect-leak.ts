/**
 * Diagnose sibling-effect leaks (item 71, module-header numbering: item
 * 134, next-free after item 133 from item 68's `zero-replay-ranking.ts`).
 *
 * `remediation/approval.ts` (item 77) gates ONE action at a time: a single
 * `RemediationAction` is either approved, refused, or (implicitly) still
 * awaiting a decision. Nothing in the repo models what happens to a whole
 * BATCH of sibling actions proposed together under one parent — `grep -rln
 * "sibling.*effect\|batch_id\|parent_batch" src --include="*.ts"` before
 * this module returned nothing project-specific. When a plan proposes
 * several actions as one unit (e.g. "disable flag X and roll back service
 * Y"), a caller normally expects that pausing or rejecting the BATCH holds
 * every sibling's effect — but a sibling can have its own execution path
 * that runs ahead of (or despite) the batch's decision, and that early or
 * wrongful effect is exactly the leak this item asks to find.
 *
 * Two independently-reportable leak kinds, one per sibling:
 *
 * - `rejected_effect_ran`: a sibling whose OWN `approval_status` is
 *   `"rejected"` nonetheless has a recorded `effect_applied_at_ms` — the
 *   worst case, an effect that ran despite an explicit no.
 * - `paused_effect_ran`: a sibling whose `approval_status` is still
 *   `"pending"` (no decision has landed at all) already has a recorded
 *   effect — it escaped during the pause itself, before anyone said yes.
 *
 * An `"approved"` sibling with an effect is never a leak by itself: an
 * approval followed by its own effect is the gate working as intended. This
 * module does not attempt to also flag "approved but effect ran before the
 * decision timestamp" — that would require a canonical decision clock this
 * item does not supply evidence for, and guessing at it would manufacture a
 * finding rather than report one; left as a known gap below.
 *
 * `firstEscapedEffect` reports the single EARLIEST leak across one or more
 * batches by `effect_applied_at_ms` (ties broken by `id`, deterministic),
 * because "the first effect that escaped" is what a caller investigating an
 * incident actually needs — not every leak at once, unprioritized.
 *
 * Pure: no fs/network/process/clock. Every batch and its siblings are
 * caller-supplied, already-captured facts.
 */

export const APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export type SiblingAction = {
	id: string;
	/** Id of the batch (parent proposal) this action was requested as part of. */
	batch_id: string;
	requested_at_ms: number;
	approval_status: ApprovalStatus;
	/** When this action's effect was observed to run. Absent if it never ran. */
	effect_applied_at_ms?: number;
};

export const LEAK_KINDS = ["rejected_effect_ran", "paused_effect_ran"] as const;
export type LeakKind = (typeof LEAK_KINDS)[number];

export type SiblingLeakFinding = {
	batch_id: string;
	sibling_id: string;
	kind: LeakKind;
	effect_applied_at_ms: number;
	detail: string;
};

/**
 * Detect every sibling in one batch whose effect ran despite a rejection or
 * while still pending. A sibling with no `effect_applied_at_ms` never
 * produces a finding — "has not yet run" is not a leak, it is the gate
 * doing nothing yet, which is correct.
 */
export function detectSiblingLeaks(siblings: SiblingAction[]): SiblingLeakFinding[] {
	const findings: SiblingLeakFinding[] = [];
	for (const sibling of siblings) {
		if (sibling.effect_applied_at_ms === undefined) continue;
		if (sibling.approval_status === "rejected") {
			findings.push({
				batch_id: sibling.batch_id,
				sibling_id: sibling.id,
				kind: "rejected_effect_ran",
				effect_applied_at_ms: sibling.effect_applied_at_ms,
				detail: `'${sibling.id}' was rejected but its effect ran at ${sibling.effect_applied_at_ms}ms anyway`,
			});
		} else if (sibling.approval_status === "pending") {
			findings.push({
				batch_id: sibling.batch_id,
				sibling_id: sibling.id,
				kind: "paused_effect_ran",
				effect_applied_at_ms: sibling.effect_applied_at_ms,
				detail: `'${sibling.id}' is still pending approval but its effect already ran at ${sibling.effect_applied_at_ms}ms`,
			});
		}
	}
	return findings;
}

/**
 * Across one or more batches (each a flat list of sibling actions), find
 * the single earliest leak by `effect_applied_at_ms`. Returns `null` when
 * no batch has any leak at all — never a guessed "probably fine".
 */
export function firstEscapedEffect(batches: SiblingAction[][]): SiblingLeakFinding | null {
	const all = batches.flatMap(detectSiblingLeaks);
	if (all.length === 0) return null;
	all.sort(
		(a, b) =>
			a.effect_applied_at_ms - b.effect_applied_at_ms || a.sibling_id.localeCompare(b.sibling_id),
	);
	return all[0];
}

/** Render a finding as one line for a text report. */
export function renderSiblingLeakFinding(finding: SiblingLeakFinding): string {
	return `[${finding.kind.toUpperCase()}] batch=${finding.batch_id} — ${finding.detail}`;
}
