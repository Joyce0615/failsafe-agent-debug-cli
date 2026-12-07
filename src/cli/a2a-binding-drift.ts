/**
 * `failsafe a2a-binding-drift diagnose` — A2A v1 binding semantic-drift
 * CLI entry point (item 63).
 *
 * Mirrors `migration-forensics.ts`'s (item 59) and `mcp-task-lifecycle.ts`'s
 * (item 62) read-only, local-JSON-file pattern. A caller supplies every
 * already-captured, already-paired `BindingObservation` (one per
 * operation_id, binding, and dimension); this command runs the same
 * `diagnoseBindingDrift` path a live multi-binding A2A capture pipeline
 * would call.
 */
import { readFileSync } from "node:fs";
import type { Command } from "commander";
import {
	type BindingObservation,
	diagnoseBindingDrift,
	renderBindingDriftReport,
} from "../diagnosis/a2a-binding-drift.js";
import { ExitCode } from "./exit-codes.js";
import { outputResult } from "./format.js";
import { initCommand } from "./shared.js";

function readJson(path: string): unknown {
	return JSON.parse(readFileSync(path, "utf-8"));
}

export function registerA2aBindingDriftCommand(program: Command): void {
	const binding = program
		.command("a2a-binding-drift")
		.description(
			"Diagnose semantic drift across paired A2A v1 JSON-RPC/gRPC/HTTP+JSON bindings without flagging specification-permitted differences",
		);

	binding
		.command("diagnose")
		.description("Classify each operation/dimension's binding divergence, if any")
		.requiredOption("--observations <path>", "Path to a JSON BindingObservation[] array")
		.option("--render", "Emit the human-readable Markdown rendering instead of JSON")
		.option("--format <format>", "Output format: json or text")
		.option("--quiet", "Emit minified single-line JSON")
		.action((opts) => {
			const { store, outOpts } = initCommand(opts);

			let observations: BindingObservation[];
			try {
				observations = readJson(opts.observations as string) as BindingObservation[];
			} catch (err) {
				outputResult(
					{ error: true, message: `Failed to read input: ${(err as Error).message}` },
					outOpts,
				);
				store.close();
				process.exit(ExitCode.NO_INPUT);
				return;
			}

			const reports = diagnoseBindingDrift(observations);

			if (opts.render) {
				process.stdout.write(renderBindingDriftReport(reports));
			} else {
				outputResult({ reports } as unknown as Record<string, unknown>, outOpts);
			}
			store.close();
		});
}
