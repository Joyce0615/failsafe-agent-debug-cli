/**
 * Bind a diagnosis to an evidence-custody manifest (item 65, module-header
 * numbering: item 130, next-free after item 129).
 *
 * `custody.ts` (item 85) hash-chains pipeline stages; it has no per-diagnosis
 * statement of WHAT source material was read, over WHAT capture window, under
 * WHAT clock model, with WHAT redaction declared. This module adds that
 * manifest and a `manifest_digest` a diagnosis carries, reusing custody.ts's
 * `canonicalize`/`contentHash` unmodified as the only hashing truth.
 *
 * Source CONTENT is hashed and never stored in the manifest. A diagnosis
 * bound to a manifest can later be checked for: altered manifest, altered
 * diagnosis body, or a source whose current content no longer matches.
 * Pure: no fs/network/clock (the capture window is caller-supplied).
 */
import { canonicalize, contentHash, sha256 } from "./custody.js";

export type ClockModel =
	| "utc_synchronized"
	| "local_unsynchronized"
	| "logical_sequence"
	| "unknown";

export type ManifestSource = {
	source_id: string;
	/** Where the material came from (e.g. "otel-collector", "ci-log"). */
	provenance: string;
	content_hash: string;
	bytes: number;
};

export type LineageStep = { step: string; input_ids: string[]; output_id: string };

export type EvidenceManifest = {
	schema_version: "0.1";
	sources: ManifestSource[];
	capture_window: { start_ms: number; end_ms: number };
	clock_model: ClockModel;
	redaction: { declared: boolean; policy?: string };
	lineage: LineageStep[];
};

export type ManifestSourceInput = { source_id: string; provenance: string; content: string };

export type BuildManifestInput = {
	sources: ManifestSourceInput[];
	capture_window: { start_ms: number; end_ms: number };
	clock_model: ClockModel;
	redaction: { declared: boolean; policy?: string };
	lineage?: LineageStep[];
};

export function buildEvidenceManifest(input: BuildManifestInput): EvidenceManifest {
	if (input.capture_window.end_ms < input.capture_window.start_ms) {
		throw new Error("capture_window end_ms precedes start_ms");
	}
	const ids = new Set<string>();
	const sources = input.sources
		.map((s) => {
			if (ids.has(s.source_id)) throw new Error(`duplicate source_id '${s.source_id}'`);
			ids.add(s.source_id);
			return {
				source_id: s.source_id,
				provenance: s.provenance,
				content_hash: sha256(s.content),
				bytes: Buffer.byteLength(s.content),
			};
		})
		.sort((a, b) => a.source_id.localeCompare(b.source_id));
	return {
		schema_version: "0.1",
		sources,
		capture_window: input.capture_window,
		clock_model: input.clock_model,
		redaction: input.redaction,
		lineage: input.lineage ?? [],
	};
}

export function manifestDigest(manifest: EvidenceManifest): string {
	return contentHash(manifest);
}

export type BoundDiagnosis<T> = T & {
	evidence_manifest: EvidenceManifest;
	evidence_manifest_digest: string;
	/** Digest of the diagnosis body (everything but the two binding fields). */
	diagnosis_digest: string;
};

function bodyOf<T extends Record<string, unknown>>(d: BoundDiagnosis<T>): Record<string, unknown> {
	const { evidence_manifest: _m, evidence_manifest_digest: _d, diagnosis_digest: _b, ...body } = d;
	return body;
}

export function bindDiagnosisToManifest<T extends Record<string, unknown>>(
	diagnosis: T,
	manifest: EvidenceManifest,
): BoundDiagnosis<T> {
	return {
		...diagnosis,
		evidence_manifest: manifest,
		evidence_manifest_digest: manifestDigest(manifest),
		diagnosis_digest: contentHash(diagnosis),
	};
}

export type BindingProblem =
	| "manifest_digest_mismatch"
	| "diagnosis_body_altered"
	| "source_content_changed"
	| "source_missing"
	| "undeclared_clock_model"
	| "undeclared_redaction"
	| "lineage_references_unknown_source";

export type BindingVerification = {
	ok: boolean;
	problems: { kind: BindingProblem; detail: string }[];
};

/**
 * Verify a bound diagnosis. `current_sources` (optional) re-hashes live
 * material; without it, source freshness is not asserted either way.
 */
export function verifyBoundDiagnosis<T extends Record<string, unknown>>(
	bound: BoundDiagnosis<T>,
	current_sources?: ManifestSourceInput[],
): BindingVerification {
	const problems: BindingVerification["problems"] = [];
	const m = bound.evidence_manifest;
	if (manifestDigest(m) !== bound.evidence_manifest_digest) {
		problems.push({
			kind: "manifest_digest_mismatch",
			detail: "manifest does not hash to the digest the diagnosis carries",
		});
	}
	if (contentHash(bodyOf(bound)) !== bound.diagnosis_digest) {
		problems.push({
			kind: "diagnosis_body_altered",
			detail: "diagnosis body does not hash to its recorded digest",
		});
	}
	if (m.clock_model === "unknown") {
		problems.push({
			kind: "undeclared_clock_model",
			detail: "clock model is 'unknown'; temporal claims are unverifiable",
		});
	}
	if (!m.redaction.declared) {
		problems.push({ kind: "undeclared_redaction", detail: "redaction status was not declared" });
	}
	const known = new Set(m.sources.map((s) => s.source_id));
	for (const step of m.lineage) {
		for (const id of step.input_ids) {
			if (!known.has(id) && !m.lineage.some((l) => l.output_id === id)) {
				problems.push({
					kind: "lineage_references_unknown_source",
					detail: `lineage step '${step.step}' input '${id}'`,
				});
			}
		}
	}
	if (current_sources) {
		const byId = new Map(current_sources.map((s) => [s.source_id, s.content]));
		for (const s of m.sources) {
			const live = byId.get(s.source_id);
			if (live === undefined)
				problems.push({ kind: "source_missing", detail: `source '${s.source_id}'` });
			else if (sha256(live) !== s.content_hash) {
				problems.push({ kind: "source_content_changed", detail: `source '${s.source_id}'` });
			}
		}
	}
	return { ok: problems.length === 0, problems };
}

export { canonicalize as canonicalizeManifest };
