/** Diagnostic transfer audit tests (item 80). */
import { describe, expect, test } from "bun:test";
import {
	type TransferObservation,
	auditDiagnosticTransfer,
	renderDiagnosticTransferAudit,
} from "../../src/diagnosis/diagnostic-transfer-audit.js";

function obs(overrides: Partial<TransferObservation> = {}): TransferObservation {
	return {
		workflow_family: "etl",
		provider: "acme",
		version: "v1",
		correct: true,
		confidence: 0.8,
		...overrides,
	};
}

describe("auditDiagnosticTransfer", () => {
	test("groups observations by workflow_family/provider/version and computes per-cell stats", () => {
		const audit = auditDiagnosticTransfer([
			obs({ correct: true, confidence: 0.9 }),
			obs({ correct: false, confidence: 0.7 }),
		]);
		expect(audit.cells).toHaveLength(1);
		expect(audit.cells[0].n).toBe(2);
		expect(audit.cells[0].accuracy).toBe(0.5);
		expect(audit.cells[0].mean_confidence).toBeCloseTo(0.8, 5);
		expect(audit.cells[0].calibration_error).toBeCloseTo(0.3, 5);
	});

	test("distinct cells are reported separately, sorted deterministically", () => {
		const audit = auditDiagnosticTransfer([obs({ provider: "zeta" }), obs({ provider: "acme" })]);
		expect(audit.cells.map((c) => c.provider)).toEqual(["acme", "zeta"]);
	});

	test("a universe triple with zero observations is reported unsupported", () => {
		const audit = auditDiagnosticTransfer(
			[obs()],
			[
				{ workflow_family: "etl", provider: "acme", version: "v1" },
				{ workflow_family: "etl", provider: "acme", version: "v2" },
			],
		);
		expect(audit.unsupported_cells).toEqual([
			{ workflow_family: "etl", provider: "acme", version: "v2" },
		]);
	});

	test("with no universe supplied, unsupported_cells is always empty", () => {
		const audit = auditDiagnosticTransfer([obs()]);
		expect(audit.unsupported_cells).toHaveLength(0);
	});

	test("a cell with perfect calibration has zero calibration_error; rendering mentions both covered and unsupported cells", () => {
		const audit = auditDiagnosticTransfer(
			[obs({ correct: true, confidence: 1 }), obs({ correct: true, confidence: 1 })],
			[{ workflow_family: "other", provider: "x", version: "v9" }],
		);
		expect(audit.cells[0].calibration_error).toBe(0);
		const rendered = renderDiagnosticTransferAudit(audit);
		expect(rendered).toContain("etl/acme/v1");
		expect(rendered).toContain("UNSUPPORTED");
	});
});
