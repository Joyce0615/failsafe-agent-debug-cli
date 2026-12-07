/** Agent Card trust-chain tests (item 64). */
import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import {
	agentCardSigningPayload,
	canonicalizeJcs,
	renderAgentCardTrustReport,
	traceAgentCardTrust,
} from "../../src/diagnosis/agent-card-trust.js";

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = publicKey.export({ format: "jwk" }) as Record<string, unknown>;

function baseCard(): Record<string, unknown> {
	return {
		name: "A",
		description: "d",
		version: "1.0.0",
		supportedInterfaces: [
			{ url: "https://x/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0", tenant: "t1" },
		],
		capabilities: { streaming: false },
		defaultInputModes: ["text/plain"],
		defaultOutputModes: ["text/plain"],
		skills: [{ id: "s", name: "s", description: "d", tags: ["x"] }],
	};
}

function signed(card: Record<string, unknown>): Record<string, unknown> {
	const protectedHdr = Buffer.from(JSON.stringify({ alg: "ES256", typ: "JOSE" })).toString(
		"base64url",
	);
	const input = `${protectedHdr}.${Buffer.from(agentCardSigningPayload(card)).toString("base64url")}`;
	const signature = sign("sha256", Buffer.from(input), {
		key: privateKey,
		dsaEncoding: "ieee-p1363",
	}).toString("base64url");
	return { ...card, signatures: [{ protected: protectedHdr, signature }] };
}

describe("canonicalizeJcs", () => {
	test("sorts keys recursively and strips whitespace", () => {
		expect(canonicalizeJcs({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: "x" } })).toBe(
			'{"a":{"c":"x","d":[2,{"y":2,"z":1}]},"b":1}',
		);
	});
	test("signing payload excludes signatures", () => {
		expect(agentCardSigningPayload({ a: 1, signatures: [{}] })).toBe('{"a":1}');
	});
});

describe("traceAgentCardTrust", () => {
	test("a correctly signed, canonical card with matching tenant is trusted", () => {
		const r = traceAgentCardTrust({
			card: signed(baseCard()),
			public_jwk: jwk,
			request_tenant: "t1",
		});
		expect(r.trusted).toBe(true);
		expect(r.first_trust_break).toBeNull();
	});

	test("tampering any field after signing breaks at the signature", () => {
		const card = signed(baseCard());
		card.name = "Evil";
		const r = traceAgentCardTrust({ card, public_jwk: jwk, request_tenant: "t1" });
		expect(r.first_trust_break?.kind).toBe("signature_invalid");
		expect(r.first_trust_break?.field_path).toBe("signatures[0].signature");
	});

	test("an explicit empty default is reported before signature verification", () => {
		const card = baseCard();
		(card.capabilities as Record<string, unknown>).extensions = [];
		const r = traceAgentCardTrust({ card: signed(card), public_jwk: jwk, request_tenant: "t1" });
		expect(r.first_trust_break?.kind).toBe("default_not_omitted");
		expect(r.first_trust_break?.field_path).toBe("capabilities.extensions");
	});

	test("unsigned card and missing key are distinct, never trusted", () => {
		expect(
			traceAgentCardTrust({ card: baseCard(), public_jwk: jwk, request_tenant: "t1" })
				.first_trust_break?.kind,
		).toBe("unsigned_card");
		expect(
			traceAgentCardTrust({ card: signed(baseCard()), request_tenant: "t1" }).first_trust_break
				?.kind,
		).toBe("missing_verification_key");
	});

	test("tenant must equal the selected interface's tenant, and omitted when unset", () => {
		const r = traceAgentCardTrust({
			card: signed(baseCard()),
			public_jwk: jwk,
			request_tenant: "other",
		});
		expect(r.first_trust_break?.kind).toBe("tenant_mismatch");
		expect(r.first_trust_break?.field_path).toBe("supportedInterfaces[0].tenant");
		const card = baseCard();
		(card.supportedInterfaces as Record<string, unknown>[])[0].tenant = undefined;
		expect(traceAgentCardTrust({ card: signed(card), public_jwk: jwk }).trusted).toBe(true);
	});

	test("output never contains signature bytes or key material", () => {
		const card = signed(baseCard());
		card.name = "Evil";
		const sig = (card.signatures as Record<string, string>[])[0].signature;
		const out =
			JSON.stringify(traceAgentCardTrust({ card, public_jwk: jwk, request_tenant: "t1" })) +
			renderAgentCardTrustReport(traceAgentCardTrust({ card, public_jwk: jwk }));
		expect(out).not.toContain(sig);
		expect(out).not.toContain(String(jwk.x));
	});
});
