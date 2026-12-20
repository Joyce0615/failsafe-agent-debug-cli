/** Effect-fence breach diagnosis tests (item 77). */
import { describe, expect, test } from "bun:test";
import {
	type FencedCommit,
	type LeaseGrant,
	diagnoseFenceBreaches,
	diagnoseResourceFenceBreaches,
	renderFenceFinding,
} from "../../src/diagnosis/effect-fence-breach.js";

function grant(overrides: Partial<LeaseGrant> = {}): LeaseGrant {
	return {
		resource_id: "r1",
		holder_id: "holder-a",
		granted_epoch: 1,
		revoked_epoch: null,
		commit_seq: 0,
		...overrides,
	};
}
function commit(overrides: Partial<FencedCommit> = {}): FencedCommit {
	return {
		id: "c1",
		resource_id: "r1",
		actor_id: "holder-a",
		token_epoch: 1,
		commit_seq: 1,
		...overrides,
	};
}

describe("diagnoseResourceFenceBreaches", () => {
	test("a commit with a currently-granted epoch and no collisions produces no finding", () => {
		const findings = diagnoseResourceFenceBreaches("r1", [grant()], [commit()]);
		expect(findings).toHaveLength(0);
	});

	test("a commit presenting an epoch superseded by a later grant is stale_lease_epoch", () => {
		const grants = [
			grant({ granted_epoch: 1, commit_seq: 0 }),
			grant({ granted_epoch: 2, commit_seq: 1 }),
		];
		const commits = [commit({ token_epoch: 1, commit_seq: 2 })];
		const findings = diagnoseResourceFenceBreaches("r1", grants, commits);
		expect(findings.some((f) => f.kind === "stale_lease_epoch")).toBe(true);
	});

	test("a commit presenting an epoch never granted at all is invalid_fencing_token", () => {
		const findings = diagnoseResourceFenceBreaches(
			"r1",
			[grant({ granted_epoch: 1 })],
			[commit({ token_epoch: 99 })],
		);
		expect(findings).toHaveLength(1);
		expect(findings[0].kind).toBe("invalid_fencing_token");
	});

	test("two commits sharing the same token_epoch are both reported as double_commit", () => {
		const grants = [grant({ granted_epoch: 1 })];
		const commits = [
			commit({ id: "c1", token_epoch: 1, commit_seq: 1 }),
			commit({ id: "c2", token_epoch: 1, commit_seq: 2 }),
		];
		const findings = diagnoseResourceFenceBreaches("r1", grants, commits);
		const doubles = findings.filter((f) => f.kind === "double_commit");
		expect(doubles).toHaveLength(2);
		expect(doubles.map((f) => f.commit_id).sort()).toEqual(["c1", "c2"]);
	});
});

describe("diagnoseFenceBreaches", () => {
	test("groups across multiple resources automatically and renders a line", () => {
		const grants = [
			grant({ resource_id: "a", granted_epoch: 1 }),
			grant({ resource_id: "b", granted_epoch: 1 }),
		];
		const commits = [
			commit({ resource_id: "a", token_epoch: 1 }),
			commit({ resource_id: "b", token_epoch: 99, id: "c-bad" }),
		];
		const findings = diagnoseFenceBreaches(grants, commits);
		expect(findings).toHaveLength(1);
		expect(findings[0].resource_id).toBe("b");
		expect(renderFenceFinding(findings[0])).toContain("INVALID_FENCING_TOKEN");
	});
});
