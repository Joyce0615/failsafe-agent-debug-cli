/** MCP era mismatch diagnosis tests (item 73). */
import { describe, expect, test } from "bun:test";
import {
	type RoutingObservation,
	classifyEraMismatch,
	explainEraMismatches,
	renderEraMismatchFinding,
} from "../../src/diagnosis/mcp-era-mismatch.js";

function obs(overrides: Partial<RoutingObservation> = {}): RoutingObservation {
	return {
		request_id: "r1",
		client_declared_era: "legacy",
		server_handled_era: "current",
		sdk_translated: false,
		...overrides,
	};
}

describe("classifyEraMismatch", () => {
	test("matching declared and handled eras produce no finding", () => {
		expect(
			classifyEraMismatch(obs({ client_declared_era: "current", server_handled_era: "current" })),
		).toBeNull();
	});

	test("client declared legacy while server handled current, no SDK translation, attributes to client", () => {
		const finding = classifyEraMismatch(obs());
		expect(finding).not.toBeNull();
		expect(finding?.attribution).toBe("client");
	});

	test("client declared current while server handled legacy, no SDK translation, attributes to server", () => {
		const finding = classifyEraMismatch(
			obs({ client_declared_era: "current", server_handled_era: "legacy" }),
		);
		expect(finding).not.toBeNull();
		expect(finding?.attribution).toBe("server");
	});

	test("a mismatch with SDK translation in between attributes to sdk_translation regardless of direction", () => {
		const finding = classifyEraMismatch(obs({ sdk_translated: true }));
		expect(finding).not.toBeNull();
		expect(finding?.attribution).toBe("sdk_translation");
	});
});

describe("explainEraMismatches", () => {
	test("keeps only the actual mismatches across a batch and renders a line", () => {
		const findings = explainEraMismatches([
			obs({ request_id: "a" }),
			obs({ request_id: "b", client_declared_era: "current", server_handled_era: "current" }),
			obs({ request_id: "c", sdk_translated: true }),
		]);
		expect(findings.map((f) => f.request_id)).toEqual(["a", "c"]);
		const rendered = renderEraMismatchFinding(findings[0]);
		expect(rendered).toContain("CLIENT");
	});
});
