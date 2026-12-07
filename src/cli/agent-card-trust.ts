/**
 * `failsafe agent-card-trust trace` — Agent Card trust-chain CLI (item 64).
 * Read-only, local-JSON-file pattern shared with the other diagnosis CLIs.
 */
import { readFileSync } from "node:fs";
import type { Command } from "commander";
import {
	type AgentCardTrustInput,
	renderAgentCardTrustReport,
	traceAgentCardTrust,
} from "../diagnosis/agent-card-trust.js";
import { ExitCode } from "./exit-codes.js";
import { outputResult } from "./format.js";
import { initCommand } from "./shared.js";

export function registerAgentCardTrustCommand(program: Command): void {
	const group = program
		.command("agent-card-trust")
		.description("Trace Agent Card JWS/JCS signature and discovery trust chains");

	group
		.command("trace")
		.description("Report the first trust-breaking field of an Agent Card")
		.requiredOption("--card <path>", "Path to the Agent Card JSON")
		.option("--jwk <path>", "Path to a PUBLIC JWK used to verify signatures[0]")
		.option("--request-tenant <tenant>", "Tenant the client placed on its request")
		.option("--interface-index <n>", "Selected supportedInterfaces index", "0")
		.option("--render", "Emit Markdown instead of JSON")
		.option("--format <format>", "Output format: json or text")
		.option("--quiet", "Emit minified single-line JSON")
		.action((opts) => {
			const { store, outOpts } = initCommand(opts);
			let input: AgentCardTrustInput;
			try {
				input = {
					card: JSON.parse(readFileSync(opts.card as string, "utf-8")),
					...(opts.jwk
						? { public_jwk: JSON.parse(readFileSync(opts.jwk as string, "utf-8")) }
						: {}),
					...(opts.requestTenant !== undefined
						? { request_tenant: opts.requestTenant as string }
						: {}),
					selected_interface_index: Number(opts.interfaceIndex),
				};
			} catch (err) {
				outputResult(
					{ error: true, message: `Failed to read input: ${(err as Error).message}` },
					outOpts,
				);
				store.close();
				process.exit(ExitCode.NO_INPUT);
				return;
			}
			const report = traceAgentCardTrust(input);
			if (opts.render) process.stdout.write(renderAgentCardTrustReport(report));
			else outputResult(report as unknown as Record<string, unknown>, outOpts);
			store.close();
		});
}
