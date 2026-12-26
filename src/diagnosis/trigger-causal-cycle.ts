type TriggerEvent = { id: string; parent?: string; trigger: string } & (
	| { kind: "activate"; activation: string }
	| { kind: "cancel"; disarmed?: boolean }
);

function findCycle(events: readonly TriggerEvent[]): string[] | null {
	const parents = new Map(events.map(({ id, parent }) => [id, parent]));
	const visited = new Set<string>();
	for (const event of events) {
		const chain = new Map<string, number>();
		let current: string | undefined = event.id;
		while (current !== undefined && parents.has(current) && !visited.has(current)) {
			const start = chain.get(current);
			if (start !== undefined) return [...Array.from(chain.keys()).slice(start), current];
			chain.set(current, chain.size);
			current = parents.get(current);
		}
		for (const id of chain.keys()) visited.add(id);
	}
	return null;
}

/** Caller supplies distinct event IDs and an observed order for the duplicate/disarm checks. */
export function diagnoseTriggerCausality(events: readonly TriggerEvent[]) {
	const activationIds = new Map<string, string>();
	const duplicates: { trigger: string; first: string; repeated: string }[] = [];
	let firstFailedDisarm: { trigger: string; parent: string | undefined; event: string } | null =
		null;
	for (const event of events) {
		if (event.kind === "activate") {
			const key = JSON.stringify([event.trigger, event.activation]);
			const first = activationIds.get(key);
			if (first === undefined) activationIds.set(key, event.id);
			else duplicates.push({ trigger: event.trigger, first, repeated: event.id });
		} else if (event.disarmed === false) {
			firstFailedDisarm ??= { trigger: event.trigger, parent: event.parent, event: event.id };
		}
	}
	return { cycle: findCycle(events), duplicates, firstFailedDisarm };
}
