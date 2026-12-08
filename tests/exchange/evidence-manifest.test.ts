/** Evidence-custody manifest binding tests (item 65). */
import { describe, expect, test } from "bun:test";
import {
	bindDiagnosisToManifest,
	buildEvidenceManifest,
	manifestDigest,
	verifyBoundDiagnosis,
} from "../../src/exchange/evidence-manifest.js";

const inputs = {
	sources: [
		{ source_id: "log", provenance: "ci-log", content: "boom at line 3" },
		{ source_id: "trace", provenance: "otel", content: "{spans}" },
	],
	capture_window: { start_ms: 1000, end_ms: 2000 },
	clock_model: "utc_synchronized" as const,
	redaction: { declared: true, policy: "default-scrub" },
	lineage: [{ step: "normalize", input_ids: ["trace"], output_id: "norm" }],
};
const diagnosis = { root_cause: "null_reference", confidence: 0.8 };

describe("evidence manifest", () => {
	test("hashes source content without storing it, deterministically and order-independent", () => {
		const a = buildEvidenceManifest(inputs);
		const b = buildEvidenceManifest({ ...inputs, sources: [...inputs.sources].reverse() });
		expect(manifestDigest(a)).toBe(manifestDigest(b));
		expect(JSON.stringify(a)).not.toContain("boom at line 3");
		expect(a.sources[0].bytes).toBeGreaterThan(0);
	});

	test("rejects an inverted capture window and duplicate source ids", () => {
		expect(() =>
			buildEvidenceManifest({ ...inputs, capture_window: { start_ms: 5, end_ms: 1 } }),
		).toThrow();
		expect(() =>
			buildEvidenceManifest({ ...inputs, sources: [inputs.sources[0], inputs.sources[0]] }),
		).toThrow();
	});

	test("a bound diagnosis carries the manifest digest and verifies clean", () => {
		const m = buildEvidenceManifest(inputs);
		const bound = bindDiagnosisToManifest(diagnosis, m);
		expect(bound.evidence_manifest_digest).toBe(manifestDigest(m));
		expect(verifyBoundDiagnosis(bound, inputs.sources)).toEqual({ ok: true, problems: [] });
	});

	test("tampering with the manifest or diagnosis body is detected", () => {
		const bound = bindDiagnosisToManifest(diagnosis, buildEvidenceManifest(inputs));
		const m2 = {
			...bound,
			evidence_manifest: { ...bound.evidence_manifest, clock_model: "logical_sequence" as const },
		};
		expect(verifyBoundDiagnosis(m2).problems.map((p) => p.kind)).toContain(
			"manifest_digest_mismatch",
		);
		const d2 = { ...bound, confidence: 0.99 };
		expect(verifyBoundDiagnosis(d2).problems.map((p) => p.kind)).toContain(
			"diagnosis_body_altered",
		);
	});

	test("changed or missing source material is reported; absence of live sources asserts nothing", () => {
		const bound = bindDiagnosisToManifest(diagnosis, buildEvidenceManifest(inputs));
		const kinds = verifyBoundDiagnosis(bound, [
			{ source_id: "log", provenance: "x", content: "different" },
		]).problems.map((p) => p.kind);
		expect(kinds).toContain("source_content_changed");
		expect(kinds).toContain("source_missing");
		expect(verifyBoundDiagnosis(bound).ok).toBe(true);
	});

	test("unknown clock model, undeclared redaction, and dangling lineage are flagged", () => {
		const m = buildEvidenceManifest({
			...inputs,
			clock_model: "unknown",
			redaction: { declared: false },
			lineage: [{ step: "x", input_ids: ["ghost"], output_id: "o" }],
		});
		const kinds = verifyBoundDiagnosis(bindDiagnosisToManifest(diagnosis, m)).problems.map(
			(p) => p.kind,
		);
		expect(kinds).toEqual([
			"undeclared_clock_model",
			"undeclared_redaction",
			"lineage_references_unknown_source",
		]);
	});
});
