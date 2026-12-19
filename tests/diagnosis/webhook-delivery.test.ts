/** Push/webhook gap and replay diagnosis tests (item 76). */
import { describe, expect, test } from "bun:test";
import {
	type WebhookDelivery,
	diagnoseWebhookBatch,
	diagnoseWebhookDeliveries,
	renderWebhookFinding,
} from "../../src/diagnosis/webhook-delivery.js";

function delivery(overrides: Partial<WebhookDelivery> = {}): WebhookDelivery {
	return {
		webhook_id: "wh-1",
		sequence: 1,
		sender_marked_retry: false,
		received_order: 1,
		...overrides,
	};
}

describe("diagnoseWebhookDeliveries", () => {
	test("deliveries in order with no gaps and no duplicates produce no finding", () => {
		const findings = diagnoseWebhookDeliveries([
			delivery({ sequence: 1, received_order: 1 }),
			delivery({ sequence: 2, received_order: 2 }),
			delivery({ sequence: 3, received_order: 3 }),
		]);
		expect(findings).toHaveLength(0);
	});

	test("two deliveries of the same sequence with neither marked as retry is sender_duplication", () => {
		const findings = diagnoseWebhookDeliveries([
			delivery({ sequence: 1, received_order: 1 }),
			delivery({ sequence: 1, received_order: 2 }),
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("sender_duplication");
	});

	test("a duplicate where one copy is marked as a sender retry is not sender_duplication", () => {
		const findings = diagnoseWebhookDeliveries([
			delivery({ sequence: 1, received_order: 1 }),
			delivery({ sequence: 1, received_order: 2, sender_marked_retry: true }),
		]);
		expect(findings.filter((f) => f.kind === "sender_duplication")).toHaveLength(0);
	});

	test("a numeric gap between consecutive sequences is receiver_loss", () => {
		const findings = diagnoseWebhookDeliveries([
			delivery({ sequence: 1, received_order: 1 }),
			delivery({ sequence: 4, received_order: 2 }),
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("receiver_loss");
	});

	test("receiver order disagreeing with sender sequence order is delivery_reordering", () => {
		const findings = diagnoseWebhookDeliveries([
			delivery({ sequence: 1, received_order: 2 }),
			delivery({ sequence: 2, received_order: 1 }),
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("delivery_reordering");
	});
});

describe("diagnoseWebhookBatch", () => {
	test("groups automatically by webhook_id and renders a line", () => {
		const findings = diagnoseWebhookBatch([
			delivery({ webhook_id: "a", sequence: 1, received_order: 1 }),
			delivery({ webhook_id: "a", sequence: 1, received_order: 2 }),
			delivery({ webhook_id: "b", sequence: 1, received_order: 1 }),
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0].webhook_id).toBe("a");
		expect(renderWebhookFinding(findings[0])).toContain("SENDER_DUPLICATION");
	});
});
