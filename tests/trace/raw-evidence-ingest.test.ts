/**
 * Raw OTel GenAI/MCP telemetry evidence-ingestion tests (item 61 — build
 * verifiable evidence from raw OTel GenAI/MCP telemetry; convert spans,
 * events, and resource attributes into existing MRTR, subscription, and
 * shared-state inputs while preserving original IDs and field-level
 * evidence references).
 */
import { describe, expect, test } from "bun:test";
import {
	type RawEvidenceRecord,
	convertToBindingObservations,
	convertToMrtrRounds,
	convertToResourceOperations,
	convertToSubscriptionEvents,
	convertToTaskLifecycleEvents,
	fromGenAiSourceSpan,
	ingestRawEvidence,
	renderRawEvidenceIngestReport,
	resolveGenAiFieldEvidence,
} from "../../src/trace/raw-evidence-ingest.js";

describe("convertToMrtrRounds", () => {
	test("converts a well-formed input_required record", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-1",
				sequence: 1,
				attributes: {
					"mcp.mrtr.round_id": "r1",
					"mcp.mrtr.round_kind": "input_required",
					"mcp.mrtr.request_state": "s1",
					"mcp.mrtr.retry_params": { field: "email" },
				},
			},
		];
		const { rounds, skipped } = convertToMrtrRounds(records);
		expect(skipped).toHaveLength(0);
		expect(rounds).toHaveLength(1);
		expect(rounds[0].round_id).toBe("r1");
		expect(rounds[0].kind).toBe("input_required");
		expect(rounds[0].request_state).toBe("s1");
		expect(rounds[0].retry_params).toEqual({ field: "email" });
		expect(rounds[0].sequence).toBe(1);
	});

	test("records field-level evidence naming the exact raw record and attribute key", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-7",
				sequence: 3,
				attributes: {
					"mrtr.round_id": "r9",
					"mrtr.kind": "response",
					"mrtr.request_state": "s9",
				},
			},
		];
		const { rounds } = convertToMrtrRounds(records);
		const roundIdEvidence = rounds[0].evidence.find((e) => e.field === "round_id");
		expect(roundIdEvidence?.source_record_id).toBe("span-7");
		expect(roundIdEvidence?.source_key).toBe("mrtr.round_id");
		expect(roundIdEvidence?.value).toBe("r9");
	});

	test("original span id is preserved verbatim in evidence, never re-minted", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "a-very-specific-span-id-0xdeadbeef",
				sequence: 1,
				attributes: {
					"mcp.mrtr.round_id": "r1",
					"mcp.mrtr.round_kind": "input_required",
					"mcp.mrtr.request_state": "s1",
				},
			},
		];
		const { rounds } = convertToMrtrRounds(records);
		expect(
			rounds[0].evidence.every((e) => e.source_record_id === "a-very-specific-span-id-0xdeadbeef"),
		).toBe(true);
	});

	test("skips a record with no round_id, naming the gap instead of guessing", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-2",
				sequence: 1,
				attributes: { "mcp.mrtr.round_kind": "input_required", "mcp.mrtr.request_state": "s1" },
			},
		];
		const { rounds, skipped } = convertToMrtrRounds(records);
		expect(rounds).toHaveLength(0);
		expect(skipped).toHaveLength(1);
		expect(skipped[0].target).toBe("mrtr_round");
		expect(skipped[0].reason).toContain("round_id");
	});

	test("skips a record whose round_kind is not a recognized MRTR kind", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-3",
				sequence: 1,
				attributes: {
					"mcp.mrtr.round_id": "r1",
					"mcp.mrtr.round_kind": "something_else",
					"mcp.mrtr.request_state": "s1",
				},
			},
		];
		const { rounds, skipped } = convertToMrtrRounds(records);
		expect(rounds).toHaveLength(0);
		expect(skipped[0].reason).toContain("not 'input_required' or 'response'");
	});

	test("skips a record with no request_state", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-4",
				sequence: 1,
				attributes: { "mcp.mrtr.round_id": "r1", "mcp.mrtr.round_kind": "response" },
			},
		];
		const { rounds, skipped } = convertToMrtrRounds(records);
		expect(rounds).toHaveLength(0);
		expect(skipped[0].reason).toContain("request_state");
	});

	test("a round with no retry_params/payload omits those optional fields, not nulls", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-5",
				sequence: 1,
				attributes: {
					"mcp.mrtr.round_id": "r1",
					"mcp.mrtr.round_kind": "response",
					"mcp.mrtr.request_state": "s1",
				},
			},
		];
		const { rounds } = convertToMrtrRounds(records);
		expect(rounds[0].retry_params).toBeUndefined();
		expect(rounds[0].payload).toBeUndefined();
	});

	test("output feeds directly into item 51's diagnoseMrtrExchange", async () => {
		const { diagnoseMrtrExchange } = await import("../../src/diagnosis/mrtr.js");
		const records: RawEvidenceRecord[] = [
			{
				id: "span-ask",
				sequence: 1,
				attributes: {
					"mcp.mrtr.round_id": "r1",
					"mcp.mrtr.round_kind": "input_required",
					"mcp.mrtr.request_state": "s1",
				},
			},
		];
		const { rounds } = convertToMrtrRounds(records);
		const report = diagnoseMrtrExchange(rounds);
		expect(report.first_violated_round?.kind).toBe("missing_response");
	});
});

describe("convertToSubscriptionEvents", () => {
	test("converts a well-formed subscribe_acked record", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-1",
				sequence: 1,
				attributes: {
					"mcp.subscription.id": "sub1",
					"mcp.subscription.event_kind": "subscribe_acked",
					"mcp.subscription.owner_id": "client-a",
					"mcp.resource.uri": "file:///a.txt",
				},
			},
		];
		const { events, skipped } = convertToSubscriptionEvents(records);
		expect(skipped).toHaveLength(0);
		expect(events[0].subscription_id).toBe("sub1");
		expect(events[0].kind).toBe("subscribe_acked");
		expect(events[0].owner_id).toBe("client-a");
		expect(events[0].resource_uri).toBe("file:///a.txt");
	});

	test("owner_id falls back to mcp.session.id when no dedicated owner_id attribute is present", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-2",
				sequence: 1,
				attributes: {
					"mcp.subscription.id": "sub1",
					"mcp.subscription.event_kind": "update_delivered",
					"mcp.session.id": "session-xyz",
				},
			},
		];
		const { events } = convertToSubscriptionEvents(records);
		expect(events[0].owner_id).toBe("session-xyz");
		const ownerEvidence = events[0].evidence.find((e) => e.field === "owner_id");
		expect(ownerEvidence?.source_key).toBe("mcp.session.id");
	});

	test("a dedicated owner_id takes priority over the mcp.session.id fallback", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-3",
				sequence: 1,
				attributes: {
					"mcp.subscription.id": "sub1",
					"mcp.subscription.event_kind": "update_delivered",
					"mcp.subscription.owner_id": "client-a",
					"mcp.session.id": "session-xyz",
				},
			},
		];
		const { events } = convertToSubscriptionEvents(records);
		expect(events[0].owner_id).toBe("client-a");
	});

	test("skips a record with no subscription_id", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-4",
				sequence: 1,
				attributes: { "mcp.subscription.event_kind": "subscribe_acked", "mcp.session.id": "a" },
			},
		];
		const { events, skipped } = convertToSubscriptionEvents(records);
		expect(events).toHaveLength(0);
		expect(skipped[0].reason).toContain("subscription_id");
	});

	test("skips a record with an unrecognized subscription_event_kind", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-5",
				sequence: 1,
				attributes: {
					"mcp.subscription.id": "sub1",
					"mcp.subscription.event_kind": "not_a_real_kind",
					"mcp.session.id": "a",
				},
			},
		];
		const { events, skipped } = convertToSubscriptionEvents(records);
		expect(events).toHaveLength(0);
		expect(skipped[0].reason).toContain("not a recognized subscription event kind");
	});

	test("skips a record with no resolvable owner_id", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-6",
				sequence: 1,
				attributes: {
					"mcp.subscription.id": "sub1",
					"mcp.subscription.event_kind": "subscribe_acked",
				},
			},
		];
		const { events, skipped } = convertToSubscriptionEvents(records);
		expect(events).toHaveLength(0);
		expect(skipped[0].reason).toContain("owner_id");
	});

	test("update_sequence is read and coerced to a number", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-7",
				sequence: 1,
				attributes: {
					"mcp.subscription.id": "sub1",
					"mcp.subscription.event_kind": "update_delivered",
					"mcp.session.id": "a",
					"mcp.subscription.update_sequence": "5",
				},
			},
		];
		const { events } = convertToSubscriptionEvents(records);
		expect(events[0].update_sequence).toBe(5);
	});

	test("output feeds directly into item 52's diagnoseSubscriptionExchange", async () => {
		const { diagnoseSubscriptionExchange } = await import(
			"../../src/diagnosis/mcp-subscription.js"
		);
		const records: RawEvidenceRecord[] = [
			{
				id: "span-ack",
				sequence: 1,
				attributes: {
					"mcp.subscription.id": "sub1",
					"mcp.subscription.event_kind": "subscribe_acked",
					"mcp.subscription.owner_id": "client-a",
				},
			},
			{
				id: "span-update",
				sequence: 2,
				attributes: {
					"mcp.subscription.id": "sub1",
					"mcp.subscription.event_kind": "update_delivered",
					"mcp.subscription.owner_id": "client-b",
				},
			},
		];
		const { events } = convertToSubscriptionEvents(records);
		const report = diagnoseSubscriptionExchange(events);
		expect(report.findings.some((f) => f.kind === "cross_talk")).toBe(true);
	});
});

describe("convertToResourceOperations", () => {
	test("converts a well-formed write record", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-1",
				sequence: 1,
				attributes: {
					"failsafe.resource.id": "res1",
					"failsafe.resource.operation_kind": "write",
					"failsafe.resource.actor_id": "actor-a",
					"failsafe.resource.version": 2,
					"failsafe.resource.based_on_version": 1,
					"failsafe.resource.group_id": "g1",
				},
			},
		];
		const { operations, skipped } = convertToResourceOperations(records);
		expect(skipped).toHaveLength(0);
		expect(operations[0]).toMatchObject({
			id: "span-1",
			resource_id: "res1",
			kind: "write",
			actor_id: "actor-a",
			version: 2,
			based_on_version: 1,
			group_id: "g1",
		});
	});

	test("the operation id is the raw record id, preserved verbatim", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "unique-raw-id-123",
				sequence: 1,
				attributes: {
					"failsafe.resource.id": "res1",
					"failsafe.resource.operation_kind": "read",
					"failsafe.resource.actor_id": "actor-a",
					"failsafe.resource.version": 1,
				},
			},
		];
		const { operations } = convertToResourceOperations(records);
		expect(operations[0].id).toBe("unique-raw-id-123");
	});

	test("skips a record with no resource_id", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-2",
				sequence: 1,
				attributes: {
					"failsafe.resource.operation_kind": "write",
					"failsafe.resource.actor_id": "a",
					"failsafe.resource.version": 1,
				},
			},
		];
		const { operations, skipped } = convertToResourceOperations(records);
		expect(operations).toHaveLength(0);
		expect(skipped[0].reason).toContain("resource_id");
	});

	test("skips a record with an invalid operation_kind", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-3",
				sequence: 1,
				attributes: {
					"failsafe.resource.id": "res1",
					"failsafe.resource.operation_kind": "delete",
					"failsafe.resource.actor_id": "a",
					"failsafe.resource.version": 1,
				},
			},
		];
		const { operations, skipped } = convertToResourceOperations(records);
		expect(operations).toHaveLength(0);
		expect(skipped[0].reason).toContain("not 'read' or 'write'");
	});

	test("skips a record with no version, never defaulting it to 0", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-4",
				sequence: 1,
				attributes: {
					"failsafe.resource.id": "res1",
					"failsafe.resource.operation_kind": "read",
					"failsafe.resource.actor_id": "a",
				},
			},
		];
		const { operations, skipped } = convertToResourceOperations(records);
		expect(operations).toHaveLength(0);
		expect(skipped[0].reason).toContain("version");
	});

	test("skips a record with no actor_id", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-5",
				sequence: 1,
				attributes: {
					"failsafe.resource.id": "res1",
					"failsafe.resource.operation_kind": "read",
					"failsafe.resource.version": 1,
				},
			},
		];
		const { operations, skipped } = convertToResourceOperations(records);
		expect(operations).toHaveLength(0);
		expect(skipped[0].reason).toContain("actor_id");
	});

	test("output feeds directly into item 53's diagnoseSharedStateRaces", async () => {
		const { diagnoseSharedStateRaces } = await import("../../src/diagnosis/shared-state-race.js");
		const records: RawEvidenceRecord[] = [
			{
				id: "op-1",
				sequence: 1,
				attributes: {
					"failsafe.resource.id": "res1",
					"failsafe.resource.operation_kind": "write",
					"failsafe.resource.actor_id": "a",
					"failsafe.resource.version": 1,
				},
			},
			{
				id: "op-2",
				sequence: 2,
				attributes: {
					"failsafe.resource.id": "res1",
					"failsafe.resource.operation_kind": "write",
					"failsafe.resource.actor_id": "b",
					"failsafe.resource.version": 2,
					"failsafe.resource.based_on_version": 0,
				},
			},
		];
		const { operations } = convertToResourceOperations(records);
		const order = {
			edges: [],
			rejected_clock_edges: [],
			contradictions: [],
			happensBefore: () => false,
			concurrent: () => true,
			uncertainty: [],
		};
		const diagnosis = diagnoseSharedStateRaces(operations, order);
		expect(diagnosis.findings.some((f) => f.kind === "lost_update")).toBe(true);
	});
});

describe("convertToTaskLifecycleEvents", () => {
	test("converts a well-formed task_created record", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-1",
				sequence: 1,
				attributes: {
					"mcp.task.id": "task-1",
					"mcp.task.event_kind": "task_created",
					"mcp.task.status": "working",
					"mcp.task.ttl_ms": 5000,
					"mcp.task.observed_at_ms": 100,
				},
			},
		];
		const { events, skipped } = convertToTaskLifecycleEvents(records);
		expect(skipped).toHaveLength(0);
		expect(events[0]).toMatchObject({
			task_id: "task-1",
			kind: "task_created",
			status: "working",
			ttl_ms: 5000,
			observed_at_ms: 100,
			sequence: 1,
		});
	});

	test("field-level evidence names the exact raw record and attribute key", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-7",
				sequence: 1,
				attributes: { "mcp.task.id": "task-9", "mcp.task.event_kind": "cancel_requested" },
			},
		];
		const { events } = convertToTaskLifecycleEvents(records);
		const taskIdEvidence = events[0].evidence.find((e) => e.field === "task_id");
		expect(taskIdEvidence?.source_record_id).toBe("span-7");
		expect(taskIdEvidence?.source_key).toBe("mcp.task.id");
		expect(taskIdEvidence?.value).toBe("task-9");
	});

	test("a null ttl_ms is preserved as null, never coerced to undefined or 0", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-null-ttl",
				sequence: 1,
				attributes: {
					"mcp.task.id": "task-1",
					"mcp.task.event_kind": "task_created",
					"mcp.task.ttl_ms": null,
				},
			},
		];
		const { events } = convertToTaskLifecycleEvents(records);
		expect(events[0].ttl_ms).toBeNull();
	});

	test("skips a record with no task_id, naming the gap instead of guessing", () => {
		const records: RawEvidenceRecord[] = [
			{ id: "span-2", sequence: 1, attributes: { "mcp.task.event_kind": "task_created" } },
		];
		const { events, skipped } = convertToTaskLifecycleEvents(records);
		expect(events).toHaveLength(0);
		expect(skipped[0].target).toBe("task_lifecycle_event");
		expect(skipped[0].reason).toContain("task_id");
	});

	test("skips a record whose task_event_kind is not a recognized MCP Tasks event kind", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-3",
				sequence: 1,
				attributes: { "mcp.task.id": "task-1", "mcp.task.event_kind": "tasks/subscribe" },
			},
		];
		const { events, skipped } = convertToTaskLifecycleEvents(records);
		expect(events).toHaveLength(0);
		expect(skipped[0].reason).toContain("not a recognized MCP Tasks event kind");
	});

	test("an unrecognized status attribute is simply omitted, not fabricated", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-4",
				sequence: 1,
				attributes: {
					"mcp.task.id": "task-1",
					"mcp.task.event_kind": "get_polled",
					"mcp.task.status": "bogus",
				},
			},
		];
		const { events } = convertToTaskLifecycleEvents(records);
		expect(events[0].status).toBeUndefined();
	});

	test("output feeds directly into item 62's diagnoseTaskLifecycleExchange", async () => {
		const { diagnoseTaskLifecycleExchange } = await import(
			"../../src/diagnosis/mcp-task-lifecycle.js"
		);
		const records: RawEvidenceRecord[] = [
			{
				id: "span-created",
				sequence: 1,
				attributes: {
					"mcp.task.id": "task-1",
					"mcp.task.event_kind": "task_created",
					"mcp.task.status": "working",
				},
			},
			{
				id: "span-polled",
				sequence: 2,
				attributes: {
					"mcp.task.id": "task-1",
					"mcp.task.event_kind": "get_polled",
					"mcp.task.status": "completed",
				},
			},
		];
		const { events } = convertToTaskLifecycleEvents(records);
		const report = diagnoseTaskLifecycleExchange(events);
		expect(report.first_violation?.kind).toBe("sdk_update_loss");
	});
});

describe("convertToBindingObservations", () => {
	const base = {
		"a2a.operation.id": "op-1",
		"a2a.protocol_binding": "JSONRPC",
		"a2a.drift.dimension": "task_state",
		"a2a.observed_value": "TASK_STATE_COMPLETED",
	};

	test("converts a well-formed record and normalizes the spec's AgentCard binding names", () => {
		const records: RawEvidenceRecord[] = [
			{ id: "s1", sequence: 1, attributes: base },
			{ id: "s2", sequence: 2, attributes: { ...base, "a2a.protocol_binding": "GRPC" } },
			{ id: "s3", sequence: 3, attributes: { ...base, "a2a.protocol_binding": "HTTP+JSON" } },
		];
		const { observations, skipped } = convertToBindingObservations(records);
		expect(skipped).toHaveLength(0);
		expect(observations.map((o) => o.binding)).toEqual(["json-rpc", "grpc", "http-json"]);
		expect(observations[0].operation_id).toBe("op-1");
		expect(observations[0].dimension).toBe("task_state");
	});

	test("field-level evidence names the exact raw record and attribute key", () => {
		const { observations } = convertToBindingObservations([
			{ id: "span-9", sequence: 1, attributes: base },
		]);
		const ev = observations[0].evidence.find((e) => e.field === "operation_id");
		expect(ev?.source_record_id).toBe("span-9");
		expect(ev?.source_key).toBe("a2a.operation.id");
	});

	test("error_mapping accepts the declared error type as its value and carries code and type", () => {
		const { observations, skipped } = convertToBindingObservations([
			{
				id: "e1",
				sequence: 1,
				attributes: {
					"a2a.operation.id": "op-1",
					"a2a.protocol_binding": "GRPC",
					"a2a.drift.dimension": "error_mapping",
					"a2a.error.type": "TaskNotFoundError",
					"a2a.error.code": "NOT_FOUND",
				},
			},
		]);
		expect(skipped).toHaveLength(0);
		expect(observations[0].a2a_error_type).toBe("TaskNotFoundError");
		expect(observations[0].observed_error_code).toBe("NOT_FOUND");
		expect(observations[0].observed_value).toBe("TaskNotFoundError");
	});

	test("skips a record with no operation id, binding, dimension, or value, naming the gap", () => {
		const { observations, skipped } = convertToBindingObservations([
			{ id: "a", sequence: 1, attributes: { ...base, "a2a.operation.id": undefined } },
			{ id: "b", sequence: 2, attributes: { ...base, "a2a.protocol_binding": undefined } },
			{ id: "c", sequence: 3, attributes: { ...base, "a2a.drift.dimension": undefined } },
			{ id: "d", sequence: 4, attributes: { ...base, "a2a.observed_value": undefined } },
		]);
		expect(observations).toHaveLength(0);
		expect(skipped.map((s) => s.record_id)).toEqual(["a", "b", "c", "d"]);
		expect(skipped.every((s) => s.target === "binding_observation")).toBe(true);
	});

	test("skips a custom-binding URI and an unknown dimension rather than force-fitting them", () => {
		const { observations, skipped } = convertToBindingObservations([
			{
				id: "x",
				sequence: 1,
				attributes: {
					...base,
					"a2a.protocol_binding": "https://example.com/bindings/websocket/v1",
				},
			},
			{ id: "y", sequence: 2, attributes: { ...base, "a2a.drift.dimension": "vibes" } },
		]);
		expect(observations).toHaveLength(0);
		expect(skipped[0].reason).toContain("not one of JSONRPC, GRPC, HTTP+JSON");
		expect(skipped[1].reason).toContain("not a recognized binding-drift dimension");
	});

	test("output feeds directly into item 63's diagnoseBindingDrift", async () => {
		const { diagnoseBindingDrift } = await import("../../src/diagnosis/a2a-binding-drift.js");
		const { observations } = convertToBindingObservations([
			{
				id: "s1",
				sequence: 1,
				attributes: { ...base, "a2a.observed_value": "TASK_STATE_WORKING" },
			},
			{ id: "s2", sequence: 2, attributes: { ...base, "a2a.protocol_binding": "GRPC" } },
		]);
		const [report] = diagnoseBindingDrift(observations);
		expect(report.findings[0].kind).toBe("task_state_mismatch");
	});
});

describe("resolveGenAiFieldEvidence", () => {
	test("resolves a GenAI canonical field with the same evidence shape", () => {
		const record: RawEvidenceRecord = {
			id: "span-1",
			sequence: 1,
			attributes: { "gen_ai.agent.name": "my-agent" },
		};
		const evidence = resolveGenAiFieldEvidence(record, "agent_name");
		expect(evidence?.field).toBe("agent_name");
		expect(evidence?.source_record_id).toBe("span-1");
		expect(evidence?.source_key).toBe("gen_ai.agent.name");
		expect(evidence?.value).toBe("my-agent");
	});

	test("returns undefined when the field cannot be resolved from any alias", () => {
		const record: RawEvidenceRecord = { id: "span-2", sequence: 1, attributes: {} };
		expect(resolveGenAiFieldEvidence(record, "agent_name")).toBeUndefined();
	});
});

describe("fromGenAiSourceSpan", () => {
	test("adapts a GenAiSourceSpan into a RawEvidenceRecord, preserving span_id and attributes", () => {
		const span = {
			span_id: "span-99",
			name: "test",
			start_ms: 0,
			duration_ms: 1,
			attributes: { "gen_ai.tool.name": "search" },
		};
		const record = fromGenAiSourceSpan(span, 5);
		expect(record.id).toBe("span-99");
		expect(record.sequence).toBe(5);
		expect(record.attributes).toEqual({ "gen_ai.tool.name": "search" });
	});
});

describe("ingestRawEvidence", () => {
	test("a record can convert into more than one target", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-multi",
				sequence: 1,
				attributes: {
					"mcp.mrtr.round_id": "r1",
					"mcp.mrtr.round_kind": "input_required",
					"mcp.mrtr.request_state": "s1",
					"failsafe.resource.id": "res1",
					"failsafe.resource.operation_kind": "read",
					"failsafe.resource.actor_id": "a",
					"failsafe.resource.version": 1,
				},
			},
		];
		const { report } = ingestRawEvidence(records);
		expect(report.mrtr_rounds_converted).toBe(1);
		expect(report.resource_operations_converted).toBe(1);
		expect(report.subscription_events_converted).toBe(0);
	});

	test("a record convertible into nothing is skipped by every converter and reported once per target", () => {
		const records: RawEvidenceRecord[] = [{ id: "span-empty", sequence: 1, attributes: {} }];
		const { report } = ingestRawEvidence(records);
		expect(report.mrtr_rounds_converted).toBe(0);
		expect(report.subscription_events_converted).toBe(0);
		expect(report.resource_operations_converted).toBe(0);
		expect(report.task_lifecycle_events_converted).toBe(0);
		expect(report.binding_observations_converted).toBe(0);
		expect(report.skipped).toHaveLength(5);
	});

	test("total_records reflects the input batch size regardless of conversion outcome", () => {
		const records: RawEvidenceRecord[] = [
			{ id: "a", sequence: 1, attributes: {} },
			{ id: "b", sequence: 2, attributes: {} },
		];
		const { report } = ingestRawEvidence(records);
		expect(report.total_records).toBe(2);
	});
});

describe("renderRawEvidenceIngestReport", () => {
	test("renders counts and skipped records", () => {
		const records: RawEvidenceRecord[] = [{ id: "span-empty", sequence: 1, attributes: {} }];
		const { report } = ingestRawEvidence(records);
		const rendered = renderRawEvidenceIngestReport(report);
		expect(rendered).toContain("Raw Evidence Ingestion Report");
		expect(rendered).toContain("span-empty");
	});

	test("renders a clean summary when a record satisfies every target and nothing is skipped", () => {
		const records: RawEvidenceRecord[] = [
			{
				id: "span-ok",
				sequence: 1,
				attributes: {
					"mcp.mrtr.round_id": "r1",
					"mcp.mrtr.round_kind": "response",
					"mcp.mrtr.request_state": "s1",
					"mcp.subscription.id": "sub1",
					"mcp.subscription.event_kind": "subscribe_acked",
					"mcp.subscription.owner_id": "client-a",
					"failsafe.resource.id": "res1",
					"failsafe.resource.operation_kind": "read",
					"failsafe.resource.actor_id": "actor-a",
					"failsafe.resource.version": 1,
					"mcp.task.id": "task-1",
					"mcp.task.event_kind": "task_created",
					"mcp.task.status": "working",
					"a2a.operation.id": "op-1",
					"a2a.protocol_binding": "JSONRPC",
					"a2a.drift.dimension": "task_state",
					"a2a.observed_value": "TASK_STATE_WORKING",
				},
			},
		];
		const { report } = ingestRawEvidence(records);
		const rendered = renderRawEvidenceIngestReport(report);
		expect(rendered).toContain("No records skipped.");
	});
});
