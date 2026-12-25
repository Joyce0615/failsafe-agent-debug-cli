import { expect, test } from "bun:test";
import { diagnoseWebhookStall } from "../../src/diagnosis/webhook-stall.js";

const baseline = {
	senderCaptureComplete: true,
	attempts: [],
	nowMs: 10,
	expiresAtMs: 20,
	maxAttempts: 2,
};
test("distinguishes missing send and failed verification", () => {
	expect(diagnoseWebhookStall(baseline)).toBe("missing_send");
	expect(diagnoseWebhookStall({ ...baseline, attempts: [{ verification: "failed" }] })).toBe(
		"failed_verification",
	);
	expect(diagnoseWebhookStall({ ...baseline, senderCaptureComplete: false })).toBe("indeterminate");
});

test("distinguishes lost acknowledgement, exhaustion, and expiry", () => {
	const evidence = {
		...baseline,
		attempts: [{ verification: "passed", acknowledgement: "lost" }] as const,
	};
	expect(diagnoseWebhookStall(evidence)).toBe("lost_acknowledgement");
	expect(diagnoseWebhookStall({ ...evidence, maxAttempts: 1 })).toBe("retry_exhausted");
	expect(diagnoseWebhookStall({ ...evidence, nowMs: 20 })).toBe("expired");
});

test("a received acknowledgement closes the delivery", () => {
	expect(
		diagnoseWebhookStall({ ...baseline, nowMs: 30, attempts: [{ acknowledgement: "received" }] }),
	).toBe("acknowledged");
});
