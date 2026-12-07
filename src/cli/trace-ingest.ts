/**
 * `failsafe trace ingest` — raw OTel GenAI/MCP evidence ingestion CLI
 * entry point (item 61).
 *
 * Mirrors `trace.ts`'s (item 21) and `mrtr.ts`'s (item 51) read-only,
 * local-JSON-file pattern. A caller supplies a batch of raw span/event
 * records (already fetched from a live collector or backend export);
 * this command runs the SAME `ingestRawEvidence` conversion path that
 * feeds items 51/52/53's own diagnosers, and reports exactly what
 * converted into what and what was skipped for lack of evidence.
 * Extended by item 62 (task lifecycle events) and item 63 (A2A binding
 * observations, feeding `a2a-binding-drift diagnose`).
 */
import { readFileSync } from "node:fs";
import type { Command } from "commander";
import {
	type RawEvidenceRecord,
	ingestRawEvidence,
	renderRawEvidenceIngestReport,
} from "../trace/raw-evidence-ingest.js";
import { ExitCode } from "./exit-codes.js";
import { outputResult } from "./format.js";
import { initCommand } from "./shared.js";

function readJson(path: string): unknown {
	return JSON.parse(readFileSync(path, "utf-8"));
}

export function registerTraceIngestCommand(program: Command): void {
	const trace = program.commands.find((c) => c.name() === "trace");
	const target =
		trace ?? program.command("trace").description("OpenTelemetry trace ingestion and diagnosis");

	target
		.command("ingest")
		.description(
			"Convert raw OTel GenAI/MCP span/event records into MRTR rounds, subscription events, and resource operations, preserving original ids and field-level evidence",
		)
		.requiredOption("--records <path>", "Path to a JSON RawEvidenceRecord[] array")
		.option("--render", "Emit the human-readable Markdown rendering instead of JSON")
		.option("--format <format>", "Output format: json or text")
		.option("--quiet", "Emit minified single-line JSON")
		.action((opts) => {
			const { store, outOpts } = initCommand(opts);

			let records: RawEvidenceRecord[];
			try {
				records = readJson(opts.records as string) as RawEvidenceRecord[];
			} catch (err) {
				outputResult(
					{ error: true, message: `Failed to read input: ${(err as Error).message}` },
					outOpts,
				);
				store.close();
				process.exit(ExitCode.NO_INPUT);
				return;
			}

			const { mrtr, subscription, resource, task, binding, report } = ingestRawEvidence(records);

			if (opts.render) {
				process.stdout.write(renderRawEvidenceIngestReport(report));
			} else {
				outputResult(
					{
						mrtr_rounds: mrtr.rounds,
						subscription_events: subscription.events,
						resource_operations: resource.operations,
						task_lifecycle_events: task.events,
						binding_observations: binding.observations,
						report,
					},
					outOpts,
				);
			}
			store.close();
		});
}
