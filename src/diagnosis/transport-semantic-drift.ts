interface HttpObservation {
	operation: string;
	status: number;
	cancelled?: boolean;
	error?: string;
}

interface StdioObservation {
	operation: string;
	outcome: "ok" | "cancelled" | "error";
	error?: string;
}

export function compareTransportTraces(
	http: readonly HttpObservation[],
	stdio: readonly StdioObservation[],
) {
	const left = new Map(http.map((step) => [step.operation, step]));
	const right = new Map(stdio.map((step) => [step.operation, step]));
	const duplicates = new Set<string>();
	for (const trace of [http, stdio]) {
		const seen = new Set<string>();
		for (const { operation } of trace) {
			if (seen.has(operation)) duplicates.add(operation);
			seen.add(operation);
		}
	}
	const differences: { operation: string; reason: string }[] = [];
	for (const operation of new Set([...left.keys(), ...right.keys()])) {
		const a = left.get(operation);
		const b = right.get(operation);
		if (duplicates.has(operation)) differences.push({ operation, reason: "ambiguous" });
		else if (!a) differences.push({ operation, reason: "missing_http" });
		else if (!b) differences.push({ operation, reason: "missing_stdio" });
		else {
			const state = a.cancelled ? "cancelled" : a.status >= 200 && a.status < 300 ? "ok" : "error";
			if (state !== b.outcome) differences.push({ operation, reason: "outcome" });
			else if (state === "error" && (!a.error || !b.error))
				differences.push({ operation, reason: "unknown_error_class" });
			else if (state === "error" && a.error !== b.error)
				differences.push({ operation, reason: "error_class" });
		}
	}
	return differences;
}
