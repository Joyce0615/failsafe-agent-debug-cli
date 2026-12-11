/**
 * Audit diagnostic-corpus selection bias and coverage (item 67,
 * module-header numbering: item 132, next-free after item 131).
 *
 * Before a calibration claim is accepted, three things about the corpus it
 * was measured on must hold:
 *  1. COVERAGE: every observed workflow x executor x fault x version x
 *     provider combination has records for every observed outcome; empty
 *     cells are listed (capped) -- a missing cell is "unmeasured", never zero.
 *  2. NO OUTCOME-CONDITIONAL FILTERING: a dimension value whose records all
 *     share ONE outcome (while the corpus overall has several) is a sign the
 *     corpus was filtered on the outcome (e.g. a provider only ever kept when
 *     it succeeded).
 *  3. NO SIMPSON REVERSAL: for a two-arm comparison (e.g. version A vs B)
 *     over a stratifying dimension, the pooled success-rate direction must
 *     not be the opposite of EVERY comparable stratum's direction.
 *
 * `auditCorpus` returns `claim_acceptable=false` with the reasons otherwise.
 * Pure: no fs/network/clock; deterministic ordering.
 */

export const CORPUS_DIMENSIONS = ["workflow", "executor", "fault", "version", "provider"] as const;
export type CorpusDimension = (typeof CORPUS_DIMENSIONS)[number];

export type CorpusRecord = Record<CorpusDimension, string> & { outcome: string };

export type MissingCell = { cell: Record<CorpusDimension, string>; outcome: string };

export type ConditionalFilter = {
	dimension: CorpusDimension;
	value: string;
	only_outcome: string;
	n: number;
};

export type SimpsonReversal = {
	arm_dimension: CorpusDimension;
	arms: [string, string];
	stratum_dimension: CorpusDimension;
	pooled_better_arm: string;
	strata_better_arm: string;
	comparable_strata: number;
};

export type CorpusAudit = {
	total_records: number;
	possible_cells: number;
	observed_cells: number;
	missing_cell_count: number;
	/** First `MAX_LISTED_MISSING` missing cells in deterministic order. */
	missing_cells: MissingCell[];
	conditional_filters: ConditionalFilter[];
	simpson_reversals: SimpsonReversal[];
	claim_acceptable: boolean;
	reasons: string[];
};

export type AuditOptions = {
	/** Outcome counted as success for rate comparisons. Default "success". */
	success_outcome?: string;
	/** Minimum records per arm within a stratum for it to be comparable. Default 3. */
	min_per_arm?: number;
	/** Require this fraction of possible cells covered. Default 1 (full coverage). */
	min_coverage?: number;
};

export const MAX_LISTED_MISSING = 20;

const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();

function cellKey(r: Record<CorpusDimension, string>): string {
	return CORPUS_DIMENSIONS.map((d) => r[d]).join("\u0000");
}

function rate(rs: CorpusRecord[], success: string): number {
	return rs.length === 0 ? 0 : rs.filter((r) => r.outcome === success).length / rs.length;
}

function findMissing(records: CorpusRecord[], outcomes: string[]) {
	const values = Object.fromEntries(
		CORPUS_DIMENSIONS.map((d) => [d, sorted(records.map((r) => r[d]))]),
	) as Record<CorpusDimension, string[]>;
	const seen = new Set(records.map((r) => `${cellKey(r)}\u0001${r.outcome}`));
	const possibleCells = CORPUS_DIMENSIONS.reduce((n, d) => n * values[d].length, 1);
	const missing: MissingCell[] = [];
	let missingCount = 0;
	const combos: Record<CorpusDimension, string>[] = [{} as Record<CorpusDimension, string>];
	let acc = combos;
	for (const d of CORPUS_DIMENSIONS) {
		acc = acc.flatMap((c) => values[d].map((v) => ({ ...c, [d]: v })));
	}
	for (const cell of acc) {
		for (const outcome of outcomes) {
			if (!seen.has(`${cellKey(cell)}\u0001${outcome}`)) {
				missingCount++;
				if (missing.length < MAX_LISTED_MISSING) missing.push({ cell, outcome });
			}
		}
	}
	const observedCells = new Set(records.map(cellKey)).size;
	return { possibleCells, observedCells, missing, missingCount };
}

function findConditionalFilters(records: CorpusRecord[], outcomes: string[]): ConditionalFilter[] {
	if (outcomes.length < 2) return [];
	const out: ConditionalFilter[] = [];
	for (const d of CORPUS_DIMENSIONS) {
		for (const v of sorted(records.map((r) => r[d]))) {
			const group = records.filter((r) => r[d] === v);
			const outs = new Set(group.map((r) => r.outcome));
			if (outs.size === 1)
				out.push({ dimension: d, value: v, only_outcome: [...outs][0], n: group.length });
		}
	}
	return out;
}

function findSimpson(
	records: CorpusRecord[],
	success: string,
	minPerArm: number,
): SimpsonReversal[] {
	const out: SimpsonReversal[] = [];
	for (const armDim of CORPUS_DIMENSIONS) {
		const arms = sorted(records.map((r) => r[armDim]));
		for (let i = 0; i < arms.length; i++) {
			for (let j = i + 1; j < arms.length; j++) {
				const [a, b] = [arms[i], arms[j]];
				const ra = records.filter((r) => r[armDim] === a);
				const rb = records.filter((r) => r[armDim] === b);
				const pooled = Math.sign(rate(ra, success) - rate(rb, success));
				if (pooled === 0) continue;
				for (const sDim of CORPUS_DIMENSIONS) {
					if (sDim === armDim) continue;
					const signs: number[] = [];
					for (const sv of sorted(records.map((r) => r[sDim]))) {
						const sa = ra.filter((r) => r[sDim] === sv);
						const sb = rb.filter((r) => r[sDim] === sv);
						if (sa.length < minPerArm || sb.length < minPerArm) continue;
						signs.push(Math.sign(rate(sa, success) - rate(sb, success)));
					}
					if (signs.length >= 2 && signs.every((s) => s === -pooled)) {
						out.push({
							arm_dimension: armDim,
							arms: [a, b],
							stratum_dimension: sDim,
							pooled_better_arm: pooled > 0 ? a : b,
							strata_better_arm: pooled > 0 ? b : a,
							comparable_strata: signs.length,
						});
					}
				}
			}
		}
	}
	return out;
}

export function auditCorpus(records: CorpusRecord[], options: AuditOptions = {}): CorpusAudit {
	const success = options.success_outcome ?? "success";
	const minPerArm = options.min_per_arm ?? 3;
	const minCoverage = options.min_coverage ?? 1;
	const outcomes = sorted(records.map((r) => r.outcome));
	const cov = findMissing(records, outcomes);
	const conditional = findConditionalFilters(records, outcomes);
	const simpson = findSimpson(records, success, minPerArm);

	const reasons: string[] = [];
	if (records.length === 0) reasons.push("corpus is empty");
	const totalSlots = cov.possibleCells * Math.max(outcomes.length, 1);
	const coverage = totalSlots === 0 ? 0 : 1 - cov.missingCount / totalSlots;
	if (records.length > 0 && coverage < minCoverage) {
		reasons.push(
			`coverage ${(coverage * 100).toFixed(1)}% of cell x outcome slots is below required ${(minCoverage * 100).toFixed(1)}% (${cov.missingCount} unmeasured)`,
		);
	}
	for (const c of conditional)
		reasons.push(
			`${c.dimension}='${c.value}' has only outcome '${c.only_outcome}' (n=${c.n}): possible outcome-conditional filtering`,
		);
	for (const s of simpson)
		reasons.push(
			`Simpson reversal: pooled favors ${s.pooled_better_arm} but every ${s.stratum_dimension} stratum (${s.comparable_strata}) favors ${s.strata_better_arm} for ${s.arm_dimension} ${s.arms.join(" vs ")}`,
		);

	return {
		total_records: records.length,
		possible_cells: cov.possibleCells,
		observed_cells: cov.observedCells,
		missing_cell_count: cov.missingCount,
		missing_cells: cov.missing,
		conditional_filters: conditional,
		simpson_reversals: simpson,
		claim_acceptable: reasons.length === 0,
		reasons,
	};
}
