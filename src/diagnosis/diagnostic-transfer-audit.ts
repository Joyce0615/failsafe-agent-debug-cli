/**
 * Audit diagnostic transfer (item 80, module-header numbering: item 143,
 * next-free after item 142 from item 79's `cascade-frontier.ts`).
 *
 * `corpus-bias-audit.ts` (item 67) already audits whether a CORPUS is fit
 * to support a calibration claim at all (coverage gaps, outcome-
 * conditional filtering, Simpson reversals) across workflow/executor/
 * fault/version/provider. This item asks a different, downstream
 * question once that corpus has actually been used: for a diagnoser
 * already EVALUATED across workflow family, provider, and version, how
 * well did it actually TRANSFER to each one — reported per cell, with
 * UNSUPPORTED cells (a combination the evaluator never saw at all) named
 * explicitly rather than silently absent from the report. `grep -rln
 * "diagnostic.transfer\|transfer.*calibration\|workflow.family" src
 * --include="*.ts" -i` before this module returned nothing project-
 * specific (the item 20/34 incidental "transfer" hits are about memory-
 * bundle retrieval lift, a different mechanism entirely).
 *
 * `TransferObservation` is one graded prediction: which
 * `workflow_family`/`provider`/`version` cell it belongs to, whether the
 * diagnoser's verdict was `correct`, and the `confidence` (0..1) it
 * reported. `auditDiagnosticTransfer` groups observations by the full
 * (workflow_family, provider, version) triple and reports, per observed
 * cell:
 *
 * - `n`: how many observations landed in this cell.
 * - `accuracy`: fraction correct.
 * - `mean_confidence`: average reported confidence.
 * - `calibration_error`: `|mean_confidence - accuracy|` — the same
 *   coarse per-cell calibration-gap measure `evaluation-evidence.ts`
 *   (item 41) and `operator-adjudication.ts` (item 39) already treat as
 *   meaningful at the AGGREGATE level, computed here per cell instead of
 *   once overall, so a caller can see WHICH cells the diagnoser is
 *   over- or under-confident on rather than one blended number hiding it.
 *
 * `universe` is an explicit list of every (workflow_family, provider,
 * version) triple the caller expected coverage for (e.g. "every
 * combination we support in production"). Any triple in `universe` with
 * ZERO observed cells is reported in `unsupported_cells` — "never
 * evaluated" is its own fact, never folded into a zero-accuracy cell
 * (mirrors `corpus-bias-audit.ts`'s own "a missing cell is unmeasured,
 * never zero" discipline). A caller who supplies no `universe` gets an
 * empty `unsupported_cells` list — this module does not invent a
 * universe from the observations themselves, which would make every
 * observed cell trivially "fully covered."
 *
 * Pure: no fs/network/process/clock. Every observation and the universe
 * are caller-supplied, already-captured facts; this module never scores
 * a diagnoser's prediction itself (that is each diagnoser's own job,
 * mirroring `agentchaosbench.ts`'s item 16 "scores an already-produced
 * prediction" posture).
 */

export type TransferCellKey = { workflow_family: string; provider: string; version: string };

export type TransferObservation = TransferCellKey & {
	correct: boolean;
	confidence: number;
};

export type TransferCellReport = TransferCellKey & {
	n: number;
	accuracy: number;
	mean_confidence: number;
	calibration_error: number;
};

export type DiagnosticTransferAudit = {
	cells: TransferCellReport[];
	unsupported_cells: TransferCellKey[];
};

function cellKeyString(cell: TransferCellKey): string {
	return `${cell.workflow_family}\u0000${cell.provider}\u0000${cell.version}`;
}

/**
 * Group observations into per-cell reports and name every `universe`
 * triple with zero observations as unsupported. `universe` defaults to
 * empty, so no triple is reported unsupported unless the caller
 * explicitly declares what full coverage should look like.
 */
export function auditDiagnosticTransfer(
	observations: TransferObservation[],
	universe: TransferCellKey[] = [],
): DiagnosticTransferAudit {
	const byCell = new Map<string, TransferObservation[]>();
	for (const obs of observations) {
		const key = cellKeyString(obs);
		const group = byCell.get(key);
		if (group) group.push(obs);
		else byCell.set(key, [obs]);
	}

	const cells: TransferCellReport[] = [];
	for (const group of byCell.values()) {
		const { workflow_family, provider, version } = group[0];
		const n = group.length;
		const correctCount = group.filter((o) => o.correct).length;
		const accuracy = correctCount / n;
		const meanConfidence = group.reduce((sum, o) => sum + o.confidence, 0) / n;
		cells.push({
			workflow_family,
			provider,
			version,
			n,
			accuracy,
			mean_confidence: meanConfidence,
			calibration_error: Math.abs(meanConfidence - accuracy),
		});
	}
	cells.sort(
		(a, b) =>
			a.workflow_family.localeCompare(b.workflow_family) ||
			a.provider.localeCompare(b.provider) ||
			a.version.localeCompare(b.version),
	);

	const unsupported_cells = universe
		.filter((cell) => !byCell.has(cellKeyString(cell)))
		.sort(
			(a, b) =>
				a.workflow_family.localeCompare(b.workflow_family) ||
				a.provider.localeCompare(b.provider) ||
				a.version.localeCompare(b.version),
		);

	return { cells, unsupported_cells };
}

/** Render an audit as a multi-line text report. */
export function renderDiagnosticTransferAudit(audit: DiagnosticTransferAudit): string {
	const lines = ["Diagnostic transfer audit:"];
	for (const cell of audit.cells) {
		lines.push(
			`  [${cell.workflow_family}/${cell.provider}/${cell.version}] n=${cell.n} accuracy=${cell.accuracy.toFixed(3)} calibration_error=${cell.calibration_error.toFixed(3)}`,
		);
	}
	if (audit.unsupported_cells.length > 0) {
		lines.push("Unsupported cells (never evaluated):");
		for (const cell of audit.unsupported_cells) {
			lines.push(`  [${cell.workflow_family}/${cell.provider}/${cell.version}] UNSUPPORTED`);
		}
	}
	return lines.join("\n");
}
