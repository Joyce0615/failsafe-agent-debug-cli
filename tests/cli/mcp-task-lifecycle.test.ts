/**
 * `failsafe mcp-task-lifecycle diagnose` CLI tests (item 62 — forensically
 * reconstruct MCP Tasks lifecycles).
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
	workDir = mkdtempSync(join(tmpdir(), "failsafe-mcp-task-lifecycle-"));
	await run(["init"]);
});

afterAll(() => {
	rmSync(workDir, { recursive: true, force: true });
});

describe("mcp-task-lifecycle diagnose", () => {
	test("diagnoses an SDK update loss and names it as the first violation", async () => {
		const eventsFile = join(workDir, "events-update-loss.json");
		writeFileSync(
			eventsFile,
			JSON.stringify([
				{ sequence: 1, task_id: "t1", kind: "task_created", status: "working" },
				{ sequence: 2, task_id: "t1", kind: "get_polled", status: "completed" },
			]),
		);
		const { exitCode, stdout } = await run([
			"mcp-task-lifecycle",
			"diagnose",
			"--events",
			eventsFile,
		]);
		expect(exitCode).toBe(0);
		const json = JSON.parse(stdout);
		expect(json.first_violation.kind).toBe("sdk_update_loss");
	});

	test("reports a clean diagnosis with no findings and no ttl uncertainty", async () => {
		const eventsFile = join(workDir, "events-clean.json");
		writeFileSync(
			eventsFile,
			JSON.stringify([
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
			]),
		);
		const { exitCode, stdout } = await run([
			"mcp-task-lifecycle",
			"diagnose",
			"--events",
			eventsFile,
		]);
		expect(exitCode).toBe(0);
		const json = JSON.parse(stdout);
		expect(json.findings).toHaveLength(0);
		expect(json.ttl_uncertain_tasks).toHaveLength(0);
	});

	test("--render emits the Markdown rendering instead of JSON", async () => {
		const eventsFile = join(workDir, "events-render.json");
		writeFileSync(
			eventsFile,
			JSON.stringify([{ sequence: 1, task_id: "t1", kind: "get_polled", status: "working" }]),
		);
		const { exitCode, stdout } = await run([
			"mcp-task-lifecycle",
			"diagnose",
			"--events",
			eventsFile,
			"--render",
		]);
		expect(exitCode).toBe(0);
		expect(stdout).toContain("MCP Task Lifecycle Forensics Report");
		expect(stdout).toContain("unsolicited_handle");
	});

	test("errors with a non-zero exit code when the events file is missing", async () => {
		const { exitCode, stdout } = await run([
			"mcp-task-lifecycle",
			"diagnose",
			"--events",
			join(workDir, "does-not-exist.json"),
		]);
		expect(exitCode).not.toBe(0);
		expect(JSON.parse(stdout).error).toBe(true);
	});
});
