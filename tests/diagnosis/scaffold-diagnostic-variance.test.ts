import { expect, test } from "bun:test";
import { decomposeDiagnosticVariance } from "../../src/diagnosis/scaffold-diagnostic-variance.js";

const matrix = (values: number[]) =>
	values.map((score, index) => ({
		task: index < 2 ? "a" : "b",
		scaffold: index % 2 ? "new" : "old",
		score,
	}));

test("separates additive task and scaffold variance", () => {
	expect(decomposeDiagnosticVariance(matrix([0, 2, 2, 4]))).toMatchObject({
		status: "measured",
		taskVariance: 1,
		scaffoldVariance: 1,
		residualVariance: 0,
	});
});

test("attributes task–scaffold interaction to residual variance", () => {
	expect(decomposeDiagnosticVariance(matrix([0, 2, 2, 0]))).toMatchObject({
		status: "measured",
		taskVariance: 0,
		scaffoldVariance: 0,
		residualVariance: 1,
	});
});

test("marks incomplete or repeated cells unsupported", () => {
	const samples = matrix([0, 2, 2, 4]);
	expect(decomposeDiagnosticVariance(samples.slice(0, 3))).toEqual({
		status: "unsupported",
		reason: "missing_cell",
	});
	expect(decomposeDiagnosticVariance([...samples, samples[0]])).toEqual({
		status: "unsupported",
		reason: "duplicate_cell",
	});
});
