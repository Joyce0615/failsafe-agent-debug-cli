/**
 * Detect task-input misbinding (item 74, module-header numbering: item
 * 137, next-free after item 136 from item 73's `mcp-era-mismatch.ts`).
 *
 * `mrtr.ts` (item 51) already diagnoses a single round's own request/
 * response pairing (missing or replayed responses, retry parameter drift)
 * but has no notion of MULTIPLE concurrent requests sharing one task whose
 * responses can cross each other — a response correctly addressed by
 * `request_id` but actually carrying the content/context of a DIFFERENT
 * task, generation, or actor than the one that issued the request it
 * claims to answer. `grep -rln "misbind\|crossed response\|task.*input.*
 * bind" src --include="*.ts" -i` before this module returned nothing.
 *
 * Each outgoing request is recorded as a `TaskInputLink`: the `task_id`,
 * `generation_id` (which model-generation cycle produced the request),
 * `actor_id` (who/what issued it), and the `request_id` that will come
 * back on the matching response. A `BoundResponse` carries its own
 * `request_id` plus the task/generation/actor identifiers the RESPONSE
 * itself claims to belong to.
 *
 * `findMisbindings` resolves each response's `request_id` against the
 * originally recorded link and checks all three identifiers:
 *
 * - a response whose `request_id` has no matching recorded link at all is
 *   `unknown_request` — evidence-bounded, never guessed at as belonging to
 *   some other task.
 * - a response whose `request_id` resolves but whose `task_id`,
 *   `generation_id`, or `actor_id` diverges from the ORIGINAL request's own
 *   values is `crossed_response`, naming EXACTLY which field(s) diverged —
 *   never collapsed into one generic "mismatch" bit, mirroring this
 *   project's "report each distinct fact once" discipline (`detail` lists
 *   every diverging field, not just the first one found).
 * - a response whose three identifiers all agree with the original
 *   request's own values is never a finding.
 *
 * `firstCrossedResponse` reports the single earliest `crossed_response`
 * finding by `received_at_ms` (ties broken by `request_id`) — the first
 * response that actually got crossed, which is what a caller investigating
 * an incident needs, not every later consequence of it.
 *
 * Pure: no fs/network/process/clock. Every link and response is
 * caller-supplied, already-captured evidence.
 */

export type TaskInputLink = {
	request_id: string;
	task_id: string;
	generation_id: string;
	actor_id: string;
	issued_at_ms: number;
};

export type BoundResponse = {
	request_id: string;
	task_id: string;
	generation_id: string;
	actor_id: string;
	received_at_ms: number;
};

export const MISBINDING_KINDS = ["unknown_request", "crossed_response"] as const;
export type MisbindingKind = (typeof MISBINDING_KINDS)[number];

export type MisbindingFinding = {
	request_id: string;
	kind: MisbindingKind;
	received_at_ms: number;
	diverged_fields: ("task_id" | "generation_id" | "actor_id")[];
	detail: string;
};

const IDENTITY_FIELDS = ["task_id", "generation_id", "actor_id"] as const;

/**
 * Reconstruct the request -> link map from a flat list, last write wins
 * for a duplicated `request_id` (a caller re-issuing under the same id is
 * its own, separate defect this module does not adjudicate).
 */
export function reconstructTaskInputLinks(links: TaskInputLink[]): Map<string, TaskInputLink> {
	const byRequest = new Map<string, TaskInputLink>();
	for (const link of links) byRequest.set(link.request_id, link);
	return byRequest;
}

/** Check every response against its originally recorded link. */
export function findMisbindings(
	links: TaskInputLink[],
	responses: BoundResponse[],
): MisbindingFinding[] {
	const byRequest = reconstructTaskInputLinks(links);
	const findings: MisbindingFinding[] = [];

	for (const response of responses) {
		const link = byRequest.get(response.request_id);
		if (!link) {
			findings.push({
				request_id: response.request_id,
				kind: "unknown_request",
				received_at_ms: response.received_at_ms,
				diverged_fields: [],
				detail: `response for request '${response.request_id}' has no recorded issuing link at all`,
			});
			continue;
		}

		const diverged = IDENTITY_FIELDS.filter((field) => link[field] !== response[field]);
		if (diverged.length > 0) {
			findings.push({
				request_id: response.request_id,
				kind: "crossed_response",
				received_at_ms: response.received_at_ms,
				diverged_fields: diverged,
				detail: `response for request '${response.request_id}' diverges from its issuing link on ${diverged.join(", ")}`,
			});
		}
	}

	return findings;
}

/**
 * The single earliest `crossed_response` finding by `received_at_ms`, or
 * `null` when none occurred. `unknown_request` findings are excluded —
 * this reports the first CROSSING, not the first evidence gap.
 */
export function firstCrossedResponse(
	links: TaskInputLink[],
	responses: BoundResponse[],
): MisbindingFinding | null {
	const crossed = findMisbindings(links, responses).filter((f) => f.kind === "crossed_response");
	if (crossed.length === 0) return null;
	crossed.sort(
		(a, b) => a.received_at_ms - b.received_at_ms || a.request_id.localeCompare(b.request_id),
	);
	return crossed[0];
}

/** Render a finding as one line for a text report. */
export function renderMisbindingFinding(finding: MisbindingFinding): string {
	return `[${finding.kind.toUpperCase()}] ${finding.detail}`;
}
