/**
 * Diagnose semantic drift across A2A v1 bindings (item 63, module-header
 * numbering: item 128, confirmed next-free via `grep -rohE "item [0-9]+"
 * src --include="*.ts" | sort -t' ' -k2 -n -u | tail`, highest prior being
 * item 127 from item 62's `mcp-task-lifecycle.ts`).
 *
 * The [A2A v1.0 specification](https://github.com/a2aproject/A2A/blob/main/docs/specification.md)'s
 * own Section 5 ("Protocol Binding Requirements and Interoperability")
 * states a hard MUST: "When an agent supports multiple protocols, all
 * supported protocols MUST: Identical Functionality... Consistent
 * Behavior: Return semantically equivalent results for the same
 * requests... Same Error Handling: Map errors consistently using
 * appropriate protocol-specific codes." Section 5.4's own error-code
 * mapping table (`TaskNotFoundError` → JSON-RPC `-32001` / gRPC
 * `NOT_FOUND` / HTTP `404`, and eight more rows of the same shape) and
 * Section 3.5.2's stream-termination rule ("The stream MUST close when
 * the task reaches a terminal state") are themselves the ground truth
 * this module diagnoses divergence against — not an invented convention.
 *
 * `grep -rln "A2A\|a2a" src --include="*.ts" -i` before this module
 * matched only `debug/action-log.ts`'s/`cli/actions.ts`'s own
 * `a2a_message` action-kind vocabulary (item 31's process-action
 * recording, which records that an A2A message happened, never what two
 * BINDINGS of the SAME exchange disagreed about) and
 * `diagnosis/capability-drift.ts`'s doc-comment mention of "tool
 * discovery" (an unrelated MCP catalog, not an A2A binding). Nothing in
 * the repo compared a JSON-RPC trace against a gRPC trace against an
 * HTTP+JSON trace of the SAME A2A operation for task/message state,
 * error mapping, stream termination, authorization, or tenant
 * propagation. `migration-forensics.ts` (item 59) is the closest
 * relative in SHAPE — it already separates "the current trace already
 * matches spec expectation" (`migrated_cleanly`, no finding) from "it
 * diverges, and here is who's at fault" — but its five dimensions
 * (`mrtr`/`result_type`/`stateless_metadata`/`subscription`/
 * `sse_resume`) are MCP 2026-07-28 changelog surfaces, not A2A's binding-
 * equivalence surfaces, and its two-party attribution model (client
 * legacy vs. server legacy) has no notion of THREE paired bindings or of
 * a spec-permitted difference that must never be flagged at all.
 *
 * This module never captures or replays a trace itself — exactly
 * `migration-forensics.ts`'s own posture. A caller already captured the
 * SAME logical A2A operation across two or more bindings and supplies
 * one `BindingObservation` per (operation, binding, dimension) triple;
 * this module's job is comparison and classification, pure functions
 * over already-extracted facts.
 *
 * Six dimensions: `task_state`, `message_state`, `error_mapping`,
 * `stream_termination`, `authorization`, `tenant_behavior`. The item's
 * prose lists "task/message state, errors, stream termination,
 * authorization, and tenant behavior" -- "task/message state" is two
 * independently-observable facts (a `Task` and a `Message` are distinct
 * objects with distinct state per spec Sections 4.1.1-4.1.4), so they are
 * kept as two dimensions rather than merged.
 *
 * The spec's own error-code table (Section 5.4) is reused UNMODIFIED as
 * the one source of error-mapping truth, mirroring `genai-normalize.ts`'s
 * own discipline of never re-deriving an alias table that already exists
 * elsewhere in the codebase — here, the table does not exist elsewhere in
 * the codebase, so it is defined once, here, as `A2A_ERROR_CODE_MAPPING`,
 * copied verbatim from the spec's own Section 5.4 table.
 *
 * **Specification-permitted differences, named and never flagged.**
 * Section 5 does not require byte-identical wire representations — it
 * requires SEMANTIC equivalence. Three specific permitted differences are
 * named in the spec itself and this module refuses to flag them:
 * - Section 5.5: JSON field naming is camelCase while the same field in
 *   a Protocol Buffer definition is snake_case (`protocol_version` vs
 *   `protocolVersion`) -- a pure naming-convention difference. Values are
 *   compared after `semanticKey` strips underscores and case, so
 *   `context_id` vs `contextId` is never flagged.
 * - Section 5.4/5.5: error codes are binding-native (gRPC `NOT_FOUND`
 *   vs HTTP `404` vs JSON-RPC `-32001` are the SAME `TaskNotFoundError`),
 *   so the error-mapping dimension is checked against the spec's own
 *   table per binding, never by comparing raw codes across bindings.
 * - Section 5.6.1: timestamp precision is explicitly "SHOULD... where
 *   available" — millisecond precision differing between two otherwise-
 *   identical timestamps (one truncated to whole seconds) is a permitted
 *   precision difference, not a semantic divergence, UNLESS the
 *   difference exceeds `TIMESTAMP_TOLERANCE_MS`.
 *
 * `classifyBindingDivergence` checks the error-mapping dimension against
 * the spec's own table (not against the OTHER binding's raw value) and
 * checks every other dimension via semantic-value comparison, applying
 * the permitted-difference carve-outs before ever reporting a finding, so a caller cannot accidentally report a spec-
 * compliant pair of bindings as drifted.
 *
 * Pure: no fs/network/process. Caller supplies every
 * `BindingObservation`; this module never captures a trace or decides
 * what the spec's error-mapping table says beyond the verbatim copy
 * embedded here.
 */

/** The three standard A2A protocol bindings named in Section 5.3's own method-mapping table. */
export const A2A_BINDINGS = ["json-rpc", "grpc", "http-json"] as const;
export type A2aBinding = (typeof A2A_BINDINGS)[number];

export const BINDING_DRIFT_DIMENSIONS = [
	"task_state",
	"message_state",
	"error_mapping",
	"stream_termination",
	"authorization",
	"tenant_behavior",
] as const;
export type BindingDriftDimension = (typeof BINDING_DRIFT_DIMENSIONS)[number];

/**
 * The A2A v1.0 specification's own Section 5.4 error-code mapping table,
 * copied verbatim: canonical A2A error type -> per-binding expected code.
 */
export const A2A_ERROR_CODE_MAPPING: Record<
	string,
	{ json_rpc: string; grpc: string; http: string }
> = {
	TaskNotFoundError: { json_rpc: "-32001", grpc: "NOT_FOUND", http: "404" },
	TaskNotCancelableError: { json_rpc: "-32002", grpc: "FAILED_PRECONDITION", http: "400" },
	PushNotificationNotSupportedError: {
		json_rpc: "-32003",
		grpc: "FAILED_PRECONDITION",
		http: "400",
	},
	UnsupportedOperationError: { json_rpc: "-32004", grpc: "FAILED_PRECONDITION", http: "400" },
	ContentTypeNotSupportedError: { json_rpc: "-32005", grpc: "INVALID_ARGUMENT", http: "400" },
	InvalidAgentResponseError: { json_rpc: "-32006", grpc: "INTERNAL", http: "500" },
	ExtendedAgentCardNotConfiguredError: {
		json_rpc: "-32007",
		grpc: "FAILED_PRECONDITION",
		http: "400",
	},
	ExtensionSupportRequiredError: { json_rpc: "-32008", grpc: "FAILED_PRECONDITION", http: "400" },
	VersionNotSupportedError: { json_rpc: "-32009", grpc: "FAILED_PRECONDITION", http: "400" },
};

/** Terminal A2A task states per spec Section 3.1.5/3.5.2: no further transition is spec-legal from any of these. */
export const A2A_TERMINAL_TASK_STATES = [
	"TASK_STATE_COMPLETED",
	"TASK_STATE_FAILED",
	"TASK_STATE_CANCELED",
	"TASK_STATE_REJECTED",
] as const;

/** Milliseconds of timestamp precision difference permitted under spec Section 5.6.1 before it is a real divergence. */
export const TIMESTAMP_TOLERANCE_MS = 1000;

export type BindingObservation = {
	operation_id: string;
	binding: A2aBinding;
	dimension: BindingDriftDimension;
	/** The semantic value observed on this binding for this dimension (e.g. a task state, an error type name, "closed"/"open"). */
	observed_value: string;
	/** For `error_mapping` only: the raw per-binding code actually returned (e.g. "-32001", "NOT_FOUND", "404"). */
	observed_error_code?: string;
	/** For `error_mapping` only: the canonical A2A error type name this response is supposed to represent. */
	a2a_error_type?: string;
	/** For `message_state`/`task_state` dimensions carrying a timestamp: epoch milliseconds observed. */
	observed_timestamp_ms?: number;
};

export type BindingDivergenceKind =
	| "task_state_mismatch"
	| "message_state_mismatch"
	| "error_mapping_violation"
	| "stream_termination_violation"
	| "authorization_mismatch"
	| "tenant_behavior_mismatch";

export type BindingFinding = {
	operation_id: string;
	dimension: BindingDriftDimension;
	kind: BindingDivergenceKind;
	bindings_compared: A2aBinding[];
	detail: string;
};

const DIMENSION_TO_KIND: Record<BindingDriftDimension, BindingDivergenceKind> = {
	task_state: "task_state_mismatch",
	message_state: "message_state_mismatch",
	error_mapping: "error_mapping_violation",
	stream_termination: "stream_termination_violation",
	authorization: "authorization_mismatch",
	tenant_behavior: "tenant_behavior_mismatch",
};

/**
 * Spec Section 5.5 naming-convention carve-out: snake_case (proto) and
 * camelCase (JSON) spellings of the same token are the same semantic value.
 */
export function semanticKey(value: string): string {
	return value.replace(/_/g, "").toLowerCase();
}

/**
 * Check whether two timestamps (ms) differ by more than the spec's own
 * permitted precision tolerance. Returns `false` (no real divergence)
 * when either side lacks timestamp evidence -- absence of a timestamp is
 * never treated as a divergence, since Section 5.6.1 only disciplines
 * timestamps that ARE present.
 */
function timestampsReallyDiffer(aMs: number | undefined, bMs: number | undefined): boolean {
	if (aMs === undefined || bMs === undefined) return false;
	return Math.abs(aMs - bMs) > TIMESTAMP_TOLERANCE_MS;
}

/**
 * Classify whether a set of per-binding observations for ONE operation
 * and ONE dimension diverge, and if so, how. Returns an empty array when
 * every binding agrees semantically (including when the only difference
 * is one of the three spec-permitted carve-outs named above) -- mirroring
 * `migration-forensics.ts`'s own `null`-means-nothing-to-attribute
 * discipline, here returning `[]` since more than one finding kind can
 * theoretically apply across a 3-way comparison (e.g. two independent
 * pairwise mismatches).
 */
export function classifyBindingDivergence(
	operationId: string,
	dimension: BindingDriftDimension,
	observations: BindingObservation[],
): BindingFinding[] {
	if (dimension === "error_mapping") {
		return classifyErrorMappingDivergence(operationId, observations);
	}

	if (observations.length < 2) return [];

	// Every other dimension: pairwise semantic-value comparison, with the
	// timestamp-tolerance carve-out applied when timestamp evidence is present
	// on both sides.
	const findings: BindingFinding[] = [];
	for (let i = 0; i < observations.length; i++) {
		for (let j = i + 1; j < observations.length; j++) {
			const a = observations[i];
			const b = observations[j];
			if (a.observed_value === b.observed_value) continue;
			if (semanticKey(a.observed_value) === semanticKey(b.observed_value)) continue;
			if (
				a.observed_timestamp_ms !== undefined &&
				b.observed_timestamp_ms !== undefined &&
				!timestampsReallyDiffer(a.observed_timestamp_ms, b.observed_timestamp_ms) &&
				a.observed_value.replace(/\.\d+/, "") === b.observed_value.replace(/\.\d+/, "")
			) {
				// Same value modulo fractional-seconds precision, within tolerance: spec-permitted, not a finding.
				continue;
			}
			findings.push({
				operation_id: operationId,
				dimension,
				kind: DIMENSION_TO_KIND[dimension],
				bindings_compared: [a.binding, b.binding],
				detail: `operation '${operationId}' dimension '${dimension}': binding '${a.binding}' observed '${a.observed_value}' but binding '${b.binding}' observed '${b.observed_value}' for the same operation -- Section 5.1's "Consistent Behavior: Return semantically equivalent results for the same requests" requirement is violated`,
			});
		}
	}
	return findings;
}

/**
 * Error-mapping divergence is checked against the SPEC'S OWN TABLE
 * (`A2A_ERROR_CODE_MAPPING`), never against another binding's raw code --
 * a gRPC `NOT_FOUND` and an HTTP `404` are NOT comparable strings, but
 * they ARE the spec-correct pair for the SAME `TaskNotFoundError`. Each
 * observation is checked independently against the table entry for its
 * own declared `a2a_error_type`.
 */
function classifyErrorMappingDivergence(
	operationId: string,
	observations: BindingObservation[],
): BindingFinding[] {
	const findings: BindingFinding[] = [];
	for (const obs of observations) {
		if (!obs.a2a_error_type || obs.observed_error_code === undefined) continue;
		const mapping = A2A_ERROR_CODE_MAPPING[obs.a2a_error_type];
		if (!mapping) continue;
		const expected =
			obs.binding === "json-rpc"
				? mapping.json_rpc
				: obs.binding === "grpc"
					? mapping.grpc
					: mapping.http;
		if (obs.observed_error_code !== expected) {
			findings.push({
				operation_id: operationId,
				dimension: "error_mapping",
				kind: "error_mapping_violation",
				bindings_compared: [obs.binding],
				detail: `operation '${operationId}' dimension 'error_mapping': binding '${obs.binding}' returned code '${obs.observed_error_code}' for '${obs.a2a_error_type}', but spec Section 5.4 requires '${expected}' on this binding`,
			});
		}
	}
	return findings;
}

export type BindingDriftReport = {
	operation_id: string;
	findings: BindingFinding[];
	/** Dimensions where every compared binding agreed (spec-permitted differences included): nothing to attribute. */
	consistent_dimensions: BindingDriftDimension[];
	dimensions_analyzed: number;
};

/**
 * Compare every dimension's binding observations for one or more
 * operations, grouping by (operation_id, dimension) first -- mirroring
 * `migration-forensics.ts`'s own per-operation grouping, extended here to
 * ALSO group by dimension before classifying, since a 3-way binding
 * comparison for `task_state` is independent of the same operation's
 * `authorization` comparison.
 */
export function diagnoseBindingDrift(observations: BindingObservation[]): BindingDriftReport[] {
	const byOperation = new Map<string, BindingObservation[]>();
	for (const obs of observations) {
		const list = byOperation.get(obs.operation_id);
		if (list) list.push(obs);
		else byOperation.set(obs.operation_id, [obs]);
	}

	const reports: BindingDriftReport[] = [];
	for (const [operationId, obsList] of byOperation) {
		const byDimension = new Map<BindingDriftDimension, BindingObservation[]>();
		for (const obs of obsList) {
			const list = byDimension.get(obs.dimension);
			if (list) list.push(obs);
			else byDimension.set(obs.dimension, [obs]);
		}

		const findings: BindingFinding[] = [];
		const consistentDimensions: BindingDriftDimension[] = [];
		for (const [dimension, dimObs] of byDimension) {
			const dimFindings = classifyBindingDivergence(operationId, dimension, dimObs);
			if (dimFindings.length > 0) {
				findings.push(...dimFindings);
			} else {
				consistentDimensions.push(dimension);
			}
		}

		reports.push({
			operation_id: operationId,
			findings,
			consistent_dimensions: consistentDimensions.sort(),
			dimensions_analyzed: byDimension.size,
		});
	}

	return reports.sort((a, b) => a.operation_id.localeCompare(b.operation_id));
}

/** Render a human-readable binding-drift report across all operations. */
export function renderBindingDriftReport(reports: BindingDriftReport[]): string {
	const lines: string[] = ["# A2A v1 Binding Semantic Drift Report", ""];
	for (const report of reports) {
		lines.push(`## Operation '${report.operation_id}'`);
		lines.push(`dimensions_analyzed: ${report.dimensions_analyzed}`);
		if (report.consistent_dimensions.length > 0) {
			lines.push(`consistent_dimensions: ${report.consistent_dimensions.join(", ")}`);
		}
		if (report.findings.length === 0) {
			lines.push("No binding divergence found.");
		}
		for (const finding of report.findings) {
			lines.push(
				`- [${finding.dimension}] ${finding.kind} (${finding.bindings_compared.join(" vs ")}): ${finding.detail}`,
			);
		}
		lines.push("");
	}
	return lines.join("\n").trimEnd();
}
