import { expect, test } from "bun:test";
import { diagnoseFalseCompletion } from "../../src/diagnosis/false-completion.js";

test("names all outstanding resources at completion", () => {
	const result = diagnoseFalseCompletion([
		{ id: "child-start", kind: "opened", resource: "child", target: "child-a" },
		{ id: "input-start", kind: "opened", resource: "input", target: "question-a" },
		{ id: "lease-start", kind: "opened", resource: "lease", target: "grant-a" },
		{ id: "effect-start", kind: "opened", resource: "effect", target: "write-a" },
		{ id: "terminal", kind: "completed" },
		{ id: "effect-done", kind: "settled", resource: "effect", target: "write-a" },
	]);
	expect(result).toEqual({
		terminal: "terminal",
		blockers: [
			{ resource: "child", target: "child-a", openedAt: "child-start" },
			{ resource: "input", target: "question-a", openedAt: "input-start" },
			{ resource: "lease", target: "grant-a", openedAt: "lease-start" },
			{ resource: "effect", target: "write-a", openedAt: "effect-start" },
		],
	});
});

test("excludes settled resources and distinguishes an absent terminal", () => {
	expect(
		diagnoseFalseCompletion([
			{ id: "a", kind: "opened", resource: "child", target: "worker" },
			{ id: "b", kind: "settled", resource: "child", target: "worker" },
			{ id: "c", kind: "completed" },
		]),
	).toEqual({ terminal: "c", blockers: [] });
	expect(diagnoseFalseCompletion([])).toBeNull();
});
