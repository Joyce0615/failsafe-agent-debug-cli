/**
 * `failsafe a2a-binding-drift diagnose` CLI tests (item 63 — diagnose
 * semantic drift across A2A v1 bindings).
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
	workDir = mkdtempSync(join(tmpdir(), "failsafe-a2a-binding-drift-"));
	await run(["init"]);
});

afterAll(() => {
	rmSync(workDir, { recursive: true, force: true });
});

describe("a2a-binding-drift diagnose", () => {
	test("diagnoses a task_state mismatch between json-rpc and grpc", async () => {
		const file = join(workDir, "observations-mismatch.json");
		writeFileSync(
			file,
			JSON.stringify([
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
			]),
		);
		const { exitCode, stdout } = await run([
			"a2a-binding-drift",
			"diagnose",
			"--observations",
			file,
		]);
		expect(exitCode).toBe(0);
		const json = JSON.parse(stdout);
		expect(json.reports[0].findings[0].kind).toBe("task_state_mismatch");
	});

	test("a clean comparison across every dimension has no findings", async () => {
		const file = join(workDir, "observations-clean.json");
		writeFileSync(
			file,
			JSON.stringify([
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
			]),
		);
		const { exitCode, stdout } = await run([
			"a2a-binding-drift",
			"diagnose",
			"--observations",
			file,
		]);
		expect(exitCode).toBe(0);
		const json = JSON.parse(stdout);
		expect(json.reports[0].findings).toHaveLength(0);
		expect(json.reports[0].consistent_dimensions).toEqual(["tenant_behavior"]);
	});

	test("--render emits the Markdown rendering instead of JSON", async () => {
		const file = join(workDir, "observations-render.json");
		writeFileSync(
			file,
			JSON.stringify([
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
					observed_value: "denied",
				},
			]),
		);
		const { exitCode, stdout } = await run([
			"a2a-binding-drift",
			"diagnose",
			"--observations",
			file,
			"--render",
		]);
		expect(exitCode).toBe(0);
		expect(stdout).toContain("A2A v1 Binding Semantic Drift Report");
		expect(stdout).toContain("authorization_mismatch");
	});

	test("errors with a non-zero exit code when the observations file is missing", async () => {
		const { exitCode, stdout } = await run([
			"a2a-binding-drift",
			"diagnose",
			"--observations",
			join(workDir, "does-not-exist.json"),
		]);
		expect(exitCode).not.toBe(0);
		expect(JSON.parse(stdout).error).toBe(true);
	});
});
