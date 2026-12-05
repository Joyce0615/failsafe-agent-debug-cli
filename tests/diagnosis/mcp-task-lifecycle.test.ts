/**
 * MCP Task lifecycle forensic reconstruction tests (item 62 — unsolicited
 * handles, terminal-transition violations, unhonored cancellation, SDK
 * update loss, stalled input, TTL-expiry-without-cleanup, and client
 * abandonment).
 */
import { describe, expect, test } from "bun:test";
import {
	type TaskLifecycleEvent,
	diagnoseTaskLifecycleExchange,
	diagnoseTaskLifecycles,
	isTerminalStatus,
	renderTaskLifecycleReport,
} from "../../src/diagnosis/mcp-task-lifecycle.js";

describe("isTerminalStatus", () => {
	test("completed/failed/cancelled are terminal", () => {
		expect(isTerminalStatus("completed")).toBe(true);
		expect(isTerminalStatus("failed")).toBe(true);
		expect(isTerminalStatus("cancelled")).toBe(true);
	});
	test("working/input_required are not terminal", () => {
		expect(isTerminalStatus("working")).toBe(false);
		expect(isTerminalStatus("input_required")).toBe(false);
	});
});

describe("diagnoseTaskLifecycles > unsolicited_handle", () => {
	test("a task with events but no task_created is unsolicited", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "get_polled", status: "working" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "unsolicited_handle" && f.task_id === "t1")).toBe(true);
	});

	test("a task with a task_created event is not unsolicited", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "unsolicited_handle")).toBe(false);
	});
});

describe("diagnoseTaskLifecycles > terminal_transition_violation", () => {
	test("a status change after a terminal status is a violation", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "status_notified", status: "completed" },
			{ sequence: 3, task_id: "t1", kind: "status_notified", status: "failed" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		const f = findings.find((x) => x.kind === "terminal_transition_violation");
		expect(f).toBeDefined();
		expect(f?.evidence_sequences).toEqual([2, 3]);
	});

	test("repeating the SAME terminal status again is not a violation", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "status_notified", status: "completed" },
			{ sequence: 3, task_id: "t1", kind: "get_polled", status: "completed" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "terminal_transition_violation")).toBe(false);
	});

	test("ordinary non-terminal progression is not a violation", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "status_notified", status: "input_required" },
			{ sequence: 3, task_id: "t1", kind: "status_notified", status: "working" },
			{ sequence: 4, task_id: "t1", kind: "status_notified", status: "completed" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "terminal_transition_violation")).toBe(false);
	});
});

describe("diagnoseTaskLifecycles > cancellation_not_honored", () => {
	test("a cancel_requested with no later cancelled status is not honored", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "cancel_requested" },
			{ sequence: 3, task_id: "t1", kind: "get_polled", status: "working" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "cancellation_not_honored")).toBe(true);
	});

	test("a cancel_requested followed by a cancelled status is honored, not a finding", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "cancel_requested" },
			{ sequence: 3, task_id: "t1", kind: "status_notified", status: "cancelled" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "cancellation_not_honored")).toBe(false);
	});
});

describe("diagnoseTaskLifecycles > sdk_update_loss", () => {
	test("a poll revealing a status no earlier notification announced is an update loss", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "get_polled", status: "completed" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "sdk_update_loss")).toBe(true);
	});

	test("a poll confirming a previously notified status is not an update loss", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "status_notified", status: "completed" },
			{ sequence: 3, task_id: "t1", kind: "get_polled", status: "completed" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "sdk_update_loss")).toBe(false);
	});
});

describe("diagnoseTaskLifecycles > stalled_awaiting_input", () => {
	test("the last event reporting input_required with nothing after is stalled", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "status_notified", status: "input_required" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "stalled_awaiting_input")).toBe(true);
	});

	test("input_required followed by a later event is not stalled", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "status_notified", status: "input_required" },
			{ sequence: 3, task_id: "t1", kind: "status_notified", status: "working" },
			{ sequence: 4, task_id: "t1", kind: "status_notified", status: "completed" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "stalled_awaiting_input")).toBe(false);
	});
});

describe("diagnoseTaskLifecycles > expired_without_cleanup", () => {
	test("an event observed past the declared ttl is expired without cleanup", () => {
		const events: TaskLifecycleEvent[] = [
			{
				sequence: 1,
				task_id: "t1",
				kind: "task_created",
				status: "working",
				ttl_ms: 1000,
				observed_at_ms: 0,
			},
			{ sequence: 2, task_id: "t1", kind: "get_polled", status: "working", observed_at_ms: 2000 },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		const f = findings.find((x) => x.kind === "expired_without_cleanup");
		expect(f).toBeDefined();
	});

	test("an event observed within the ttl window is not expired", () => {
		const events: TaskLifecycleEvent[] = [
			{
				sequence: 1,
				task_id: "t1",
				kind: "task_created",
				status: "working",
				ttl_ms: 1000,
				observed_at_ms: 0,
			},
			{ sequence: 2, task_id: "t1", kind: "get_polled", status: "working", observed_at_ms: 500 },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "expired_without_cleanup")).toBe(false);
	});

	test("a task with no ttl or no timestamp evidence is ttl_uncertain, not a finding", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "get_polled", status: "working" },
		];
		const { findings, ttl_uncertain_tasks } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "expired_without_cleanup")).toBe(false);
		expect(ttl_uncertain_tasks).toContain("t1");
	});

	test("a null ttl (unlimited lifetime) is also ttl_uncertain, never treated as instantly expired", () => {
		const events: TaskLifecycleEvent[] = [
			{
				sequence: 1,
				task_id: "t1",
				kind: "task_created",
				status: "working",
				ttl_ms: null,
				observed_at_ms: 0,
			},
			{ sequence: 2, task_id: "t1", kind: "get_polled", status: "working", observed_at_ms: 999999 },
		];
		const { findings, ttl_uncertain_tasks } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "expired_without_cleanup")).toBe(false);
		expect(ttl_uncertain_tasks).toContain("t1");
	});
});

describe("diagnoseTaskLifecycles > client_abandonment", () => {
	test("a non-terminal, non-cancelled task left behind while the client is active elsewhere is abandoned", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "get_polled", status: "working" },
			{ sequence: 3, task_id: "t2", kind: "task_created", status: "working" },
			{ sequence: 4, task_id: "t2", kind: "status_notified", status: "completed" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "client_abandonment" && f.task_id === "t1")).toBe(true);
		expect(findings.some((f) => f.kind === "client_abandonment" && f.task_id === "t2")).toBe(false);
	});

	test("a task whose own story is simply the last thing in the capture is not abandoned", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "get_polled", status: "working" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "client_abandonment")).toBe(false);
	});

	test("a cancelled task is never reported as abandoned even if the client moved on", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "cancel_requested" },
			{ sequence: 3, task_id: "t2", kind: "task_created", status: "working" },
			{ sequence: 4, task_id: "t2", kind: "status_notified", status: "completed" },
		];
		const { findings } = diagnoseTaskLifecycles(events);
		expect(findings.some((f) => f.kind === "client_abandonment" && f.task_id === "t1")).toBe(false);
	});
});

describe("diagnoseTaskLifecycleExchange", () => {
	test("names the single earliest-sequence violation as the first violation", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "get_polled", status: "completed" },
			{ sequence: 3, task_id: "t1", kind: "status_notified", status: "failed" },
		];
		const report = diagnoseTaskLifecycleExchange(events);
		expect(report.first_violation?.kind).toBe("sdk_update_loss");
	});

	test("returns null first_violation when there are no findings", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "status_notified", status: "completed" },
		];
		const report = diagnoseTaskLifecycleExchange(events);
		expect(report.first_violation).toBeNull();
	});
});

describe("renderTaskLifecycleReport", () => {
	test("renders the first violation, findings, and ttl-uncertain tasks", () => {
		const events: TaskLifecycleEvent[] = [
			{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
			{ sequence: 2, task_id: "t1", kind: "get_polled", status: "completed" },
		];
		const rendered = renderTaskLifecycleReport(diagnoseTaskLifecycleExchange(events));
		expect(rendered).toContain("MCP Task Lifecycle Forensics Report");
		expect(rendered).toContain("sdk_update_loss");
		expect(rendered).toContain("t1");
	});

	test("renders a clean report when nothing is wrong and nothing is uncertain", () => {
		const events: TaskLifecycleEvent[] = [
			{
				sequence: 1,
				task_id: "t1",
				kind: "task_created",
				status: "working",
				ttl_ms: 1000,
				observed_at_ms: 0,
			},
			{
				sequence: 2,
				task_id: "t1",
				kind: "status_notified",
				status: "completed",
				observed_at_ms: 10,
			},
		];
		const rendered = renderTaskLifecycleReport(diagnoseTaskLifecycleExchange(events));
		expect(rendered).toContain("No task lifecycle violations found, and no ttl uncertainty.");
	});
});
