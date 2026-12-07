/**
 * Trace Agent Card signature and discovery trust chains (item 64,
 * module-header numbering: item 129, next-free after item 128).
 *
 * A2A v1.0 spec Section 8.4: an Agent Card MAY be signed with JWS (RFC 7515)
 * over its JCS-canonicalized (RFC 8785) form with `signatures` excluded;
 * default values MUST be omitted unless the field is REQUIRED/optional-set
 * (8.4.1); clients set `tenant` to exactly the selected AgentInterface's value
 * (8.3.2).
 *
 * `traceAgentCardTrust` checks, in a FIXED order, and reports the FIRST
 * trust-breaking field path: (1) structure (supportedInterfaces present),
 * (2) explicit defaults that should have been omitted, (3) JWS verification
 * over the canonical payload, (4) tenant propagation. It reports only field
 * paths and reasons -- never signature bytes, key material, or card values.
 *
 * Pure apart from node:crypto verification; no fs/network. Slice scope:
 * ES256 and EdDSA with a caller-supplied public JWK.
 */
import { createPublicKey, verify } from "node:crypto";

export type JsonWebKey = Record<string, unknown>;

export type AgentCardTrustInput = {
	card: Record<string, unknown>;
	/** Caller-supplied public JWK (never a private key). */
	public_jwk?: JsonWebKey;
	/** Tenant the client actually put on its request; undefined = omitted. */
	request_tenant?: string;
	/** Index into supportedInterfaces the client selected (default 0 = preferred). */
	selected_interface_index?: number;
};

export type TrustFindingKind =
	| "missing_supported_interfaces"
	| "default_not_omitted"
	| "unsigned_card"
	| "unsupported_algorithm"
	| "malformed_signature"
	| "missing_verification_key"
	| "signature_invalid"
	| "tenant_mismatch";

export type TrustFinding = { kind: TrustFindingKind; field_path: string; detail: string };

export type AgentCardTrustReport = {
	trusted: boolean;
	first_trust_break: TrustFinding | null;
	findings: TrustFinding[];
	/** SHA-free: only the length of the canonical payload is reported. */
	canonical_payload_bytes: number;
};

const REQUIRED_TOP_LEVEL = new Set([
	"name",
	"description",
	"supportedInterfaces",
	"version",
	"capabilities",
	"defaultInputModes",
	"defaultOutputModes",
	"skills",
]);

/** RFC 8785 JCS for JSON values this protocol uses (sorted keys, no whitespace). */
export function canonicalizeJcs(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonicalizeJcs).join(",")}]`;
	const obj = value as Record<string, unknown>;
	const keys = Object.keys(obj)
		.filter((k) => obj[k] !== undefined)
		.sort();
	return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJcs(obj[k])}`).join(",")}}`;
}

function b64url(input: string | Buffer): string {
	return Buffer.from(input).toString("base64url");
}

/** The exact payload a signer must have signed: JCS(card without `signatures`). */
export function agentCardSigningPayload(card: Record<string, unknown>): string {
	const { signatures: _omit, ...rest } = card;
	return canonicalizeJcs(rest);
}

function isEmptyDefault(v: unknown): boolean {
	return (Array.isArray(v) && v.length === 0) || v === "";
}

function findDefaults(card: Record<string, unknown>): TrustFinding[] {
	const out: TrustFinding[] = [];
	for (const [k, v] of Object.entries(card)) {
		if (k === "signatures" || REQUIRED_TOP_LEVEL.has(k)) continue;
		if (isEmptyDefault(v)) {
			out.push({
				kind: "default_not_omitted",
				field_path: k,
				detail:
					"non-required field carries an empty default; spec 8.4.1 requires it be omitted before canonicalization",
			});
		}
	}
	const caps = card.capabilities;
	if (caps && typeof caps === "object" && !Array.isArray(caps)) {
		for (const [k, v] of Object.entries(caps as Record<string, unknown>)) {
			if (isEmptyDefault(v)) {
				out.push({
					kind: "default_not_omitted",
					field_path: `capabilities.${k}`,
					detail: "empty repeated field must be omitted per spec 8.4.1",
				});
			}
		}
	}
	return out;
}

function verifySignature(
	card: Record<string, unknown>,
	jwk: JsonWebKey | undefined,
): TrustFinding | null {
	const sigs = card.signatures;
	if (!Array.isArray(sigs) || sigs.length === 0) {
		return { kind: "unsigned_card", field_path: "signatures", detail: "no signatures present" };
	}
	const sig = sigs[0] as Record<string, unknown>;
	if (typeof sig.protected !== "string" || typeof sig.signature !== "string") {
		return {
			kind: "malformed_signature",
			field_path: "signatures[0]",
			detail: "protected/signature must be base64url strings",
		};
	}
	let alg: unknown;
	try {
		alg = JSON.parse(Buffer.from(sig.protected, "base64url").toString("utf8")).alg;
	} catch {
		return {
			kind: "malformed_signature",
			field_path: "signatures[0].protected",
			detail: "protected header is not valid base64url JSON",
		};
	}
	if (alg !== "ES256" && alg !== "EdDSA") {
		return {
			kind: "unsupported_algorithm",
			field_path: "signatures[0].protected.alg",
			detail: "only ES256 and EdDSA are verified in this slice",
		};
	}
	if (!jwk) {
		return {
			kind: "missing_verification_key",
			field_path: "signatures[0]",
			detail: "no public key supplied; trust cannot be established",
		};
	}
	const signingInput = `${sig.protected}.${b64url(agentCardSigningPayload(card))}`;
	let ok = false;
	try {
		const key = createPublicKey({ key: jwk as never, format: "jwk" });
		ok =
			alg === "ES256"
				? verify(
						"sha256",
						Buffer.from(signingInput),
						{ key, dsaEncoding: "ieee-p1363" },
						Buffer.from(sig.signature, "base64url"),
					)
				: verify(null, Buffer.from(signingInput), key, Buffer.from(sig.signature, "base64url"));
	} catch {
		ok = false;
	}
	return ok
		? null
		: {
				kind: "signature_invalid",
				field_path: "signatures[0].signature",
				detail:
					"signature does not verify over the JCS canonical payload (card altered, wrong key, or non-canonical signing)",
			};
}

export function traceAgentCardTrust(input: AgentCardTrustInput): AgentCardTrustReport {
	const { card } = input;
	const findings: TrustFinding[] = [];
	const ifaces = card.supportedInterfaces;
	if (!Array.isArray(ifaces) || ifaces.length === 0) {
		findings.push({
			kind: "missing_supported_interfaces",
			field_path: "supportedInterfaces",
			detail: "required field absent or empty",
		});
	}
	findings.push(...findDefaults(card));
	const sigFinding = verifySignature(card, input.public_jwk);
	if (sigFinding) findings.push(sigFinding);

	if (Array.isArray(ifaces) && ifaces.length > 0) {
		const idx = input.selected_interface_index ?? 0;
		const iface = ifaces[idx] as Record<string, unknown> | undefined;
		if (iface) {
			const declared = typeof iface.tenant === "string" ? iface.tenant : undefined;
			if (declared !== input.request_tenant) {
				findings.push({
					kind: "tenant_mismatch",
					field_path: `supportedInterfaces[${idx}].tenant`,
					detail:
						"request tenant must equal the selected interface's declared tenant (omitted if unset), spec 8.3.2",
				});
			}
		}
	}
	return {
		trusted: findings.length === 0,
		first_trust_break: findings[0] ?? null,
		findings,
		canonical_payload_bytes: Buffer.byteLength(agentCardSigningPayload(card)),
	};
}

export function renderAgentCardTrustReport(r: AgentCardTrustReport): string {
	const lines = ["# Agent Card Trust Chain Report", ""];
	lines.push(
		r.trusted
			? "Trusted: no trust-breaking field found."
			: `First trust break: ${r.first_trust_break?.field_path} (${r.first_trust_break?.kind})`,
	);
	for (const f of r.findings) lines.push(`- [${f.kind}] ${f.field_path}: ${f.detail}`);
	return lines.join("\n");
}
