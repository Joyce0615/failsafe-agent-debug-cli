type Resource = "child" | "input" | "lease" | "effect";
type CompletionEvent =
	| { id: string; kind: "opened" | "settled"; resource: Resource; target: string }
	| { id: string; kind: "completed" };

interface Blocker {
	resource: Resource;
	target: string;
	openedAt: string;
}

/** Inspect normalized events for one run in causal order up to its first reported completion. */
export function diagnoseFalseCompletion(
	events: readonly CompletionEvent[],
): { terminal: string; blockers: Blocker[] } | null {
	const pending = new Map<string, Blocker>();
	for (const event of events) {
		if (event.kind === "completed") return { terminal: event.id, blockers: [...pending.values()] };
		const key = JSON.stringify([event.resource, event.target]);
		if (event.kind === "settled") pending.delete(key);
		else if (!pending.has(key)) {
			pending.set(key, { resource: event.resource, target: event.target, openedAt: event.id });
		}
	}
	return null;
}
