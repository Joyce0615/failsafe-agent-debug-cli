/**
 * Verify closed-loop recovery causally (item 69, module-header numbering:
 * item 134, next-free after item 133).
 *
 * "The error stopped" is not "the fault was fixed": a fix can SUPPRESS a
 * symptom (swallow the exception, raise a timeout, skip the failing branch)
 * while the faulty mechanism keeps running. `verifyRecovery` compares a
 * pre-fix and a post-fix observation and only returns `confirmed` when BOTH:
 *   1. SYMPTOM REMOVED: the symptom signature occurs in 0 post-fix runs
 *      (with enough post-fix runs to say so), and
 *   2. MECHANISM CHANGED: the mechanism fingerprint (causal path / failing
 *      component chain, caller-derived) differs from pre-fix, and the
 *      pre-fix faulty mechanism no longer appears post-fix,
 * and neither affected scope nor side effects got worse. Otherwise:
 *   - `not_recovered`: symptom still present post-fix.
 *   - `suppressed`: symptom gone but the faulty mechanism fingerprint is still present.
 *   - `regressed`: scope widened or new side effects appeared.
 *   - `inconclusive`: missing mechanism evidence, too few post-fix runs, or unknown side effects.
 * Precedence: regressed > not_recovered > suppressed > inconclusive > confirmed.
 *
 * Pure: no fs/network/clock; caller supplies observations.
 */

export type RecoveryObservation = {
	/** Symptom signature ids seen, with a per-run count of how many runs showed each. */
	runs: number;
	symptom_runs: Record<string, number>;
	/** Mechanism fingerprints observed (e.g. hash of the failing causal path). `undefined` = not captured. */
	mechanisms?: string[];
	/** Entities/components touched by the failure (blast radius). `undefined` = not captured. */
	affected_scope?: string[];
	/** Externally visible effects (writes, notifications, spend). `undefined` = not captured. */
	side_effects?: string[];
};

export type RecoveryVerdict =
	| "confirmed"
	| "not_recovered"
	| "suppressed"
	| "regressed"
	| "inconclusive";

export type RecoveryReport = {
	verdict: RecoveryVerdict;
	symptom: string;
	symptom_removed: boolean | null;
	mechanism_changed: boolean | null;
	scope_added: string[];
	new_side_effects: string[];
	reasons: string[];
};

export const MIN_POST_FIX_RUNS = 3;

export function verifyRecovery(
	symptom: string,
	pre: RecoveryObservation,
	post: RecoveryObservation,
	minPostRuns: number = MIN_POST_FIX_RUNS,
): RecoveryReport {
	const reasons: string[] = [];
	const preCount = pre.symptom_runs[symptom] ?? 0;
	const postCount = post.symptom_runs[symptom] ?? 0;
	if (preCount === 0)
		reasons.push(`symptom '${symptom}' was never observed pre-fix; nothing to verify`);

	const enoughRuns = post.runs >= minPostRuns;
	if (!enoughRuns)
		reasons.push(`only ${post.runs} post-fix run(s); need ${minPostRuns} to claim removal`);
	const symptomPresent = postCount > 0;
	const symptomRemoved: boolean | null = symptomPresent ? false : enoughRuns ? true : null;

	let mechanismChanged: boolean | null = null;
	let mechanismPersists = false;
	if (pre.mechanisms === undefined || post.mechanisms === undefined) {
		reasons.push(
			"mechanism fingerprints not captured on both sides; cannot separate fix from suppression",
		);
	} else {
		const postSet = new Set(post.mechanisms);
		mechanismPersists = pre.mechanisms.some((m) => postSet.has(m));
		mechanismChanged = !mechanismPersists;
		if (pre.mechanisms.length === 0) {
			mechanismChanged = null;
			reasons.push("pre-fix mechanism list is empty; no faulty mechanism to compare against");
		}
	}

	const scopeAdded =
		post.affected_scope && pre.affected_scope
			? post.affected_scope.filter((s) => !pre.affected_scope?.includes(s)).sort()
			: [];
	const newEffects =
		post.side_effects && pre.side_effects
			? post.side_effects.filter((s) => !pre.side_effects?.includes(s)).sort()
			: [];
	const effectsUnknown = pre.side_effects === undefined || post.side_effects === undefined;
	if (effectsUnknown)
		reasons.push("side effects not captured on both sides; cannot rule out a regression");

	let verdict: RecoveryVerdict;
	if (scopeAdded.length > 0 || newEffects.length > 0) {
		verdict = "regressed";
		if (scopeAdded.length) reasons.push(`affected scope widened: ${scopeAdded.join(", ")}`);
		if (newEffects.length) reasons.push(`new side effects: ${newEffects.join(", ")}`);
	} else if (symptomPresent) {
		verdict = "not_recovered";
		reasons.push(`symptom still present in ${postCount}/${post.runs} post-fix run(s)`);
	} else if (symptomRemoved && mechanismPersists) {
		verdict = "suppressed";
		reasons.push(
			"symptom gone but the pre-fix faulty mechanism still appears post-fix: suppression, not repair",
		);
	} else if (
		preCount === 0 ||
		symptomRemoved === null ||
		mechanismChanged === null ||
		effectsUnknown
	) {
		verdict = "inconclusive";
	} else {
		verdict = "confirmed";
		reasons.push(
			"symptom absent over enough post-fix runs, faulty mechanism gone, no scope or side-effect growth",
		);
	}
	return {
		verdict,
		symptom,
		symptom_removed: symptomRemoved,
		mechanism_changed: mechanismChanged,
		scope_added: scopeAdded,
		new_side_effects: newEffects,
		reasons,
	};
}
