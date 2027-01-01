import { expect, test } from "bun:test";
import { findFirstToolExposure } from "../../src/diagnosis/tool-exposure-diff.js";

test("reports the first excess field before a later excess tool", () => {
	const grants = new Map([["agent", new Map([["lookup", ["query"]]])]]);
	const result = findFirstToolExposure(grants, [
		{ event: "healthy", principal: "agent", tools: [{ name: "lookup", fields: ["query"] }] },
		{
			event: "field",
			principal: "agent",
			tools: [{ name: "lookup", fields: ["query", "details.key"] }],
		},
		{ event: "tool", principal: "agent", tools: [{ name: "edit", fields: [] }] },
	]);
	expect(result).toEqual({
		finding: { event: "field", principal: "agent", tool: "lookup", field: "details.key" },
		unsupported: [],
	});
});

test("distinguishes missing principal evidence and a known empty grant", () => {
	const result = findFirstToolExposure(new Map([["denied", new Map()]]), [
		{ event: "unknown", principal: "unknown", tools: [{ name: "lookup", fields: [] }] },
		{ event: "known", principal: "denied", tools: [{ name: "lookup", fields: [] }] },
	]);
	expect(result).toEqual({
		finding: { event: "known", principal: "denied", tool: "lookup" },
		unsupported: ["unknown"],
	});
});
