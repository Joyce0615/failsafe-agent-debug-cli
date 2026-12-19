/**
 * Diagnose push/webhook gaps and replays (item 76, module-header
 * numbering: item 139, next-free after item 138 from item 75's
 * `a2a-auth-resume.ts`).
 *
 * `mcp-subscription.ts` (item 52) already distinguishes a CONFIRMED
 * sequence gap (the server's own counter proves loss) from transport
 * uncertainty for `resources/updated` push notifications, and
 * `async-lifecycle-race.ts` (item 47) already treats `webhook_delivered`
 * as one more delivery kind whose CONCURRENT duplicates can race a task's
 * side effect. Neither separates WHO is responsible for a webhook defect:
 * the sender re-sending the same delivery itself (sender duplication), the
 * receiver never observing a delivery the sender's own counter proves it
 * sent (receiver loss), or deliveries arriving in an order different from
 * the sender's own sequence (reordering) — three distinct defects with
 * three distinct fixes (fix the sender's retry logic, fix the receiver's
 * endpoint availability, fix the transport's ordering guarantee).
 * `grep -rln "webhook.*gap\|webhook.*replay\|sender.*duplicat\|delivery.*
 * reorder" src --include="*.ts" -i` before this module returned nothing.
 *
 * `WebhookDelivery` carries the sender's own monotonic `sequence` number,
 * whether the SENDER itself marked this delivery as a retry
 * (`sender_marked_retry`), and the order the receiver actually observed it
 * in (`received_order`, a separate counter the receiver assigns as
 * deliveries arrive — never inferred from a clock, mirroring this
 * project's "never invent unsupported total order" discipline elsewhere:
 * a caller who has no receiver-side ordering evidence should not pass one).
 *
 * Three independently-reportable finding kinds, read per `webhook_id`:
 *
 * - `sender_duplication`: two or more deliveries share the SAME
 *   `sequence`, and NONE of them is marked `sender_marked_retry` — the
 *   sender itself emitted the same sequence number twice without ever
 *   admitting it was resending, a sender-side defect. A duplicate where
 *   at least one copy IS marked as a retry is not this finding — an
 *   honest retry of a known sequence is expected behavior, not a bug
 *   (mirrors `mcp-subscription.ts`'s own "duplicate with identical
 *   content is redelivery, not a defect" discipline, generalized here to
 *   intent rather than content).
 * - `receiver_loss`: a numeric gap between two CONSECUTIVE distinct
 *   `sequence` values actually observed for a `webhook_id` — the sender's
 *   own counter proves a sequence value never arrived at all, a confirmed
 *   fact, never a guess from timing.
 * - `delivery_reordering`: two deliveries whose `sequence` order and
 *   `received_order` order disagree — the sender's intended order and the
 *   order the receiver actually processed them in diverge.
 *
 * A `webhook_id` with none of the three problems is never a finding —
 * exactly one delivery per sequence, every `sequence` value accounted
 * for, and receiver order matching sender order throughout.
 *
 * Pure: no fs/network/process/clock. Every delivery record is
 * caller-supplied, already-captured evidence.
 */

export type WebhookDelivery = {
	webhook_id: string;
	sequence: number;
	sender_marked_retry: boolean;
	received_order: number;
};

export const WEBHOOK_FINDING_KINDS = [
	"sender_duplication",
	"receiver_loss",
	"delivery_reordering",
] as const;
export type WebhookFindingKind = (typeof WEBHOOK_FINDING_KINDS)[number];

export type WebhookFinding = {
	webhook_id: string;
	kind: WebhookFindingKind;
	detail: string;
};

/** Sort ascending by `sequence`, stable for ties (preserves input order among equal sequences). */
function bySequence(deliveries: WebhookDelivery[]): WebhookDelivery[] {
	return deliveries
		.map((d, i) => ({ d, i }))
		.sort((a, b) => a.d.sequence - b.d.sequence || a.i - b.i)
		.map(({ d }) => d);
}

/** Diagnose all three finding kinds for one webhook's deliveries. */
export function diagnoseWebhookDeliveries(deliveries: WebhookDelivery[]): WebhookFinding[] {
	if (deliveries.length === 0) return [];
	const webhook_id = deliveries[0].webhook_id;
	const findings: WebhookFinding[] = [];

	// Sender duplication: group by sequence, flag groups with >1 delivery
	// where none is marked as a retry.
	const bySeq = new Map<number, WebhookDelivery[]>();
	for (const d of deliveries) {
		const group = bySeq.get(d.sequence);
		if (group) group.push(d);
		else bySeq.set(d.sequence, [d]);
	}
	for (const [sequence, group] of bySeq) {
		if (group.length > 1 && !group.some((d) => d.sender_marked_retry)) {
			findings.push({
				webhook_id,
				kind: "sender_duplication",
				detail: `sequence ${sequence} was delivered ${group.length} times with none marked as a sender retry`,
			});
		}
	}

	// Receiver loss: a numeric gap between consecutive distinct sequence values.
	const distinctSequences = [...new Set(deliveries.map((d) => d.sequence))].sort((a, b) => a - b);
	for (let i = 0; i + 1 < distinctSequences.length; i++) {
		const gap = distinctSequences[i + 1] - distinctSequences[i];
		if (gap > 1) {
			findings.push({
				webhook_id,
				kind: "receiver_loss",
				detail: `sequence gap between ${distinctSequences[i]} and ${distinctSequences[i + 1]} (${gap - 1} sequence value(s) never observed)`,
			});
		}
	}

	// Delivery reordering: sender order (by sequence) disagrees with receiver order.
	const sortedBySequence = bySequence(deliveries);
	for (let i = 0; i + 1 < sortedBySequence.length; i++) {
		const a = sortedBySequence[i];
		const b = sortedBySequence[i + 1];
		if (a.sequence === b.sequence) continue;
		if (a.received_order >= b.received_order) {
			findings.push({
				webhook_id,
				kind: "delivery_reordering",
				detail: `sequence ${a.sequence} (received_order ${a.received_order}) was received at or after sequence ${b.sequence} (received_order ${b.received_order}), out of the sender's own order`,
			});
		}
	}

	return findings;
}

/** Diagnose a batch of deliveries spanning multiple webhook_ids, grouped automatically. */
export function diagnoseWebhookBatch(deliveries: WebhookDelivery[]): WebhookFinding[] {
	const byWebhook = new Map<string, WebhookDelivery[]>();
	for (const d of deliveries) {
		const group = byWebhook.get(d.webhook_id);
		if (group) group.push(d);
		else byWebhook.set(d.webhook_id, [d]);
	}
	return [...byWebhook.values()].flatMap(diagnoseWebhookDeliveries);
}

/** Render a finding as one line for a text report. */
export function renderWebhookFinding(finding: WebhookFinding): string {
	return `[${finding.kind.toUpperCase()}] webhook=${finding.webhook_id} — ${finding.detail}`;
}
