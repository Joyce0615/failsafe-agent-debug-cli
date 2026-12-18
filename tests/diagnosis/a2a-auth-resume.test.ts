/** A2A authorization resume audit tests (item 75). */
import { describe, expect, test } from "bun:test";
import {
	type AuthResumeRecord,
	auditAuthResumes,
	checkAuthResume,
	renderAuthResumeFinding,
	resumeIsClean,
} from "../../src/diagnosis/a2a-auth-resume.js";

function record(overrides: Partial<AuthResumeRecord> = {}): AuthResumeRecord {
	return {
		task_id: "task-1",
		challenge_id: "chal-1",
		grant_id: "grant-1",
		grant_answers_challenge_id: "chal-1",
		resumed_task_id: "task-1",
		resumed_context_id: "ctx-1",
		resubmission_required: false,
		...overrides,
	};
}

describe("checkAuthResume", () => {
	test("a clean resume (all three bound to one task, no resubmission) produces no finding", () => {
		expect(checkAuthResume(record())).toHaveLength(0);
		expect(resumeIsClean(record())).toBe(true);
	});

	test("a grant answering a different challenge is grant_challenge_mismatch", () => {
		const findings = checkAuthResume(record({ grant_answers_challenge_id: "chal-other" }));
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("grant_challenge_mismatch");
	});

	test("a resume bound to a different task is resumed_task_mismatch", () => {
		const findings = checkAuthResume(record({ resumed_task_id: "task-other" }));
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("resumed_task_mismatch");
	});

	test("resubmission_required true is its own finding even when binding is otherwise clean", () => {
		const findings = checkAuthResume(record({ resubmission_required: true }));
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("resubmission_required");
	});

	test("a record with multiple problems reports all of them, not just the first", () => {
		const findings = checkAuthResume(
			record({ grant_answers_challenge_id: "chal-x", resubmission_required: true }),
		);
		expect(findings.map((f) => f.kind).sort()).toEqual(
			(["grant_challenge_mismatch", "resubmission_required"] as const).slice().sort(),
		);
	});
});

describe("auditAuthResumes", () => {
	test("flattens findings across multiple records and renders a line", () => {
		const findings = auditAuthResumes([record(), record({ resumed_task_id: "other" })]);
		expect(findings).toHaveLength(1);
		expect(renderAuthResumeFinding(findings[0])).toContain("RESUMED_TASK_MISMATCH");
	});
});
