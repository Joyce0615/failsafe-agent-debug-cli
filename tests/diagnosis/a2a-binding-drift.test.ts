/**
 * A2A v1 binding semantic-drift diagnosis tests (item 63 — compare
 * paired JSON-RPC/gRPC/HTTP+JSON traces for task/message state, errors,
 * stream termination, authorization, and tenant behavior without
 * flagging specification-permitted differences).
 */
import { describe, expect, test } from "bun:test";
import {
	A2A_ERROR_CODE_MAPPING,
	type BindingObservation,
	classifyBindingDivergence,
	diagnoseBindingDrift,
	renderBindingDriftReport,
	semanticKey,
} from "../../src/diagnosis/a2a-binding-drift.js";

describe("classifyBindingDivergence > task_state", () => {
	test("identical task states across bindings is not a finding", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "task_state",
				observed_value: "TASK_STATE_COMPLETED",
			},
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "task_state",
				observed_value: "TASK_STATE_COMPLETED",
			},
			{
				operation_id: "op1",
				binding: "http-json",
				dimension: "task_state",
				observed_value: "TASK_STATE_COMPLETED",
			},
		];
		expect(classifyBindingDivergence("op1", "task_state", obs)).toHaveLength(0);
	});

	test("a differing task state across two bindings is a task_state_mismatch", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "task_state",
				observed_value: "TASK_STATE_WORKING",
			},
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "task_state",
				observed_value: "TASK_STATE_COMPLETED",
			},
		];
		const findings = classifyBindingDivergence("op1", "task_state", obs);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("task_state_mismatch");
		expect(findings[0].bindings_compared).toEqual(["json-rpc", "grpc"]);
	});

	test("snake_case vs camelCase spellings of the same value are spec-permitted (5.5), not a finding", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "tenant_behavior",
				observed_value: "context_id",
			},
			{
				operation_id: "op1",
				binding: "http-json",
				dimension: "tenant_behavior",
				observed_value: "contextId",
			},
		];
		expect(classifyBindingDivergence("op1", "tenant_behavior", obs)).toHaveLength(0);
		expect(semanticKey("TASK_STATE_COMPLETED")).not.toBe(semanticKey("TASK_STATE_FAILED"));
	});

	test("fewer than two observations cannot diverge", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "task_state",
				observed_value: "TASK_STATE_WORKING",
			},
		];
		expect(classifyBindingDivergence("op1", "task_state", obs)).toHaveLength(0);
	});
});

describe("classifyBindingDivergence > message_state timestamp tolerance (spec 5.6.1)", () => {
	test("a sub-second timestamp precision difference on an otherwise-identical value is spec-permitted, not a finding", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "message_state",
				observed_value: "sent@2025-10-28T10:30:00.142Z",
				observed_timestamp_ms: 1000,
			},
			{
				operation_id: "op1",
				binding: "http-json",
				dimension: "message_state",
				observed_value: "sent@2025-10-28T10:30:00Z",
				observed_timestamp_ms: 1500,
			},
		];
		expect(classifyBindingDivergence("op1", "message_state", obs)).toHaveLength(0);
	});

	test("a timestamp difference beyond the tolerance IS a finding, even with matching textual prefixes", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "message_state",
				observed_value: "sent@2025-10-28T10:30:00.000Z",
				observed_timestamp_ms: 0,
			},
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "message_state",
				observed_value: "sent@2025-10-28T10:30:05.000Z",
				observed_timestamp_ms: 5000,
			},
		];
		const findings = classifyBindingDivergence("op1", "message_state", obs);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("message_state_mismatch");
	});

	test("a semantically different value is still a finding regardless of timestamp evidence", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "message_state",
				observed_value: "role=agent",
				observed_timestamp_ms: 0,
			},
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "message_state",
				observed_value: "role=user",
				observed_timestamp_ms: 0,
			},
		];
		expect(classifyBindingDivergence("op1", "message_state", obs)).toHaveLength(1);
	});

	test("absence of timestamp evidence on one side never suppresses a real value mismatch", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "message_state",
				observed_value: "role=agent",
			},
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "message_state",
				observed_value: "role=user",
				observed_timestamp_ms: 0,
			},
		];
		expect(classifyBindingDivergence("op1", "message_state", obs)).toHaveLength(1);
	});
});

describe("classifyBindingDivergence > error_mapping (spec 5.4 table)", () => {
	test("each binding's own correct per-spec code for the same A2A error type is not a finding", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "error_mapping",
				observed_value: "TaskNotFoundError",
				a2a_error_type: "TaskNotFoundError",
				observed_error_code: "-32001",
			},
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "error_mapping",
				observed_value: "TaskNotFoundError",
				a2a_error_type: "TaskNotFoundError",
				observed_error_code: "NOT_FOUND",
			},
			{
				operation_id: "op1",
				binding: "http-json",
				dimension: "error_mapping",
				observed_value: "TaskNotFoundError",
				a2a_error_type: "TaskNotFoundError",
				observed_error_code: "404",
			},
		];
		expect(classifyBindingDivergence("op1", "error_mapping", obs)).toHaveLength(0);
	});

	test("comparing raw codes directly would wrongly flag spec-correct bindings -- this module never does that", () => {
		// NOT_FOUND !== 404 !== -32001 as raw strings, yet all three ARE the
		// spec-correct mapping for TaskNotFoundError. The previous test proves
		// none of these is reported; this test documents why: comparison is
		// against the table, never against another binding's raw value.
		expect(A2A_ERROR_CODE_MAPPING.TaskNotFoundError).toEqual({
			json_rpc: "-32001",
			grpc: "NOT_FOUND",
			http: "404",
		});
	});

	test("a binding returning the WRONG code for its own declared error type is an error_mapping_violation", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "error_mapping",
				observed_value: "TaskNotFoundError",
				a2a_error_type: "TaskNotFoundError",
				observed_error_code: "INTERNAL",
			},
		];
		const findings = classifyBindingDivergence("op1", "error_mapping", obs);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("error_mapping_violation");
		expect(findings[0].detail).toContain("INTERNAL");
		expect(findings[0].detail).toContain("NOT_FOUND");
	});

	test("an unrecognized a2a_error_type is skipped, never guessed against an invented mapping", () => {
		const obs: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "error_mapping",
				observed_value: "SomeMadeUpError",
				a2a_error_type: "SomeMadeUpError",
				observed_error_code: "INTERNAL",
			},
		];
		expect(classifyBindingDivergence("op1", "error_mapping", obs)).toHaveLength(0);
	});
});

describe("diagnoseBindingDrift", () => {
	test("groups by operation and dimension independently, reporting consistent dimensions separately from findings", () => {
		const observations: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "task_state",
				observed_value: "TASK_STATE_WORKING",
			},
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "task_state",
				observed_value: "TASK_STATE_COMPLETED",
			},
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "authorization",
				observed_value: "allowed",
			},
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "authorization",
				observed_value: "allowed",
			},
		];
		const [report] = diagnoseBindingDrift(observations);
		expect(report.operation_id).toBe("op1");
		expect(report.consistent_dimensions).toEqual(["authorization"]);
		expect(report.findings).toHaveLength(1);
		expect(report.findings[0].dimension).toBe("task_state");
		expect(report.dimensions_analyzed).toBe(2);
	});

	test("a clean operation across every dimension has an empty findings list", () => {
		const observations: BindingObservation[] = [
			{
				operation_id: "op2",
				binding: "json-rpc",
				dimension: "tenant_behavior",
				observed_value: "tenant-a",
			},
			{
				operation_id: "op2",
				binding: "http-json",
				dimension: "tenant_behavior",
				observed_value: "tenant-a",
			},
		];
		const [report] = diagnoseBindingDrift(observations);
		expect(report.findings).toHaveLength(0);
		expect(report.consistent_dimensions).toEqual(["tenant_behavior"]);
	});

	test("multiple operations are reported independently, sorted by operation_id", () => {
		const observations: BindingObservation[] = [
			{
				operation_id: "op-z",
				binding: "json-rpc",
				dimension: "task_state",
				observed_value: "TASK_STATE_WORKING",
			},
			{
				operation_id: "op-z",
				binding: "grpc",
				dimension: "task_state",
				observed_value: "TASK_STATE_WORKING",
			},
			{
				operation_id: "op-a",
				binding: "json-rpc",
				dimension: "authorization",
				observed_value: "allowed",
			},
			{
				operation_id: "op-a",
				binding: "grpc",
				dimension: "authorization",
				observed_value: "denied",
			},
		];
		const reports = diagnoseBindingDrift(observations);
		expect(reports.map((r) => r.operation_id)).toEqual(["op-a", "op-z"]);
		expect(reports[0].findings).toHaveLength(1);
		expect(reports[1].findings).toHaveLength(0);
	});
});

describe("renderBindingDriftReport", () => {
	test("renders consistent dimensions, findings, and a clean marker", () => {
		const observations: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "tenant_behavior",
				observed_value: "tenant-a",
			},
			{
				operation_id: "op1",
				binding: "http-json",
				dimension: "tenant_behavior",
				observed_value: "tenant-a",
			},
		];
		const rendered = renderBindingDriftReport(diagnoseBindingDrift(observations));
		expect(rendered).toContain("A2A v1 Binding Semantic Drift Report");
		expect(rendered).toContain("op1");
		expect(rendered).toContain("No binding divergence found.");
	});

	test("renders a stream_termination finding with the dimension and kind named", () => {
		const observations: BindingObservation[] = [
			{
				operation_id: "op1",
				binding: "json-rpc",
				dimension: "stream_termination",
				observed_value: "closed",
			},
			{
				operation_id: "op1",
				binding: "grpc",
				dimension: "stream_termination",
				observed_value: "open",
			},
		];
		const rendered = renderBindingDriftReport(diagnoseBindingDrift(observations));
		expect(rendered).toContain("stream_termination_violation");
	});
});
