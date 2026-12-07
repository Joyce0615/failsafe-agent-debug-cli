/**
 * Build verifiable evidence from raw OTel GenAI/MCP telemetry (item 61,
 * module-header numbering: item 126, confirmed next-free via
 * `grep -rohE "item [0-9]+" src --include="*.ts" | sort -t' ' -k2 -n -u | tail`,
 * highest prior being item 125 from item 60's `evidence-sufficiency.ts`).
 * Extended by item 62 (`convertToTaskLifecycleEvents`) to also convert
 * into `diagnosis/mcp-task-lifecycle.ts`'s `TaskLifecycleEvent[]`, the
 * fourth target alongside MRTR/subscription/resource-operation, and by
 * item 63 (`convertToBindingObservations`) to convert raw A2A span/event
 * records into `diagnosis/a2a-binding-drift.ts`'s `BindingObservation[]`,
 * the fifth target.
 *
 * Items 51–53 each built a diagnoser — `mrtr.ts`'s `diagnoseMrtrExchange`,
 * `mcp-subscription.ts`'s `diagnoseSubscriptionExchange`,
 * `shared-state-race.ts`'s `diagnoseSharedStateRaces` — against an
 * already-structured input shape (`MrtrRound[]`, `SubscriptionEvent[]`,
 * `ResourceOperation[]`). Every one of those shapes is documented as
 * "caller supplies this, already captured and sequenced" — which is
 * correct as far as it goes, but leaves a real gap this item closes: a
 * caller observing a live MCP/GenAI integration does not HAVE an
 * `MrtrRound[]` lying around. It has raw OpenTelemetry spans (with
 * `gen_ai.*`/`mcp.*` attributes, per `trace/genai-normalize.ts`'s item 57
 * alias ladder and `telemetry/mcp-conventions.ts`'s item 11 span shape)
 * and raw span/notification events. Without a module that converts THOSE
 * into the diagnosers' own input types, items 51–53 (and now item 62's
 * `mcp-task-lifecycle.ts`) can only ever be exercised against hand-built
 * fixtures, never a real trace.
 *
 * `grep -rln "GenAiSourceSpan\|NormalizedSpan" src --include="*.ts"`
 * before this module matched only `trace/normalize.ts` (backend-shape
 * normalization into `NormalizedSpan`), `trace/genai-normalize.ts`
 * (alias resolution into `GenAiSpan`), `trace/diagnose.ts`/
 * `trace/conformance.ts` (causal-graph wiring and OTel structural
 * conformance) — none of them produce an `MrtrRound`, `SubscriptionEvent`,
 * or `ResourceOperation`. This module is the missing adapter layer
 * between "a raw span/event batch" and "an input the item 51/52/53
 * diagnosers already accept", reusing `genai-normalize.ts`'s
 * `resolveField`/`ATTRIBUTE_ALIASES` UNMODIFIED as the one source of
 * attribute-alias resolution truth (never a second, parallel alias list).
 *
 * Three disciplines carried over from every prior ingestion module in
 * this project:
 *
 * 1. **Field-level evidence provenance, always.** Every field on every
 *    emitted round/event/operation is accompanied by a `FieldEvidence`
 *    record naming the exact raw span/event id and attribute key it came
 *    from — mirroring `genai-normalize.ts`'s own `FieldResolution.
 *    source_key` discipline, extended here to also record WHICH raw
 *    record supplied it, since this module ingests a whole batch, not
 *    one span at a time. A diagnosis built from converted evidence can
 *    always be traced back to the exact raw attribute that produced it;
 *    nothing here guesses or synthesizes a round/event/operation field
 *    that was not actually present on some raw record.
 * 2. **Original IDs preserved verbatim.** A raw span's `span_id` (or a
 *    raw event's own id) is carried through into the round/event/
 *    operation's own evidence list unmodified — never re-minted, never
 *    hashed, never truncated — so a caller can always correlate a
 *    converted finding back to the exact span/event it was built from in
 *    the original backend.
 * 3. **Refuse to guess structure the raw evidence does not declare.**
 *    `convertToMrtrRounds`/`convertToSubscriptionEvents`/
 *    `convertToResourceOperations` each skip a raw record missing a
 *    field their target shape requires (no `round_id` → not convertible
 *    to an MRTR round; no `subscription_id` → not convertible to a
 *    subscription event; no `resource_id`/`kind`/`version` → not
 *    convertible to a resource operation) and report it in
 *    `skipped_records` rather than fabricating a default, mirroring
 *    `authorization-drift.ts`'s (item 44) `lost_policy_source` and
 *    `mcp-subscription.ts`'s (item 52) `transport_uncertain_
 *    subscriptions` discipline of naming an evidence gap as an evidence
 *    gap, never silently dropping or inventing it.
 *
 * Pure: no fs/network/process. The caller supplies already-fetched raw
 * span/event payloads (typically from `trace/normalize.ts`'s backend
 * adapters or a live OTel collector export); this module never fetches a
 * trace itself.
 */
import {
	A2A_BINDINGS,
	type A2aBinding,
	BINDING_DRIFT_DIMENSIONS,
	type BindingDriftDimension,
} from "../diagnosis/a2a-binding-drift.js";
import { type CanonicalField, type GenAiSourceSpan, resolveField } from "./genai-normalize.js";

/** A pointer from one converted field back to the exact raw record/attribute that supplied it. */
export type FieldEvidence = {
	field: string;
	/** The raw span/event id this value came from — preserved verbatim, never re-minted. */
	source_record_id: string;
	/** The raw attribute key the value was read from. */
	source_key: string;
	value: string | number | boolean;
};

export type SkippedRecord = {
	record_id: string;
	target:
		| "mrtr_round"
		| "subscription_event"
		| "resource_operation"
		| "task_lifecycle_event"
		| "binding_observation";
	reason: string;
};

/**
 * One raw OTel span/event, generalized just enough to carry the MCP/GenAI
 * attribute surface items 51–53 need. Satisfied directly by a
 * `GenAiSourceSpan` (item 57) or by a raw `resources/subscribe` /
 * MRTR-round notification event normalized into the same shape.
 */
export type RawEvidenceRecord = {
	id: string;
	/** Caller-supplied monotonic position; the sole ordering truth this module uses (never re-derived). */
	sequence: number;
	attributes: Record<string, unknown>;
};

/** MCP/MRTR-specific attribute keys this module resolves, alongside `genai-normalize.ts`'s GenAI aliases. */
export const MCP_RAW_ATTRIBUTE_KEYS = {
	round_id: ["mcp.mrtr.round_id", "mrtr.round_id"],
	round_kind: ["mcp.mrtr.round_kind", "mrtr.kind"],
	request_state: ["mcp.mrtr.request_state", "mrtr.request_state"],
	retry_params: ["mcp.mrtr.retry_params", "mrtr.retry_params"],
	payload: ["mcp.mrtr.payload", "mrtr.payload"],
	subscription_id: ["mcp.subscription.id"],
	subscription_event_kind: ["mcp.subscription.event_kind"],
	owner_id: ["mcp.subscription.owner_id", "mcp.session.id"],
	resource_uri: ["mcp.resource.uri"],
	update_sequence: ["mcp.subscription.update_sequence"],
	resource_id: ["failsafe.resource.id"],
	operation_kind: ["failsafe.resource.operation_kind"],
	actor_id: ["failsafe.resource.actor_id"],
	version: ["failsafe.resource.version"],
	based_on_version: ["failsafe.resource.based_on_version"],
	group_id: ["failsafe.resource.group_id"],
	task_id: ["mcp.task.id", "taskId"],
	task_event_kind: ["mcp.task.event_kind"],
	task_status: ["mcp.task.status", "status"],
	task_ttl_ms: ["mcp.task.ttl_ms", "ttl"],
	task_observed_at_ms: ["mcp.task.observed_at_ms"],
	a2a_operation_id: ["a2a.operation.id"],
	a2a_binding: ["a2a.protocol_binding", "a2a.binding"],
	a2a_dimension: ["a2a.drift.dimension"],
	a2a_observed_value: ["a2a.observed_value"],
	a2a_error_type: ["a2a.error.type"],
	a2a_error_code: ["a2a.error.code"],
	a2a_observed_timestamp_ms: ["a2a.observed_timestamp_ms"],
} as const;

function readRaw(attrs: Record<string, unknown>, keys: readonly string[]): unknown {
	for (const key of keys) {
		if (attrs[key] !== undefined) return attrs[key];
	}
	return undefined;
}

function sourceKeyUsed(
	attrs: Record<string, unknown>,
	keys: readonly string[],
): string | undefined {
	for (const key of keys) {
		if (attrs[key] !== undefined) return key;
	}
	return undefined;
}

function readString(attrs: Record<string, unknown>, keys: readonly string[]): string | undefined {
	const value = readRaw(attrs, keys);
	if (typeof value === "string" && value.length > 0) return value;
	if (typeof value === "number") return String(value);
	return undefined;
}

function readNumber(attrs: Record<string, unknown>, keys: readonly string[]): number | undefined {
	const value = readRaw(attrs, keys);
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const n = Number(value);
		if (Number.isFinite(n)) return n;
	}
	return undefined;
}

function readJsonValue(attrs: Record<string, unknown>, keys: readonly string[]): unknown {
	const value = readRaw(attrs, keys);
	if (value === undefined) return undefined;
	if (typeof value === "string") {
		try {
			return JSON.parse(value);
		} catch {
			return value;
		}
	}
	return value;
}

export type MrtrRoundConversion = {
	round_id: string;
	sequence: number;
	kind: "input_required" | "response";
	request_state: string;
	retry_params?: Record<string, unknown>;
	payload?: unknown;
	evidence: FieldEvidence[];
};

export type MrtrConversionResult = {
	rounds: MrtrRoundConversion[];
	skipped: SkippedRecord[];
};

/**
 * Convert raw records into item 51's `MrtrRound[]` input shape.
 *
 * A record with no `round_id`, no `round_kind` resolving to a known MRTR
 * round kind, or no `request_state` cannot be a valid MRTR round and is
 * named in `skipped`, not guessed. `kind`/`request_state` are read from
 * the dedicated MRTR attribute keys, never inferred from a GenAI
 * `operation` field, since an MRTR round is a protocol-level concept with
 * no GenAI equivalent.
 */
export function convertToMrtrRounds(records: RawEvidenceRecord[]): MrtrConversionResult {
	const rounds: MrtrRoundConversion[] = [];
	const skipped: SkippedRecord[] = [];

	for (const record of records) {
		const attrs = record.attributes;
		const roundId = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.round_id);
		if (roundId === undefined) {
			skipped.push({
				record_id: record.id,
				target: "mrtr_round",
				reason: "no round_id attribute present",
			});
			continue;
		}
		const rawKind = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.round_kind);
		const kind = rawKind === "input_required" || rawKind === "response" ? rawKind : undefined;
		if (kind === undefined) {
			skipped.push({
				record_id: record.id,
				target: "mrtr_round",
				reason: `round_kind attribute is ${rawKind === undefined ? "absent" : `'${rawKind}', not 'input_required' or 'response'`}`,
			});
			continue;
		}
		const requestState = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.request_state);
		if (requestState === undefined) {
			skipped.push({
				record_id: record.id,
				target: "mrtr_round",
				reason: "no request_state attribute present",
			});
			continue;
		}

		const evidence: FieldEvidence[] = [
			{
				field: "round_id",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.round_id) as string,
				value: roundId,
			},
			{
				field: "kind",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.round_kind) as string,
				value: kind,
			},
			{
				field: "request_state",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.request_state) as string,
				value: requestState,
			},
		];

		const retryParams = readJsonValue(attrs, MCP_RAW_ATTRIBUTE_KEYS.retry_params);
		const payload = readJsonValue(attrs, MCP_RAW_ATTRIBUTE_KEYS.payload);

		rounds.push({
			round_id: roundId,
			sequence: record.sequence,
			kind,
			request_state: requestState,
			...(retryParams !== undefined && typeof retryParams === "object" && retryParams !== null
				? { retry_params: retryParams as Record<string, unknown> }
				: {}),
			...(payload !== undefined ? { payload } : {}),
			evidence,
		});
	}

	return { rounds, skipped };
}

export type SubscriptionEventConversion = {
	subscription_id: string;
	sequence: number;
	owner_id: string;
	kind:
		| "subscribe_requested"
		| "subscribe_acked"
		| "update_delivered"
		| "unsubscribe_requested"
		| "unsubscribe_acked"
		| "connection_closed";
	resource_uri?: string;
	update_sequence?: number;
	payload?: unknown;
	evidence: FieldEvidence[];
};

export type SubscriptionConversionResult = {
	events: SubscriptionEventConversion[];
	skipped: SkippedRecord[];
};

const SUBSCRIPTION_KINDS = new Set([
	"subscribe_requested",
	"subscribe_acked",
	"update_delivered",
	"unsubscribe_requested",
	"unsubscribe_acked",
	"connection_closed",
]);

/**
 * Convert raw records into item 52's `SubscriptionEvent[]` input shape.
 *
 * `owner_id` falls back to `mcp.session.id` (the one transport-level
 * identity `mcp-conventions.ts`'s item 11 span already declares) only
 * when no dedicated `mcp.subscription.owner_id` is present — both name
 * the same fact (who this event concerns), so this is the identical
 * "most authoritative first" discipline `ATTRIBUTE_ALIASES` already
 * applies, not a second invented rule. A record with no `subscription_id`,
 * no recognized `subscription_event_kind`, or no resolvable `owner_id` is
 * named in `skipped`.
 */
export function convertToSubscriptionEvents(
	records: RawEvidenceRecord[],
): SubscriptionConversionResult {
	const events: SubscriptionEventConversion[] = [];
	const skipped: SkippedRecord[] = [];

	for (const record of records) {
		const attrs = record.attributes;
		const subscriptionId = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.subscription_id);
		if (subscriptionId === undefined) {
			skipped.push({
				record_id: record.id,
				target: "subscription_event",
				reason: "no subscription_id attribute present",
			});
			continue;
		}
		const rawKind = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.subscription_event_kind);
		if (rawKind === undefined || !SUBSCRIPTION_KINDS.has(rawKind)) {
			skipped.push({
				record_id: record.id,
				target: "subscription_event",
				reason: `subscription_event_kind attribute is ${rawKind === undefined ? "absent" : `'${rawKind}', not a recognized subscription event kind`}`,
			});
			continue;
		}
		const ownerId = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.owner_id);
		if (ownerId === undefined) {
			skipped.push({
				record_id: record.id,
				target: "subscription_event",
				reason: "no owner_id (nor fallback mcp.session.id) attribute present",
			});
			continue;
		}

		const evidence: FieldEvidence[] = [
			{
				field: "subscription_id",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.subscription_id) as string,
				value: subscriptionId,
			},
			{
				field: "kind",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.subscription_event_kind) as string,
				value: rawKind,
			},
			{
				field: "owner_id",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.owner_id) as string,
				value: ownerId,
			},
		];

		const resourceUri = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.resource_uri);
		const updateSequence = readNumber(attrs, MCP_RAW_ATTRIBUTE_KEYS.update_sequence);
		const payload = readJsonValue(attrs, MCP_RAW_ATTRIBUTE_KEYS.payload);

		events.push({
			subscription_id: subscriptionId,
			sequence: record.sequence,
			owner_id: ownerId,
			kind: rawKind as SubscriptionEventConversion["kind"],
			...(resourceUri !== undefined ? { resource_uri: resourceUri } : {}),
			...(updateSequence !== undefined ? { update_sequence: updateSequence } : {}),
			...(payload !== undefined ? { payload } : {}),
			evidence,
		});
	}

	return { events, skipped };
}

export type ResourceOperationConversion = {
	id: string;
	actor_id: string;
	resource_id: string;
	group_id?: string;
	kind: "read" | "write";
	version: number;
	based_on_version?: number;
	evidence: FieldEvidence[];
};

export type ResourceOperationConversionResult = {
	operations: ResourceOperationConversion[];
	skipped: SkippedRecord[];
};

/**
 * Convert raw records into item 53's `ResourceOperation[]` input shape.
 *
 * A record with no `resource_id`, no `kind` resolving to `read`/`write`,
 * no `version`, or no `actor_id` is named in `skipped` — version is the
 * one field `shared-state-race.ts` treats as the sole serialization
 * truth for a resource, so this module never defaults it to 0 or any
 * other placeholder that could masquerade as real evidence.
 */
export function convertToResourceOperations(
	records: RawEvidenceRecord[],
): ResourceOperationConversionResult {
	const operations: ResourceOperationConversion[] = [];
	const skipped: SkippedRecord[] = [];

	for (const record of records) {
		const attrs = record.attributes;
		const resourceId = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.resource_id);
		if (resourceId === undefined) {
			skipped.push({
				record_id: record.id,
				target: "resource_operation",
				reason: "no resource_id attribute present",
			});
			continue;
		}
		const rawKind = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.operation_kind);
		const kind = rawKind === "read" || rawKind === "write" ? rawKind : undefined;
		if (kind === undefined) {
			skipped.push({
				record_id: record.id,
				target: "resource_operation",
				reason: `operation_kind attribute is ${rawKind === undefined ? "absent" : `'${rawKind}', not 'read' or 'write'`}`,
			});
			continue;
		}
		const version = readNumber(attrs, MCP_RAW_ATTRIBUTE_KEYS.version);
		if (version === undefined) {
			skipped.push({
				record_id: record.id,
				target: "resource_operation",
				reason: "no version attribute present",
			});
			continue;
		}
		const actorId = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.actor_id);
		if (actorId === undefined) {
			skipped.push({
				record_id: record.id,
				target: "resource_operation",
				reason: "no actor_id attribute present",
			});
			continue;
		}

		const evidence: FieldEvidence[] = [
			{
				field: "resource_id",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.resource_id) as string,
				value: resourceId,
			},
			{
				field: "kind",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.operation_kind) as string,
				value: kind,
			},
			{
				field: "version",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.version) as string,
				value: version,
			},
			{
				field: "actor_id",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.actor_id) as string,
				value: actorId,
			},
		];

		const groupId = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.group_id);
		const basedOnVersion = readNumber(attrs, MCP_RAW_ATTRIBUTE_KEYS.based_on_version);

		operations.push({
			id: record.id,
			actor_id: actorId,
			resource_id: resourceId,
			...(groupId !== undefined ? { group_id: groupId } : {}),
			kind,
			version,
			...(basedOnVersion !== undefined ? { based_on_version: basedOnVersion } : {}),
			evidence,
		});
	}

	return { operations, skipped };
}

export type TaskLifecycleEventConversion = {
	task_id: string;
	sequence: number;
	kind: "task_created" | "status_notified" | "get_polled" | "cancel_requested" | "result_retrieved";
	status?: "working" | "input_required" | "completed" | "failed" | "cancelled";
	observed_at_ms?: number;
	ttl_ms?: number | null;
	evidence: FieldEvidence[];
};

export type TaskLifecycleConversionResult = {
	events: TaskLifecycleEventConversion[];
	skipped: SkippedRecord[];
};

const TASK_EVENT_KIND_SET = new Set([
	"task_created",
	"status_notified",
	"get_polled",
	"cancel_requested",
	"result_retrieved",
]);

const TASK_STATUS_SET = new Set(["working", "input_required", "completed", "failed", "cancelled"]);

/**
 * Convert raw records into item 62's `TaskLifecycleEvent[]` input shape
 * (`diagnosis/mcp-task-lifecycle.ts`). A record with no `task_id` or no
 * `task_event_kind` resolving to a recognized MCP Tasks event kind is
 * named in `skipped`. `status`/`observed_at_ms`/`ttl_ms` are read only
 * when present — their absence is never defaulted, since
 * `mcp-task-lifecycle.ts` treats a missing ttl/timestamp as an evidence
 * gap (`ttl_uncertain_tasks`), not a zero or an unlimited ttl assumed by
 * this layer.
 */
export function convertToTaskLifecycleEvents(
	records: RawEvidenceRecord[],
): TaskLifecycleConversionResult {
	const events: TaskLifecycleEventConversion[] = [];
	const skipped: SkippedRecord[] = [];

	for (const record of records) {
		const attrs = record.attributes;
		const taskId = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_id);
		if (taskId === undefined) {
			skipped.push({
				record_id: record.id,
				target: "task_lifecycle_event",
				reason: "no task_id attribute present",
			});
			continue;
		}
		const rawKind = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_event_kind);
		if (rawKind === undefined || !TASK_EVENT_KIND_SET.has(rawKind)) {
			skipped.push({
				record_id: record.id,
				target: "task_lifecycle_event",
				reason: `task_event_kind attribute is ${rawKind === undefined ? "absent" : `'${rawKind}', not a recognized MCP Tasks event kind`}`,
			});
			continue;
		}

		const evidence: FieldEvidence[] = [
			{
				field: "task_id",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_id) as string,
				value: taskId,
			},
			{
				field: "kind",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_event_kind) as string,
				value: rawKind,
			},
		];

		const rawStatus = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_status);
		const status =
			rawStatus !== undefined && TASK_STATUS_SET.has(rawStatus) ? rawStatus : undefined;
		if (status !== undefined) {
			evidence.push({
				field: "status",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_status) as string,
				value: status,
			});
		}
		const observedAtMs = readNumber(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_observed_at_ms);
		if (observedAtMs !== undefined) {
			evidence.push({
				field: "observed_at_ms",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_observed_at_ms) as string,
				value: observedAtMs,
			});
		}
		const rawTtl = readRaw(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_ttl_ms);
		const ttlMs = rawTtl === null ? null : readNumber(attrs, MCP_RAW_ATTRIBUTE_KEYS.task_ttl_ms);

		events.push({
			task_id: taskId,
			sequence: record.sequence,
			kind: rawKind as TaskLifecycleEventConversion["kind"],
			...(status !== undefined ? { status: status as TaskLifecycleEventConversion["status"] } : {}),
			...(observedAtMs !== undefined ? { observed_at_ms: observedAtMs } : {}),
			...(ttlMs !== undefined ? { ttl_ms: ttlMs } : {}),
			evidence,
		});
	}

	return { events, skipped };
}

export type BindingObservationConversion = {
	operation_id: string;
	binding: A2aBinding;
	dimension: BindingDriftDimension;
	observed_value: string;
	observed_error_code?: string;
	a2a_error_type?: string;
	observed_timestamp_ms?: number;
	sequence: number;
	evidence: FieldEvidence[];
};

export type BindingObservationConversionResult = {
	observations: BindingObservationConversion[];
	skipped: SkippedRecord[];
};

/**
 * Normalize an A2A `protocolBinding` as written by the A2A v1.0 spec's own
 * AgentCard (`JSONRPC`, `GRPC`, `HTTP+JSON`) -- or already in this
 * project's canonical hyphenated form -- into an `A2aBinding`. Anything
 * else (including a custom-binding URI per spec Section 5.8) returns
 * `undefined`; it is not one of the three standard bindings Section 5.3
 * maps, so it is skipped rather than force-fitted.
 */
function normalizeA2aBinding(raw: string): A2aBinding | undefined {
	const key = raw.trim().toLowerCase().replace(/[_\s]/g, "");
	if (key === "jsonrpc" || key === "json-rpc") return "json-rpc";
	if (key === "grpc") return "grpc";
	if (key === "http+json" || key === "http-json" || key === "httpjson" || key === "rest") {
		return "http-json";
	}
	return undefined;
}

const BINDING_SET: ReadonlySet<string> = new Set(A2A_BINDINGS);
const DIMENSION_SET: ReadonlySet<string> = new Set(BINDING_DRIFT_DIMENSIONS);

/**
 * Convert raw A2A span/event records into item 63's `BindingObservation[]`
 * (`diagnosis/a2a-binding-drift.ts`). The pairing key (`a2a.operation.id`),
 * the binding, and the dimension are all REQUIRED and never guessed -- a
 * record missing any of them cannot be paired with its counterpart on
 * another binding, so it is named in `skipped`. `observed_value` is also
 * required, except for `error_mapping` where the declared error type
 * itself is an acceptable value. Error code / error type / timestamp are
 * carried only when present.
 */
export function convertToBindingObservations(
	records: RawEvidenceRecord[],
): BindingObservationConversionResult {
	const observations: BindingObservationConversion[] = [];
	const skipped: SkippedRecord[] = [];

	for (const record of records) {
		const attrs = record.attributes;
		const skip = (reason: string) =>
			skipped.push({ record_id: record.id, target: "binding_observation", reason });

		const operationId = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_operation_id);
		if (operationId === undefined) {
			skip("no a2a.operation.id attribute present");
			continue;
		}
		const rawBinding = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_binding);
		if (rawBinding === undefined) {
			skip("no a2a.protocol_binding attribute present");
			continue;
		}
		const binding = normalizeA2aBinding(rawBinding);
		if (binding === undefined || !BINDING_SET.has(binding)) {
			skip(`a2a.protocol_binding '${rawBinding}' is not one of JSONRPC, GRPC, HTTP+JSON`);
			continue;
		}
		const rawDimension = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_dimension);
		if (rawDimension === undefined || !DIMENSION_SET.has(rawDimension)) {
			skip(
				`a2a.drift.dimension is ${rawDimension === undefined ? "absent" : `'${rawDimension}', not a recognized binding-drift dimension`}`,
			);
			continue;
		}
		const dimension = rawDimension as BindingDriftDimension;
		const errorType = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_error_type);
		const rawValue = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_observed_value);
		const observedValue = rawValue ?? (dimension === "error_mapping" ? errorType : undefined);
		if (observedValue === undefined) {
			skip("no a2a.observed_value attribute present");
			continue;
		}

		const evidence: FieldEvidence[] = [
			{
				field: "operation_id",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_operation_id) as string,
				value: operationId,
			},
			{
				field: "binding",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_binding) as string,
				value: rawBinding,
			},
			{
				field: "dimension",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_dimension) as string,
				value: dimension,
			},
			{
				field: "observed_value",
				source_record_id: record.id,
				source_key:
					sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_observed_value) ??
					(sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_error_type) as string),
				value: observedValue,
			},
		];
		const errorCode = readString(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_error_code);
		if (errorCode !== undefined) {
			evidence.push({
				field: "observed_error_code",
				source_record_id: record.id,
				source_key: sourceKeyUsed(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_error_code) as string,
				value: errorCode,
			});
		}
		const tsMs = readNumber(attrs, MCP_RAW_ATTRIBUTE_KEYS.a2a_observed_timestamp_ms);
		if (tsMs !== undefined) {
			evidence.push({
				field: "observed_timestamp_ms",
				source_record_id: record.id,
				source_key: sourceKeyUsed(
					attrs,
					MCP_RAW_ATTRIBUTE_KEYS.a2a_observed_timestamp_ms,
				) as string,
				value: tsMs,
			});
		}

		observations.push({
			operation_id: operationId,
			binding,
			dimension,
			observed_value: observedValue,
			...(errorCode !== undefined ? { observed_error_code: errorCode } : {}),
			...(errorType !== undefined ? { a2a_error_type: errorType } : {}),
			...(tsMs !== undefined ? { observed_timestamp_ms: tsMs } : {}),
			sequence: record.sequence,
			evidence,
		});
	}

	return { observations, skipped };
}

/**
 * Resolve the GenAI canonical fields (item 57's `resolveField`/
 * `ATTRIBUTE_ALIASES`, unmodified) for one raw record, returning the
 * SAME `FieldEvidence` shape the MRTR/subscription/resource converters
 * use — so a GenAI-sourced fact (e.g. `agent_name`, `tool_name`) carries
 * the identical source-record/source-key provenance as an MCP-sourced
 * one, rather than two incompatible evidence shapes for one diagnosis.
 */
export function resolveGenAiFieldEvidence(
	record: RawEvidenceRecord,
	field: CanonicalField,
): FieldEvidence | undefined {
	const resolved = resolveField(record.attributes, field);
	if (!resolved) return undefined;
	return {
		field,
		source_record_id: record.id,
		source_key: resolved.source_key,
		value: resolved.value,
	};
}

/** A record satisfying `GenAiSourceSpan`'s shape adapts directly into `RawEvidenceRecord`. */
export function fromGenAiSourceSpan(span: GenAiSourceSpan, sequence: number): RawEvidenceRecord {
	return { id: span.span_id, sequence, attributes: span.attributes };
}

export type RawEvidenceIngestReport = {
	total_records: number;
	mrtr_rounds_converted: number;
	subscription_events_converted: number;
	resource_operations_converted: number;
	task_lifecycle_events_converted: number;
	binding_observations_converted: number;
	skipped: SkippedRecord[];
};

/**
 * Run every converter over the same raw batch and report what each one
 * produced and skipped. A record is free to convert into more than one
 * target (e.g. a span could carry both MRTR and resource-operation
 * attributes) or into none at all — this function never forces a
 * record into exactly one target.
 */
export function ingestRawEvidence(records: RawEvidenceRecord[]): {
	mrtr: MrtrConversionResult;
	subscription: SubscriptionConversionResult;
	resource: ResourceOperationConversionResult;
	task: TaskLifecycleConversionResult;
	binding: BindingObservationConversionResult;
	report: RawEvidenceIngestReport;
} {
	const mrtr = convertToMrtrRounds(records);
	const subscription = convertToSubscriptionEvents(records);
	const resource = convertToResourceOperations(records);
	const task = convertToTaskLifecycleEvents(records);
	const binding = convertToBindingObservations(records);

	return {
		mrtr,
		subscription,
		resource,
		task,
		binding,
		report: {
			total_records: records.length,
			mrtr_rounds_converted: mrtr.rounds.length,
			subscription_events_converted: subscription.events.length,
			resource_operations_converted: resource.operations.length,
			task_lifecycle_events_converted: task.events.length,
			binding_observations_converted: binding.observations.length,
			skipped: [
				...mrtr.skipped,
				...subscription.skipped,
				...resource.skipped,
				...task.skipped,
				...binding.skipped,
			],
		},
	};
}

/** Render a human-readable ingestion report. */
export function renderRawEvidenceIngestReport(report: RawEvidenceIngestReport): string {
	const lines: string[] = ["# Raw Evidence Ingestion Report", ""];
	lines.push(`Total raw records: ${report.total_records}`);
	lines.push(`MRTR rounds converted: ${report.mrtr_rounds_converted}`);
	lines.push(`Subscription events converted: ${report.subscription_events_converted}`);
	lines.push(`Resource operations converted: ${report.resource_operations_converted}`);
	lines.push(`Task lifecycle events converted: ${report.task_lifecycle_events_converted}`);
	lines.push(`A2A binding observations converted: ${report.binding_observations_converted}`);
	lines.push("");
	if (report.skipped.length === 0) {
		lines.push("No records skipped.");
		return lines.join("\n");
	}
	lines.push("## Skipped records");
	for (const s of report.skipped) {
		lines.push(`- [${s.target}] record '${s.record_id}': ${s.reason}`);
	}
	return lines.join("\n");
}
