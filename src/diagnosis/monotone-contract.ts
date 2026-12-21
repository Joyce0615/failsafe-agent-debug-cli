/**
 * Add monotone diagnostic contracts (item 78, module-header numbering:
 * item 141, next-free after item 140 from item 77's
 * `effect-fence-breach.ts`).
 *
 * `evidence-sufficiency.ts` (item 60) already checks that progressively
 * deleting evidence makes a diagnoser's CONFIDENCE (`abstained` <
 * `reduced` < `full`) go down, never up — but confidence is an amount,
 * not a CLAIM. This item asks about a different, stricter axis: the
 * CONCLUSION a diagnoser reaches about one specific question (is this
 * cause responsible: yes, no, or cannot tell) must only ever move TOWARD
 * "unknown" as evidence shrinks, never AWAY from it, and never flip
 * directly from one definite claim to its opposite without passing
 * through "unknown" first. A diagnoser that says "ruled out" on full
 * evidence and "supported" on a strict subset of that evidence has not
 * merely lost confidence — it has reversed its own claim on LESS
 * information, which is a correctness bug `evidence-sufficiency.ts`'s
 * confidence-rank check cannot see (both verdicts could legitimately be
 * reported at the SAME confidence rank). `grep -rln "monotone.*contract\|
 * verdict.*lattice\|degrade.*toward.*unknown" src --include="*.ts" -i`
 * before this module returned nothing.
 *
 * `Verdict` is the three-value lattice the item names: `supported`,
 * `ruled_out`, `unknown`. `checkMonotoneTransition` is the single rule
 * for one PAIR of verdicts ordered by decreasing evidence (`before` has
 * more evidence than `after`):
 *
 * - identical verdicts: always fine, nothing changed.
 * - `after` is `unknown`: always fine regardless of `before` — this is
 *   exactly the permitted "degrade toward unknown" direction, including
 *   from `unknown` to `unknown` itself.
 * - `before` is `unknown` and `after` is NOT: a violation —
 *   `regained_certainty`. Evidence only shrank; a diagnoser cannot
 *   become MORE certain than it already admitted it could not be.
 * - `before` and `after` are both definite (`supported`/`ruled_out`) and
 *   DIFFERENT: a violation — `direct_flip`. The claim reversed without
 *   ever admitting uncertainty in between, which evidence shrinkage
 *   alone cannot justify.
 *
 * `checkMonotoneSequence` runs this rule over every CONSECUTIVE pair in
 * a verdict sequence already ordered from most to least evidence (the
 * caller's own responsibility to order correctly — this module does not
 * infer an evidence ordering, mirroring `retry-amplification.ts`'s
 * (item 58) own "consecutive attempt pairs only" discipline for a
 * different kind of ordered sequence).
 *
 * Pure: no fs/network/process/clock. Every verdict is caller-supplied,
 * already-produced by whatever diagnoser is under test.
 */

export const VERDICTS = ["supported", "ruled_out", "unknown"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const MONOTONE_VIOLATION_KINDS = ["regained_certainty", "direct_flip"] as const;
export type MonotoneViolationKind = (typeof MONOTONE_VIOLATION_KINDS)[number];

export type MonotoneViolation = {
	index: number;
	kind: MonotoneViolationKind;
	before: Verdict;
	after: Verdict;
	detail: string;
};

/**
 * Check one transition from `before` (more evidence) to `after` (less
 * evidence). Returns `null` when the transition is a permitted one.
 */
export function checkMonotoneTransition(
	before: Verdict,
	after: Verdict,
): MonotoneViolationKind | null {
	if (before === after) return null;
	if (after === "unknown") return null;
	if (before === "unknown") return "regained_certainty";
	return "direct_flip";
}

/**
 * Check every consecutive pair in a verdict sequence ordered from most
 * to least evidence. Returns one violation per offending consecutive
 * pair, indexed by the position of `before` in the input array.
 */
export function checkMonotoneSequence(verdicts: Verdict[]): MonotoneViolation[] {
	const violations: MonotoneViolation[] = [];
	for (let i = 0; i + 1 < verdicts.length; i++) {
		const before = verdicts[i];
		const after = verdicts[i + 1];
		const kind = checkMonotoneTransition(before, after);
		if (kind) {
			const detail =
				kind === "regained_certainty"
					? `step ${i} was 'unknown' but step ${i + 1} (strictly less evidence) reports '${after}' -- a diagnoser cannot become more certain with less evidence`
					: `step ${i} reports '${before}' and step ${i + 1} (strictly less evidence) reports '${after}' -- the claim reversed without ever passing through 'unknown'`;
			violations.push({ index: i, kind, before, after, detail });
		}
	}
	return violations;
}

/** `true` iff a verdict sequence has zero monotonicity violations. */
export function isMonotoneSequence(verdicts: Verdict[]): boolean {
	return checkMonotoneSequence(verdicts).length === 0;
}

/** Render a violation as one line for a text report. */
export function renderMonotoneViolation(violation: MonotoneViolation): string {
	return `[${violation.kind.toUpperCase()}] ${violation.detail}`;
}
