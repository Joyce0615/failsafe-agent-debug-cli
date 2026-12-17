/** Task-input misbinding diagnosis tests (item 74). */
import { describe, expect, test } from "bun:test";
import {
	type BoundResponse,
	type TaskInputLink,
	findMisbindings,
	firstCrossedResponse,
	renderMisbindingFinding,
} from "../../src/diagnosis/task-input-misbinding.js";

function link(overrides: Partial<TaskInputLink> = {}): TaskInputLink {
	return {
		request_id: "req-1",
		task_id: "task-1",
		generation_id: "gen-1",
		actor_id: "actor-1",
		issued_at_ms: 1_000,
		...overrides,
	};
}
function response(overrides: Partial<BoundResponse> = {}): BoundResponse {
	return {
		request_id: "req-1",
		task_id: "task-1",
		generation_id: "gen-1",
		actor_id: "actor-1",
		received_at_ms: 1_500,
		...overrides,
	};
}

describe("findMisbindings", () => {
	test("a response whose identifiers all match its link produces no finding", () => {
		expect(findMisbindings([link()], [response()])).toHaveLength(0);
	});

	test("a response with no recorded issuing link is unknown_request", () => {
		const findings = findMisbindings([], [response()]);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("unknown_request");
	});

	test("a response diverging on task_id only is crossed_response naming exactly that field", () => {
		const findings = findMisbindings([link()], [response({ task_id: "task-2" })]);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("crossed_response");
		expect(findings[0].diverged_fields).toEqual(["task_id"]);
	});

	test("a response diverging on multiple fields names all of them", () => {
		const findings = findMisbindings(
			[link()],
			[response({ task_id: "task-2", actor_id: "actor-9" })],
		);
		expect(findings[0].diverged_fields).toEqual(["task_id", "actor_id"]);
	});
});

describe("firstCrossedResponse", () => {
	test("returns null when there are no crossed responses, even with an unknown_request present", () => {
		expect(firstCrossedResponse([], [response()])).toBeNull();
	});

	test("returns the earliest crossed_response by received_at_ms and renders a line", () => {
		const links = [link({ request_id: "a" }), link({ request_id: "b" })];
		const responses = [
			response({ request_id: "a", task_id: "task-X", received_at_ms: 2_000 }),
			response({ request_id: "b", generation_id: "gen-X", received_at_ms: 1_200 }),
		];
		const first = firstCrossedResponse(links, responses);
		expect(first?.request_id).toBe("b");
		expect(renderMisbindingFinding(first!)).toContain("CROSSED_RESPONSE");
	});
});
