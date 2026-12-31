interface ErrorSemantics {
	retryable?: boolean;
	origin?: string;
	terminal?: boolean;
}
const fields = ["retryable", "origin", "terminal"] as const;

export function detectErrorNormalizationLoss(source: ErrorSemantics, translated: ErrorSemantics) {
	const differences: { field: (typeof fields)[number]; reason: "lost" | "changed" }[] = [];
	for (const field of fields) {
		if (source[field] === undefined || source[field] === translated[field]) continue;
		differences.push({ field, reason: translated[field] === undefined ? "lost" : "changed" });
	}
	return differences;
}
