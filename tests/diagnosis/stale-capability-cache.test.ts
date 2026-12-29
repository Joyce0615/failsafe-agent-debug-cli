import { expect, test } from "bun:test";
import { explainStaleCapabilityCache } from "../../src/diagnosis/stale-capability-cache.js";

const entry = { scope: "tenant", principal: "actor", etag: "old", expiresAtMs: 100 };
test("reports all evidenced cache reuse mismatches", () => {
	expect(
		explainStaleCapabilityCache({
			reused: true,
			entry,
			request: { scope: "other", principal: "peer", etag: "new", timestampMs: 100 },
			invalidated: true,
		}),
	).toEqual(["ttl", "etag", "cache_scope", "principal", "invalidation"]);
});

test("preserves valid reuse and does not infer mismatches from missing evidence", () => {
	expect(
		explainStaleCapabilityCache({
			reused: true,
			entry,
			request: { scope: "tenant", principal: "actor", timestampMs: 99 },
		}),
	).toEqual([]);
	expect(
		explainStaleCapabilityCache({
			reused: false,
			entry,
			request: { timestampMs: 200 },
			invalidated: true,
		}),
	).toEqual([]);
});
