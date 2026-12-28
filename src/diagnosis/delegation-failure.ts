interface DelegationVerificationEvidence {
	event: string;
	fresh?: boolean;
	replayed?: boolean;
	keyMatched?: boolean;
	audienceMatched?: boolean;
	scopeContained?: boolean;
}

type FailureReason =
	| "stale_proof"
	| "replayed_proof"
	| "key_mismatch"
	| "audience_drift"
	| "excess_delegation";

/** Categorize recorded verifier results without consuming proofs, tokens, or keys. */
export function diagnoseDelegationFailure(evidence: DelegationVerificationEvidence) {
	const reasons: FailureReason[] = [];
	if (evidence.fresh === false) reasons.push("stale_proof");
	if (evidence.replayed === true) reasons.push("replayed_proof");
	if (evidence.keyMatched === false) reasons.push("key_mismatch");
	if (evidence.audienceMatched === false) reasons.push("audience_drift");
	if (evidence.scopeContained === false) reasons.push("excess_delegation");
	return { event: evidence.event, reasons };
}
