/**
 * Diagnose effect-fence breaches (item 77, module-header numbering: item
 * 140, next-free after item 139 from item 76's `webhook-delivery.ts`).
 *
 * A fencing-token pattern (a monotonically increasing `lease_epoch`
 * attached to every state-changing commit while a lease is held) is the
 * standard defense against a stale leaseholder committing after it has
 * lost the lease — `shared-state-race.ts` (item 53) already reconstructs
 * read/write races from VERSIONED operations but has no notion of a
 * LEASE EPOCH at all, and nothing in the repo checks whether a commit's own
 * fencing token was actually valid for the lease epoch active at commit
 * time. `grep -rln "fenc\|lease.*epoch\|double.commit" src
 * --include="*.ts" -i` before this module returned nothing project-specific.
 *
 * `LeaseGrant` records one holder's lease over a resource for an epoch
 * range `[granted_epoch, revoked_epoch)` (an open `revoked_epoch` of
 * `null` means the lease was never observed to be revoked within this
 * capture). `FencedCommit` records one commit's own `token_epoch` — the
 * fencing token the committing actor PRESENTED — against the
 * `resource_id` it committed to and a `commit_seq` ordering commits on
 * that resource.
 *
 * Three independently-reportable finding kinds:
 *
 * - `stale_lease_epoch`: a commit's `token_epoch` is STRICTLY LESS than
 *   the highest `granted_epoch` any lease grant for the same resource
 *   reached by the time of this commit (`commit_seq` at or after the
 *   later grant's own `commit_seq`) — a holder committed under an epoch
 *   that had already been superseded by a newer lease grant.
 * - `invalid_fencing_token`: a commit's `token_epoch` does not match ANY
 *   `granted_epoch` ever recorded for the resource at all — the token
 *   does not correspond to a lease this module has evidence was ever
 *   actually granted, as opposed to merely being a lower (but real,
 *   superseded) epoch.
 * - `double_commit`: two or more commits for the SAME resource share the
 *   identical `token_epoch` — more than one commit claims authority from
 *   one epoch, which a correctly fenced system should make impossible
 *   (each epoch should authorize at most one commit from its holder).
 *
 * A commit whose token matches the CURRENT (highest, not-yet-superseded)
 * granted epoch for its resource, with no duplicate epoch collision, is
 * never a finding — the fence held.
 *
 * Pure: no fs/network/process/clock. Every lease grant and commit is
 * caller-supplied, already-captured evidence; this module never issues or
 * verifies a live lease itself.
 */

export type LeaseGrant = {
	resource_id: string;
	holder_id: string;
	granted_epoch: number;
	/** `null` means never observed revoked within this capture. */
	revoked_epoch: number | null;
	/** Ordering position at which this grant became active. */
	commit_seq: number;
};

export type FencedCommit = {
	id: string;
	resource_id: string;
	actor_id: string;
	token_epoch: number;
	commit_seq: number;
};

export const FENCE_FINDING_KINDS = [
	"stale_lease_epoch",
	"invalid_fencing_token",
	"double_commit",
] as const;
export type FenceFindingKind = (typeof FENCE_FINDING_KINDS)[number];

export type FenceFinding = {
	resource_id: string;
	commit_id: string;
	kind: FenceFindingKind;
	detail: string;
};

/**
 * Diagnose fence breaches across one resource's lease grants and commits.
 * Grants and commits for other resources are ignored by this function —
 * callers with mixed resources should use `diagnoseFenceBreaches`.
 */
export function diagnoseResourceFenceBreaches(
	resourceId: string,
	grants: LeaseGrant[],
	commits: FencedCommit[],
): FenceFinding[] {
	const resourceGrants = grants
		.filter((g) => g.resource_id === resourceId)
		.sort((a, b) => a.commit_seq - b.commit_seq);
	const resourceCommits = commits
		.filter((c) => c.resource_id === resourceId)
		.sort((a, b) => a.commit_seq - b.commit_seq);
	const findings: FenceFinding[] = [];

	const grantedEpochs = new Set(resourceGrants.map((g) => g.granted_epoch));

	for (const commit of resourceCommits) {
		// Highest granted_epoch whose own commit_seq is at or before this commit's.
		let highestEpochSoFar: number | null = null;
		for (const grant of resourceGrants) {
			if (grant.commit_seq <= commit.commit_seq) {
				highestEpochSoFar =
					highestEpochSoFar === null
						? grant.granted_epoch
						: Math.max(highestEpochSoFar, grant.granted_epoch);
			}
		}

		if (!grantedEpochs.has(commit.token_epoch)) {
			findings.push({
				resource_id: resourceId,
				commit_id: commit.id,
				kind: "invalid_fencing_token",
				detail: `commit '${commit.id}' presents token_epoch ${commit.token_epoch}, which was never granted for resource '${resourceId}'`,
			});
			continue;
		}

		if (highestEpochSoFar !== null && commit.token_epoch < highestEpochSoFar) {
			findings.push({
				resource_id: resourceId,
				commit_id: commit.id,
				kind: "stale_lease_epoch",
				detail: `commit '${commit.id}' presents token_epoch ${commit.token_epoch}, but epoch ${highestEpochSoFar} had already been granted for resource '${resourceId}' by the time this commit landed`,
			});
		}
	}

	// Double commit: two or more commits sharing the identical token_epoch.
	const byEpoch = new Map<number, FencedCommit[]>();
	for (const commit of resourceCommits) {
		const group = byEpoch.get(commit.token_epoch);
		if (group) group.push(commit);
		else byEpoch.set(commit.token_epoch, [commit]);
	}
	for (const [epoch, group] of byEpoch) {
		if (group.length > 1) {
			for (const commit of group) {
				findings.push({
					resource_id: resourceId,
					commit_id: commit.id,
					kind: "double_commit",
					detail: `${group.length} commits (${group.map((c) => c.id).join(", ")}) share token_epoch ${epoch} for resource '${resourceId}'`,
				});
			}
		}
	}

	return findings;
}

/** Diagnose fence breaches across a batch spanning multiple resources, grouped automatically. */
export function diagnoseFenceBreaches(
	grants: LeaseGrant[],
	commits: FencedCommit[],
): FenceFinding[] {
	const resourceIds = [
		...new Set([...grants.map((g) => g.resource_id), ...commits.map((c) => c.resource_id)]),
	];
	return resourceIds.flatMap((id) => diagnoseResourceFenceBreaches(id, grants, commits));
}

/** Render a finding as one line for a text report. */
export function renderFenceFinding(finding: FenceFinding): string {
	return `[${finding.kind.toUpperCase()}] resource=${finding.resource_id} — ${finding.detail}`;
}
