/**
 * Forensically reconstruct MCP Tasks lifecycles (item 62, module-header
 * numbering: item 127, confirmed next-free via `grep -rohE "item [0-9]+"
 * src --include="*.ts" | sort -t' ' -k2 -n -u | tail`, highest prior
 * being item 126 from item 61's `trace/raw-evidence-ingest.ts`).
 *
 * MCP's experimental Tasks feature
 * (`@modelcontextprotocol/sdk/experimental/tasks`, confirmed present in
 * `node_modules` — `tasks/get`, `tasks/cancel`, `tasks/list`,
 * `tasks/result`, `notifications/tasks/status`) gives a long-running
 * request its own pollable state object (`Task`: `taskId`, `status` ∈
 * `working | input_required | completed | failed | cancelled`, `ttl`,
 * `createdAt`/`lastUpdatedAt`, `pollInterval`), with ONE hard protocol
 * rule the SDK's own reference `InMemoryTaskStore` enforces at the
 * point of `updateTaskStatus`/`storeTaskResult`: "Terminal states
 * (completed, failed, cancelled) cannot transition to other states."
 * `grep -rln "TaskStore\|TaskStatus\|notifications/tasks/status\|
 * tasks/cancel" src --include="*.ts"` before this module matched
 * nothing project-specific — `async-lifecycle-race.ts` (item 47) models
 * a DIFFERENT, caller-invented lifecycle vocabulary
 * (`retry_fired`/`webhook_delivered`/...) for delivery races, not this
 * protocol's own request/notification surface or its terminal-state
 * contract; `mrtr.ts` (item 51) models a request's OWN internal
 * multi-round exchange, not an out-of-band pollable task handle. No
 * module answered "did this specific MCP Task handle behave per the
 * SDK's own Task state machine" before this one.
 *
 * Reconstructs one task's lifecycle purely from the request/notification
 * EVENTS a caller observed for it — never a live poll, never a
 * reconstructed clock — mirroring `mcp-subscription.ts`'s (item 52) own
 * "caller supplies the already-captured, already-sequenced events"
 * discipline for the sibling MCP Tasks surface. `isTerminalStatus` is a
 * deliberate, independent re-statement of the SDK's own
 * `experimental/tasks/interfaces.js` `isTerminal` (same three terminal
 * statuses, same meaning) rather than an import of that `@experimental`
 * path, because this module's correctness must not silently break if an
 * explicitly `@experimental`-labeled SDK internal changes shape; the
 * three-status set it checks is taken directly from `TaskSchema`'s own
 * `status` enum, not invented.
 *
 * Seven independently testable checks, one `task_id` at a time:
 *
 * 1. **Unsolicited handle.** Any event for a `task_id` that never has a
 *    `task_created` event anywhere in its own history — a caller acted
 *    on (polled, cancelled, or received a status notification for) a
 *    task handle it was never given, or whose creation was never
 *    captured.
 * 2. **Terminal transition violation.** Once a `task_id`'s most recently
 *    observed status is terminal (`completed`/`failed`/`cancelled`), ANY
 *    later event reporting a DIFFERENT status is a server-side violation
 *    of the SDK's own one hard rule — terminal states do not transition.
 * 3. **Cancellation not honored.** A `cancel_requested` event for a
 *    `task_id` with no LATER event (within the capture) ever reporting
 *    status `cancelled` — reported as an evidence-bounded fact ("not
 *    observed honored within this capture"), never as a certainty the
 *    cancellation was ignored forever.
 * 4. **SDK update loss.** A `get_polled` event reveals a status value
 *    that NO earlier `status_notified` event for the same `task_id` ever
 *    announced — the only way the caller learned of this transition was
 *    by asking, meaning the push notification for it either never fired
 *    or never arrived.
 * 5. **Stalled awaiting input.** A `task_id`'s LAST recorded event
 *    reports status `input_required` with nothing recorded afterward —
 *    the task-level analogue of `mrtr.ts`'s (item 51) own
 *    `missing_response`, one level up: the whole task, not one round
 *    inside it, is stalled on an unanswered input request.
 * 6. **Expired without cleanup.** When a `task_created` event supplies a
 *    non-null `ttl_ms` AND at least one later timestamped event for the
 *    same `task_id` is observed more than `ttl_ms` after creation, the
 *    task was still queryable past its own declared retention window —
 *    the SDK's own `TaskStore.createTask` doc is explicit that "cleanup
 *    SHOULD occur automatically after TTL expires, regardless of task
 *    status". A `task_id` with no timestamps, or a null (unlimited) ttl,
 *    is named in `ttl_uncertain_tasks` rather than silently skipped or
 *    guessed at — mirroring `mcp-subscription.ts`'s own
 *    `transport_uncertain_subscriptions` discipline.
 * 7. **Client abandonment.** A `task_id` whose last recorded status is
 *    non-terminal, with no `cancel_requested` ever recorded, where the
 *    OVERALL capture's highest event `sequence` (across every OTHER
 *    `task_id`) is strictly greater than this task's own last event
 *    `sequence` — proof the client was still active in the capture after
 *    it stopped touching this specific task, distinguishing abandonment
 *    (client walked away) from a capture that simply ended before the
 *    task's own story did (which produces no finding at all, since there
 *    is no evidence of the client being active afterward to have
 *    abandoned anything).
 *
 * Pure: no fs/network/process/clock. The caller supplies already-captured,
 * already-sequenced `TaskLifecycleEvent[]`; this module never re-derives
 * sequencing, polls a live server, or guesses a status/timestamp absent
 * from the record.
 */

export const TASK_STATUSES = [
	"working",
	"input_required",
	"completed",
	"failed",
	"cancelled",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Independent restatement of the SDK's own `experimental/tasks/interfaces.js` `isTerminal`: completed/failed/cancelled never transition further. */
export function isTerminalStatus(status: TaskStatus): boolean {
	return status === "completed" || status === "failed" || status === "cancelled";
}

export const TASK_EVENT_KINDS = [
	"task_created",
	"status_notified",
	"get_polled",
	"cancel_requested",
	"result_retrieved",
] as const;
export type TaskEventKind = (typeof TASK_EVENT_KINDS)[number];

export type TaskLifecycleEvent = {
	/** Monotonic position across this entire capture (not just this task); the sole ordering truth this module uses. */
	sequence: number;
	task_id: string;
	kind: TaskEventKind;
	/** Present on task_created/status_notified/get_polled, and optionally result_retrieved if the caller has it. */
	status?: TaskStatus;
	/** Milliseconds since epoch, when the caller's capture recorded one. Absence is an evidence gap, not a zero. */
	observed_at_ms?: number;
	/** Present on task_created only: the ACTUAL ttl the server returned (may differ from what was requested); null means unlimited lifetime. */
	ttl_ms?: number | null;
};

export const TASK_FINDING_KINDS = [
	"unsolicited_handle",
	"terminal_transition_violation",
	"cancellation_not_honored",
	"sdk_update_loss",
	"stalled_awaiting_input",
	"expired_without_cleanup",
	"client_abandonment",
] as const;
export type TaskFindingKind = (typeof TASK_FINDING_KINDS)[number];

export type TaskFinding = {
	kind: TaskFindingKind;
	task_id: string;
	/** The earliest `sequence` among the events this finding is evidenced by. */
	sequence: number;
	evidence_sequences: number[];
	detail: string;
};

function byTask(events: TaskLifecycleEvent[]): Map<string, TaskLifecycleEvent[]> {
	const groups = new Map<string, TaskLifecycleEvent[]>();
	for (const e of events) {
		const group = groups.get(e.task_id);
		if (group) group.push(e);
		else groups.set(e.task_id, [e]);
	}
	for (const group of groups.values()) group.sort((a, b) => a.sequence - b.sequence);
	return groups;
}

export type TaskLifecycleDiagnosis = {
	findings: TaskFinding[];
	/** Task ids for which ttl-expiry could not be confirmed or ruled out, for lack of timestamp/ttl evidence. */
	ttl_uncertain_tasks: string[];
};

/** Diagnose every finding kind, and separately name every task whose ttl-expiry cannot be confirmed either way, across all `task_id`s present in `events`. */
export function diagnoseTaskLifecycles(events: TaskLifecycleEvent[]): TaskLifecycleDiagnosis {
	const findings: TaskFinding[] = [];
	const ttlUncertain: string[] = [];
	const groups = byTask(events);

	const globalMaxSequenceByTask = new Map<string, number>();
	for (const [taskId, group] of groups) {
		globalMaxSequenceByTask.set(taskId, group[group.length - 1].sequence);
	}
	const overallMaxSequence = Math.max(...events.map((e) => e.sequence));

	for (const [taskId, group] of groups) {
		// 1. Unsolicited handle.
		const created = group.find((e) => e.kind === "task_created");
		if (!created) {
			findings.push({
				kind: "unsolicited_handle",
				task_id: taskId,
				sequence: group[0].sequence,
				evidence_sequences: group.map((e) => e.sequence),
				detail: `task '${taskId}' has ${group.length} recorded event(s) but no 'task_created' event anywhere in its history`,
			});
		}

		// 2. Terminal transition violation + track last known status/sequence.
		let lastStatus: TaskStatus | undefined;
		let lastStatusSequence: number | undefined;
		const notifiedStatuses = new Set<TaskStatus>();
		let cancelRequested: TaskLifecycleEvent | undefined;
		let lastEvent = group[0];

		for (const event of group) {
			lastEvent = event;
			if (event.kind === "cancel_requested" && !cancelRequested) cancelRequested = event;

			if (event.status === undefined) continue;

			if (
				lastStatus !== undefined &&
				isTerminalStatus(lastStatus) &&
				event.status !== lastStatus &&
				lastStatusSequence !== undefined
			) {
				findings.push({
					kind: "terminal_transition_violation",
					task_id: taskId,
					sequence: lastStatusSequence,
					evidence_sequences: [lastStatusSequence, event.sequence],
					detail: `task '${taskId}' reached terminal status '${lastStatus}' at sequence ${lastStatusSequence}, then reported '${event.status}' at sequence ${event.sequence} — terminal states do not transition`,
				});
			}

			// 4. SDK update loss: a poll reveals a status no earlier notification ever announced.
			if (
				event.kind === "get_polled" &&
				event.status !== lastStatus &&
				!notifiedStatuses.has(event.status)
			) {
				findings.push({
					kind: "sdk_update_loss",
					task_id: taskId,
					sequence: event.sequence,
					evidence_sequences:
						lastStatusSequence !== undefined
							? [lastStatusSequence, event.sequence]
							: [event.sequence],
					detail: `task '${taskId}' polled status '${event.status}' at sequence ${event.sequence}, but no earlier 'status_notified' event ever announced '${event.status}' for this task — the push notification for this transition was lost`,
				});
			}

			if (event.kind === "status_notified") notifiedStatuses.add(event.status);

			lastStatus = event.status;
			lastStatusSequence = event.sequence;
		}

		// 3. Cancellation not honored.
		if (cancelRequested) {
			const honoredAfter = group.some(
				(e) =>
					e.sequence > (cancelRequested as TaskLifecycleEvent).sequence && e.status === "cancelled",
			);
			if (!honoredAfter) {
				findings.push({
					kind: "cancellation_not_honored",
					task_id: taskId,
					sequence: cancelRequested.sequence,
					evidence_sequences: [cancelRequested.sequence],
					detail: `task '${taskId}' requested cancellation at sequence ${cancelRequested.sequence}, with no 'cancelled' status observed afterward within this capture`,
				});
			}
		}

		// 5. Stalled awaiting input: the LAST recorded event is input_required.
		if (lastEvent.status === "input_required") {
			findings.push({
				kind: "stalled_awaiting_input",
				task_id: taskId,
				sequence: lastEvent.sequence,
				evidence_sequences: [lastEvent.sequence],
				detail: `task '${taskId}'s last recorded event at sequence ${lastEvent.sequence} reports 'input_required' with nothing recorded afterward`,
			});
		}

		// 6. Expired without cleanup.
		const ttlMs = created?.ttl_ms;
		const createdAtMs = created?.observed_at_ms;
		const createdEvent = created;
		if (
			ttlMs === undefined ||
			ttlMs === null ||
			createdAtMs === undefined ||
			createdEvent === undefined
		) {
			ttlUncertain.push(taskId);
		} else {
			const laterTimestamped = group.find(
				(e) =>
					e !== createdEvent &&
					e.observed_at_ms !== undefined &&
					e.observed_at_ms - createdAtMs > ttlMs,
			);
			if (laterTimestamped) {
				findings.push({
					kind: "expired_without_cleanup",
					task_id: taskId,
					sequence: createdEvent.sequence,
					evidence_sequences: [createdEvent.sequence, laterTimestamped.sequence],
					detail: `task '${taskId}' declared ttl_ms=${ttlMs} at creation (sequence ${createdEvent.sequence}), but was still observed at sequence ${laterTimestamped.sequence}, ${laterTimestamped.observed_at_ms !== undefined ? laterTimestamped.observed_at_ms - createdAtMs : "?"}ms later — past its own declared retention window`,
				});
			}
		}

		// 7. Client abandonment.
		if (
			lastStatus !== undefined &&
			!isTerminalStatus(lastStatus) &&
			!cancelRequested &&
			(globalMaxSequenceByTask.get(taskId) as number) < overallMaxSequence
		) {
			findings.push({
				kind: "client_abandonment",
				task_id: taskId,
				sequence: lastEvent.sequence,
				evidence_sequences: [lastEvent.sequence],
				detail: `task '${taskId}' last reported non-terminal status '${lastStatus}' at sequence ${lastEvent.sequence}, was never cancelled, and the client was observed active elsewhere in the capture afterward (up to sequence ${overallMaxSequence}) without ever returning to this task`,
			});
		}
	}

	return { findings, ttl_uncertain_tasks: ttlUncertain.sort() };
}

export type TaskLifecycleReport = TaskLifecycleDiagnosis & {
	first_violation: TaskFinding | null;
};

/**
 * Diagnose every finding, then name the single earliest-`sequence`
 * violation (ties broken by `task_id`, deterministic) — mirrors
 * `mcp-subscription.ts`'s (item 52) `first_violation` and `mrtr.ts`'s
 * (item 51) `first_violated_round` "name where things FIRST broke, not
 * every downstream symptom" discipline.
 */
export function diagnoseTaskLifecycleExchange(events: TaskLifecycleEvent[]): TaskLifecycleReport {
	const diagnosis = diagnoseTaskLifecycles(events);
	const sorted = [...diagnosis.findings].sort((a, b) =>
		a.sequence !== b.sequence ? a.sequence - b.sequence : a.task_id < b.task_id ? -1 : 1,
	);
	return { ...diagnosis, first_violation: sorted[0] ?? null };
}

/** Render a human-readable MCP Task lifecycle diagnosis report. */
export function renderTaskLifecycleReport(report: TaskLifecycleReport): string {
	const lines: string[] = ["# MCP Task Lifecycle Forensics Report", ""];
	if (report.findings.length === 0 && report.ttl_uncertain_tasks.length === 0) {
		lines.push("No task lifecycle violations found, and no ttl uncertainty.");
		return lines.join("\n");
	}
	lines.push(
		report.first_violation
			? `First violation: [${report.first_violation.kind}] task '${report.first_violation.task_id}' at sequence ${report.first_violation.sequence}`
			: "First violation: none",
	);
	lines.push("");
	lines.push("## Findings");
	if (report.findings.length === 0) lines.push("None.");
	for (const f of report.findings) {
		lines.push(`- [${f.kind}] task '${f.task_id}' (sequence ${f.sequence}): ${f.detail}`);
	}
	lines.push("");
	lines.push("## TTL-uncertain tasks (expiry cannot be confirmed or ruled out)");
	if (report.ttl_uncertain_tasks.length === 0) lines.push("None.");
	for (const id of report.ttl_uncertain_tasks) lines.push(`- ${id}`);
	return lines.join("\n");
}
