interface CacheIdentity {
	scope?: string;
	principal?: string;
	etag?: string;
}
interface CacheReuseEvidence {
	reused: boolean;
	entry: CacheIdentity & { expiresAtMs?: number };
	request: CacheIdentity & { timestampMs: number };
	invalidated?: boolean;
}

type CacheCause = "ttl" | "etag" | "cache_scope" | "principal" | "invalidation";

const diverges = (a?: string, b?: string) => a !== undefined && b !== undefined && a !== b;

export function explainStaleCapabilityCache({
	reused,
	entry,
	request,
	invalidated,
}: CacheReuseEvidence): CacheCause[] {
	if (!reused) return [];
	const reasons: CacheCause[] = [];
	if (entry.expiresAtMs !== undefined && request.timestampMs >= entry.expiresAtMs)
		reasons.push("ttl");
	if (diverges(entry.etag, request.etag)) reasons.push("etag");
	if (diverges(entry.scope, request.scope)) reasons.push("cache_scope");
	if (diverges(entry.principal, request.principal)) reasons.push("principal");
	if (invalidated === true) reasons.push("invalidation");
	return reasons;
}
