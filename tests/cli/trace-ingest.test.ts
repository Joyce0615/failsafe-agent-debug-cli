/**
 * `failsafe trace ingest` CLI tests (item 61 — build verifiable evidence
 * from raw OTel GenAI/MCP telemetry).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "../../src/cli/index.ts");
let workDir: string;

async function run(args: string[]): Promise<{ exitCode: number; stdout: string }> {
	const proc = Bun.spawn(["bun", CLI, ...args], {
		cwd: workDir,
		stdout: "pipe",
		stderr: "pipe",
	});
	const stdout = await new Response(proc.stdout).text();
	const exitCode = await proc.exited;
	return { exitCode, stdout };
}

beforeAll(async () => {
	workDir = mkdtempSync(join(tmpdir(), "failsafe-trace-ingest-"));
	await run(["init"]);
});

afterAll(() => {
	rmSync(workDir, { recursive: true, force: true });
});

describe("trace ingest", () => {
	test("converts a raw MRTR span record and reports it in mrtr_rounds", async () => {
		const recordsFile = join(workDir, "records-mrtr.json");
		writeFileSync(
			recordsFile,
			JSON.stringify([
				{
					id: "span-1",
					sequence: 1,
					attributes: {
						"mcp.mrtr.round_id": "r1",
						"mcp.mrtr.round_kind": "input_required",
						"mcp.mrtr.request_state": "s1",
					},
				},
			]),
		);
		const { exitCode, stdout } = await run(["trace", "ingest", "--records", recordsFile]);
		expect(exitCode).toBe(0);
		const json = JSON.parse(stdout);
		expect(json.mrtr_rounds).toHaveLength(1);
		expect(json.mrtr_rounds[0].round_id).toBe("r1");
		expect(json.report.mrtr_rounds_converted).toBe(1);
	});

	test("reports skipped records with a named reason", async () => {
		const recordsFile = join(workDir, "records-empty.json");
		writeFileSync(recordsFile, JSON.stringify([{ id: "span-empty", sequence: 1, attributes: {} }]));
		const { exitCode, stdout } = await run(["trace", "ingest", "--records", recordsFile]);
		expect(exitCode).toBe(0);
		const json = JSON.parse(stdout);
		expect(json.report.skipped.length).toBeGreaterThan(0);
		expect(json.report.skipped[0].record_id).toBe("span-empty");
	});

	test("--render emits the Markdown rendering instead of JSON", async () => {
		const recordsFile = join(workDir, "records-render.json");
		writeFileSync(recordsFile, JSON.stringify([{ id: "span-empty", sequence: 1, attributes: {} }]));
		const { exitCode, stdout } = await run([
			"trace",
			"ingest",
			"--records",
			recordsFile,
			"--render",
		]);
		expect(exitCode).toBe(0);
		expect(stdout).toContain("Raw Evidence Ingestion Report");
	});

	test("errors with a non-zero exit code when the records file is missing", async () => {
		const { exitCode, stdout } = await run([
			"trace",
			"ingest",
			"--records",
			join(workDir, "does-not-exist.json"),
		]);
		expect(exitCode).not.toBe(0);
		expect(JSON.parse(stdout).error).toBe(true);
	});

	test("original span id is preserved verbatim through the CLI round trip", async () => {
		const recordsFile = join(workDir, "records-id.json");
		writeFileSync(
			recordsFile,
			JSON.stringify([
				{
					id: "a-very-specific-raw-id",
					sequence: 1,
					attributes: {
						"failsafe.resource.id": "res1",
						"failsafe.resource.operation_kind": "read",
						"failsafe.resource.actor_id": "a",
						"failsafe.resource.version": 1,
					},
				},
			]),
		);
		const { exitCode, stdout } = await run(["trace", "ingest", "--records", recordsFile]);
		expect(exitCode).toBe(0);
		const json = JSON.parse(stdout);
		expect(json.resource_operations[0].id).toBe("a-very-specific-raw-id");
	});

	test("converts a raw MCP Task span record and reports it in task_lifecycle_events", async () => {
		const recordsFile = join(workDir, "records-task.json");
		writeFileSync(
			recordsFile,
			JSON.stringify([
				{
					id: "span-task",
					sequence: 1,
					attributes: {
						"mcp.task.id": "task-1",
						"mcp.task.event_kind": "task_created",
						"mcp.task.status": "working",
					},
				},
			]),
		);
		const { exitCode, stdout } = await run(["trace", "ingest", "--records", recordsFile]);
		expect(exitCode).toBe(0);
		const json = JSON.parse(stdout);
		expect(json.task_lifecycle_events).toHaveLength(1);
		expect(json.task_lifecycle_events[0].task_id).toBe("task-1");
		expect(json.report.task_lifecycle_events_converted).toBe(1);
	});
	test("converts raw A2A binding spans and reports them in binding_observations", async () => {
		const recordsFile = join(workDir, "records-a2a.json");
		writeFileSync(
			recordsFile,
			JSON.stringify([
				{
					id: "span-a2a",
					sequence: 1,
					attributes: {
						"a2a.operation.id": "op-1",
						"a2a.protocol_binding": "HTTP+JSON",
						"a2a.drift.dimension": "authorization",
						"a2a.observed_value": "allowed",
					},
				},
			]),
		);
		const { exitCode, stdout } = await run(["trace", "ingest", "--records", recordsFile]);
		expect(exitCode).toBe(0);
		const json = JSON.parse(stdout);
		expect(json.binding_observations).toHaveLength(1);
		expect(json.binding_observations[0].binding).toBe("http-json");
		expect(json.report.binding_observations_converted).toBe(1);
	});
});
