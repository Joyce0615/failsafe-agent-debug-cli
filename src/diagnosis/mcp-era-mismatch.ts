/**
 * Explain MCP era mismatches (item 73, module-header numbering: item 136,
 * next-free after item 135 from item 72's `cancellation-orphan-zombie.ts`).
 *
 * `migration-forensics.ts` (item 59) already attributes a BEHAVIORAL
 * divergence on one of five named changelog dimensions (`mrtr`/
 * `result_type`/`stateless_metadata`/`subscription`/`sse_resume`) between a
 * legacy and current trace of the same operation. This item asks a
 * narrower, different question: not "did the behavior change correctly",
 * but "did a REQUEST get ROUTED to the wrong handler" because the client
 * and server each believed they were speaking a different protocol era
 * (e.g. a pre-2026-07-28 stdio server receiving a post-era request shape,
 * or vice versa) — a routing mismatch, not a behavioral one.
 * `grep -rln "era mismatch\|routing mismatch\|protocol era" src
 * --include="*.ts" -i` before this module returned nothing.
 *
 * `RoutingObservation` captures, per request, the era the CLIENT declared
 * it was sending (`client_declared_era`), the era the SERVER actually
 * handled the request as (`server_handled_era`), and whether an SDK
 * translation layer sat between them and rewrote the request
 * (`sdk_translated`). `classifyEraMismatch` attributes exactly like
 * `migration-forensics.ts`'s own three-way split, reusing its attribution
 * vocabulary's SHAPE (not its code, which is tied to the five changelog
 * dimensions) because the underlying reasoning is the same: when an SDK sat
 * in between and translated the request, blame routes to the SDK
 * regardless of what the two endpoints each declared, because neither
 * endpoint's own belief about the era is what the other endpoint actually
 * received.
 *
 * - declared era matches handled era → `null`, no mismatch to explain.
 * - declared != handled AND no SDK translation occurred → the mismatch is
 *   a direct disagreement between client and server; attributed to
 *   `client` when the server's handled era is the CURRENT (later) era and
 *   the client declared the legacy one (the server upgraded, the client
 *   did not), and to `server` in the symmetric case (the client declared
 *   current, the server still only handles legacy).
 * - declared != handled AND SDK translation occurred → `sdk_translation`:
 *   something in between rewrote the request into a different era than
 *   either endpoint intended, which is a defect in the translation layer
 *   itself, not in either endpoint's own era understanding.
 *
 * Pure: no fs/network/process. Caller supplies every
 * `RoutingObservation`; this module never inspects a raw request or infers
 * era from wire bytes.
 */

export const PROTOCOL_ERAS = ["legacy", "current"] as const;
export type ProtocolEra = (typeof PROTOCOL_ERAS)[number];

export type RoutingObservation = {
	request_id: string;
	client_declared_era: ProtocolEra;
	server_handled_era: ProtocolEra;
	sdk_translated: boolean;
};

export type EraMismatchAttribution = "client" | "server" | "sdk_translation";

export type EraMismatchFinding = {
	request_id: string;
	attribution: EraMismatchAttribution;
	client_declared_era: ProtocolEra;
	server_handled_era: ProtocolEra;
	detail: string;
};

/**
 * Classify one request's era mismatch (or lack thereof). Returns `null`
 * when the declared and handled eras already agree — nothing to explain.
 */
export function classifyEraMismatch(observation: RoutingObservation): EraMismatchFinding | null {
	const { request_id, client_declared_era, server_handled_era, sdk_translated } = observation;
	if (client_declared_era === server_handled_era) return null;

	if (sdk_translated) {
		return {
			request_id,
			attribution: "sdk_translation",
			client_declared_era,
			server_handled_era,
			detail: `request '${request_id}': client declared '${client_declared_era}' and server handled '${server_handled_era}', but an SDK translation layer rewrote the request in between -- neither endpoint's own era understanding explains the mismatch`,
		};
	}

	if (client_declared_era === "legacy" && server_handled_era === "current") {
		return {
			request_id,
			attribution: "client",
			client_declared_era,
			server_handled_era,
			detail: `request '${request_id}': the server handled this as a 'current'-era request, but the client declared 'legacy' -- the client has not adopted the current era`,
		};
	}

	// client_declared_era === "current" && server_handled_era === "legacy"
	return {
		request_id,
		attribution: "server",
		client_declared_era,
		server_handled_era,
		detail: `request '${request_id}': the client declared 'current' era, but the server only handled it as 'legacy' -- the server has not adopted the current era`,
	};
}

/** Classify every request in a batch, keeping only the actual mismatches. */
export function explainEraMismatches(observations: RoutingObservation[]): EraMismatchFinding[] {
	const findings: EraMismatchFinding[] = [];
	for (const observation of observations) {
		const finding = classifyEraMismatch(observation);
		if (finding) findings.push(finding);
	}
	return findings;
}

/** Render a finding as one line for a text report. */
export function renderEraMismatchFinding(finding: EraMismatchFinding): string {
	return `[${finding.attribution.toUpperCase()}] ${finding.detail}`;
}
