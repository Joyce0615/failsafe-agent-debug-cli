/**
 * Audit A2A authorization resumes (item 75, module-header numbering:
 * item 138, next-free after item 137 from item 74's
 * `task-input-misbinding.ts`).
 *
 * The A2A protocol's auth-required flow issues a CHALLENGE for a task,
 * expects a GRANT answering that specific challenge, then RESUMES the
 * task's own context under the grant. `oauth-misbinding.ts` (item 54)
 * already diagnoses an OAuth credential's own claims (issuer, audience,
 * DPoP binding, delegation chain) but has no notion of a three-step
 * challenge -> grant -> resume SEQUENCE belonging to one task, or of
 * whether resuming forced the caller to RESUBMIT work it had already done
 * before the challenge interrupted it. `grep -rln "resume.*auth\|auth.*
 * resume\|resubmission\|challenge.*grant" src --include="*.ts" -i` before
 * this module returned nothing project-specific.
 *
 * `AuthResumeRecord` captures one full attempt: the `task_id` the
 * challenge was issued for, the `challenge_id` itself, the `grant_id` and
 * the `grant_answers_challenge_id` it claims to answer, the
 * `resumed_task_id` and `resumed_context_id` the resume actually bound to,
 * and `resubmission_required` — whether the caller had to resubmit prior
 * work to complete the resume.
 *
 * Three independently-reportable finding kinds, never collapsed into one
 * generic "resume failed" bit:
 *
 * - `grant_challenge_mismatch`: the grant's `grant_answers_challenge_id`
 *   does not match the `challenge_id` that was actually issued for this
 *   task — the grant answers a DIFFERENT challenge (possibly for a
 *   different task entirely), so resuming under it would bind the wrong
 *   context to the wrong authorization.
 * - `resumed_task_mismatch`: the resume's own `resumed_task_id` differs
 *   from the `task_id` the challenge was issued for — the three pieces
 *   (challenge, grant, resume) do not all belong to the same task, even
 *   when the grant itself answered the right challenge.
 * - `resubmission_required`: `resubmission_required` is `true` — the
 *   resume technically succeeded but forced the caller to redo prior
 *   work, which the item explicitly names as a failure mode distinct from
 *   a binding failure (the three pieces CAN belong to one task and the
 *   flow can STILL be broken in this other way).
 *
 * A record with none of the three problems is never a finding: the
 * challenge, grant, and resumed context all demonstrably belong to one
 * task and no resubmission was forced.
 *
 * Pure: no fs/network/process/clock. Every record is caller-supplied,
 * already-captured evidence; this module never issues or validates a raw
 * credential and never inspects token contents (mirrors
 * `oauth-misbinding.ts`'s own never-expose-secrets discipline — every
 * field here is an id or a boolean, never a bearer value).
 */

export const AUTH_RESUME_FINDING_KINDS = [
	"grant_challenge_mismatch",
	"resumed_task_mismatch",
	"resubmission_required",
] as const;
export type AuthResumeFindingKind = (typeof AUTH_RESUME_FINDING_KINDS)[number];

export type AuthResumeRecord = {
	task_id: string;
	challenge_id: string;
	grant_id: string;
	/** The challenge_id the grant itself claims to answer. */
	grant_answers_challenge_id: string;
	resumed_task_id: string;
	resumed_context_id: string;
	resubmission_required: boolean;
};

export type AuthResumeFinding = {
	task_id: string;
	grant_id: string;
	kind: AuthResumeFindingKind;
	detail: string;
};

/**
 * Check one resume attempt for all three problems independently. Returns
 * every finding that applies — a record can produce more than one.
 */
export function checkAuthResume(record: AuthResumeRecord): AuthResumeFinding[] {
	const findings: AuthResumeFinding[] = [];

	if (record.grant_answers_challenge_id !== record.challenge_id) {
		findings.push({
			task_id: record.task_id,
			grant_id: record.grant_id,
			kind: "grant_challenge_mismatch",
			detail: `grant '${record.grant_id}' answers challenge '${record.grant_answers_challenge_id}', but task '${record.task_id}' issued challenge '${record.challenge_id}'`,
		});
	}

	if (record.resumed_task_id !== record.task_id) {
		findings.push({
			task_id: record.task_id,
			grant_id: record.grant_id,
			kind: "resumed_task_mismatch",
			detail: `resume bound to task '${record.resumed_task_id}' (context '${record.resumed_context_id}'), but the challenge/grant pair belongs to task '${record.task_id}'`,
		});
	}

	if (record.resubmission_required) {
		findings.push({
			task_id: record.task_id,
			grant_id: record.grant_id,
			kind: "resubmission_required",
			detail: `resuming task '${record.task_id}' under grant '${record.grant_id}' required resubmitting prior work`,
		});
	}

	return findings;
}

/** Check every record in a batch, flattening all findings. */
export function auditAuthResumes(records: AuthResumeRecord[]): AuthResumeFinding[] {
	return records.flatMap(checkAuthResume);
}

/** `true` iff the three pieces of ONE resume attempt all belong to one task AND no resubmission was forced. */
export function resumeIsClean(record: AuthResumeRecord): boolean {
	return checkAuthResume(record).length === 0;
}

/** Render a finding as one line for a text report. */
export function renderAuthResumeFinding(finding: AuthResumeFinding): string {
	return `[${finding.kind.toUpperCase()}] ${finding.detail}`;
}
