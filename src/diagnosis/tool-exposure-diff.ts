interface ToolExposure {
	event: string;
	principal: string;
	tools: readonly { name: string; fields: readonly string[] }[];
}
interface ExcessExposure {
	event: string;
	principal: string;
	tool: string;
	field?: string;
}

export function findFirstToolExposure(
	grants: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>,
	events: readonly ToolExposure[],
): { finding: ExcessExposure | null; unsupported: string[] } {
	const unsupported: string[] = [];
	for (const { event, principal, tools } of events) {
		const allowedTools = grants.get(principal);
		if (!allowedTools) {
			unsupported.push(event);
			continue;
		}
		for (const tool of tools) {
			const fields = allowedTools.get(tool.name);
			if (!fields) return { finding: { event, principal, tool: tool.name }, unsupported };
			const field = tool.fields.find((value) => !fields.includes(value));
			if (field !== undefined)
				return { finding: { event, principal, tool: tool.name, field }, unsupported };
		}
	}
	return { finding: null, unsupported };
}
