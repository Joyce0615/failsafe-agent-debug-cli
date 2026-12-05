/**
 * `failsafe mcp-task-lifecycle diagnose` — MCP Tasks forensic lifecycle
 * reconstruction CLI entry point (item 62).
 *
 * Mirrors `mcp-subscription.ts`'s (item 52) and `mrtr.ts`'s (item 51)
 * read-only, local-JSON-file pattern. A caller supplies the
 * already-captured, already-sequenced `TaskLifecycleEvent[]` for one or
 * more MCP Task handles; this command runs the SAME
 * `diagnoseTaskLifecycleExchange` path a live MCP client/server
 * integration would call.
 */
import { readFileSync } from "node:fs";
import type { Command } from "commander";
import {
	type TaskLifecycleEvent,
	diagnoseTaskLifecycleExchange,
	renderTaskLifecycleReport,
} from "../diagnosis/mcp-task-lifecycle.js";
import { ExitCode } from "./exit-codes.js";
import { outputResult } from "./format.js";
import { initCommand } from "./shared.js";

function readJson(path: string): unknown {
	return JSON.parse(readFileSync(path, "utf-8"));
}

export function registerMcpTaskLifecycleCommand(program: Command): void {
	const task = program
		.command("mcp-task-lifecycle")
		.description(
			"Forensically reconstruct MCP Tasks lifecycles: unsolicited handles, terminal-transition violations, unhonored cancellation, SDK update loss, stalled input, TTL-expiry-without-cleanup, and client abandonment",
		);

	task
		.command("diagnose")
		.description(
			"Diagnose every task lifecycle finding across one capture's events and name the first violation",
		)
		.requiredOption(
			"--events <path>",
			"Path to a JSON TaskLifecycleEvent[] array across one or more MCP Task handles",
		)
		.option("--render", "Emit the human-readable Markdown rendering instead of JSON")
		.option("--format <format>", "Output format: json or text")
		.option("--quiet", "Emit minified single-line JSON")
		.action((opts) => {
			const { store, outOpts } = initCommand(opts);

			let events: TaskLifecycleEvent[];
			try {
				events = readJson(opts.events as string) as TaskLifecycleEvent[];
			} catch (err) {
				outputResult(
					{ error: true, message: `Failed to read input: ${(err as Error).message}` },
					outOpts,
				);
				store.close();
				process.exit(ExitCode.NO_INPUT);
				return;
			}

			const report = diagnoseTaskLifecycleExchange(events);

			if (opts.render) {
				process.stdout.write(renderTaskLifecycleReport(report));
			} else {
				outputResult(report as unknown as Record<string, unknown>, outOpts);
			}
			store.close();
		});
}
