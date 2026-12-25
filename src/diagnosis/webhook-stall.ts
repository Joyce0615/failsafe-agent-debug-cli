interface AttemptEvidence {
	verification?: "passed" | "failed";
	acknowledgement?: "received" | "lost";
}

interface WebhookEvidence {
	senderCaptureComplete: boolean;
	attempts: readonly AttemptEvidence[];
	nowMs: number;
	expiresAtMs: number;
	maxAttempts: number;
}

/** Report the latest confirmed stall for one webhook delivery. */
export function diagnoseWebhookStall(evidence: WebhookEvidence) {
	const { attempts, nowMs, expiresAtMs, maxAttempts, senderCaptureComplete } = evidence;
	if (attempts.some((attempt) => attempt.acknowledgement === "received")) return "acknowledged";
	if (nowMs >= expiresAtMs) return "expired";
	const last = attempts.at(-1);
	if (!last) return senderCaptureComplete ? "missing_send" : "indeterminate";
	const failure =
		last.verification === "failed"
			? "failed_verification"
			: last.verification === "passed" && last.acknowledgement === "lost"
				? "lost_acknowledgement"
				: undefined;
	if (!failure) return "indeterminate";
	return attempts.length >= maxAttempts ? "retry_exhausted" : failure;
}
