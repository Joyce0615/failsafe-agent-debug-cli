/**
 * Benchmark multi-perspective diagnostic calibration (item 70,
 * module-header numbering: item 135, next-free after item 134).
 *
 * A diagnoser may see an incident through up to four perspectives: operator,
 * agent, tool, protocol. This benchmark scores one case set evaluated under
 * every non-empty perspective subset and reports:
 *
 *  - STRICT attribution accuracy: a prediction is correct only if BOTH the
 *    blamed agent AND the failing step match truth (no partial credit).
 *  - Calibration error (ECE via calibration.ts `reliabilityCurve`) over the
 *    answered (non-abstained) predictions.
 *  - Abstention utility: coverage and answered-subset accuracy, so declining
 *    is credited only when it removes errors (utility = correct - penalty*wrong,
 *    abstain = 0).
 *  - MONOTONIC CONFIDENCE LOSS: for each subset S and every subset T of S
 *    (fewer perspectives), mean confidence(T) must not exceed mean
 *    confidence(S) by more than a tolerance; violations are reported.
 *
 * Pure: no fs/network/clock/random; deterministic.
 */
import { type LocalizationPrediction, reliabilityCurve } from "./calibration.js";

export const PERSPECTIVES = ["operator", "agent", "tool", "protocol"] as const;
export type Perspective = (typeof PERSPECTIVES)[number];

export type AttributionPrediction = {
	case_id: string;
	/** `null` agent/step = abstained. */
	agent: string | null;
	step: string | null;
	confidence: number;
};

export type AttributionTruth = { case_id: string; agent: string; step: string };

export type PerspectiveRun = {
	/** Sorted-insensitive set of perspectives this run was allowed to see. */
	perspectives: Perspective[];
	predictions: AttributionPrediction[];
};

export type SubsetScore = {
	key: string;
	perspectives: Perspective[];
	cases: number;
	answered: number;
	strict_accuracy: number; // over ALL cases (abstention counts as not correct)
	answered_accuracy: number | null;
	coverage: number;
	ece: number | null;
	mean_confidence: number | null; // over answered
	abstention_utility: number;
};

export type MonotonicityViolation = {
	larger: string;
	smaller: string;
	larger_conf: number;
	smaller_conf: number;
};

export type BenchmarkReport = {
	subsets: SubsetScore[];
	monotonic_confidence_loss: boolean;
	violations: MonotonicityViolation[];
	missing_subsets: string[];
};

export const WRONG_ANSWER_PENALTY = 1;
export const MONOTONIC_TOLERANCE = 0.02;

export const subsetKey = (ps: Perspective[]) => [...new Set(ps)].sort().join("+");

function allSubsets(): Perspective[][] {
	const out: Perspective[][] = [];
	for (let m = 1; m < 1 << PERSPECTIVES.length; m++)
		out.push(PERSPECTIVES.filter((_, i) => m & (1 << i)));
	return out;
}

function isAbstain(p: AttributionPrediction): boolean {
	return p.agent === null || p.step === null;
}

export function scoreRun(
	run: PerspectiveRun,
	truth: AttributionTruth[],
	wrongPenalty = WRONG_ANSWER_PENALTY,
): SubsetScore {
	const preds = new Map(run.predictions.map((p) => [p.case_id, p]));
	let correct = 0;
	let wrong = 0;
	let answered = 0;
	const locs: LocalizationPrediction[] = [];
	let confSum = 0;
	for (const t of truth) {
		const p = preds.get(t.case_id);
		if (!p || isAbstain(p)) continue;
		answered++;
		confSum += p.confidence;
		const ok = p.agent === t.agent && p.step === t.step;
		if (ok) correct++;
		else wrong++;
		// Strict: encode agent+step as the single location so calibration.ts judges the pair.
		const pairTruth = `${t.agent}::${t.step}`;
		locs.push({
			id: t.case_id,
			level: "function",
			confidence: p.confidence,
			ranked: [`${p.agent}::${p.step}`],
			truth: pairTruth,
		});
	}
	const n = truth.length;
	const curve = locs.length ? reliabilityCurve(locs) : null;
	return {
		key: subsetKey(run.perspectives),
		perspectives: [...new Set(run.perspectives)].sort() as Perspective[],
		cases: n,
		answered,
		strict_accuracy: n ? correct / n : 0,
		answered_accuracy: answered ? correct / answered : null,
		coverage: n ? answered / n : 0,
		ece: curve ? curve.expected_calibration_error : null,
		mean_confidence: answered ? confSum / answered : null,
		abstention_utility: correct - wrongPenalty * wrong,
	};
}

export function benchmarkPerspectives(
	runs: PerspectiveRun[],
	truth: AttributionTruth[],
	tolerance = MONOTONIC_TOLERANCE,
): BenchmarkReport {
	const scores = runs.map((r) => scoreRun(r, truth)).sort((a, b) => a.key.localeCompare(b.key));
	const byKey = new Map(scores.map((s) => [s.key, s]));
	const violations: MonotonicityViolation[] = [];
	for (const big of scores) {
		if (big.mean_confidence === null) continue;
		for (const small of scores) {
			if (small.key === big.key || small.perspectives.length >= big.perspectives.length) continue;
			if (!small.perspectives.every((p) => big.perspectives.includes(p))) continue;
			if (
				small.mean_confidence !== null &&
				small.mean_confidence > big.mean_confidence + tolerance
			) {
				violations.push({
					larger: big.key,
					smaller: small.key,
					larger_conf: big.mean_confidence,
					smaller_conf: small.mean_confidence,
				});
			}
		}
	}
	const missing = allSubsets()
		.map(subsetKey)
		.filter((k) => !byKey.has(k));
	return {
		subsets: scores,
		monotonic_confidence_loss: violations.length === 0,
		violations,
		missing_subsets: missing,
	};
}
