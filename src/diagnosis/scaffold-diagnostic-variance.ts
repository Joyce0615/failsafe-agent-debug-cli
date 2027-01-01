interface DiagnosticScore {
	task: string;
	scaffold: string;
	score: number;
}

const mean = (samples: number[]) => samples.reduce((sum, score) => sum + score, 0) / samples.length;

/** Descriptive variance components for a balanced task-by-scaffold matrix. */
export function decomposeDiagnosticVariance(samples: readonly DiagnosticScore[]) {
	const scores = new Map<string, Map<string, number>>();
	const scaffolds = new Set<string>();
	for (const { task, scaffold, score } of samples) {
		if (!Number.isFinite(score)) return { status: "unsupported", reason: "invalid_score" };
		const row = scores.get(task) ?? new Map<string, number>();
		if (row.has(scaffold)) return { status: "unsupported", reason: "duplicate_cell" };
		row.set(scaffold, score);
		scores.set(task, row);
		scaffolds.add(scaffold);
	}
	if (scores.size < 2 || scaffolds.size < 2)
		return { status: "unsupported", reason: "insufficient_dimensions" };
	if (samples.length !== scores.size * scaffolds.size) {
		return { status: "unsupported", reason: "missing_cell" };
	}

	const grandMean = mean(samples.map(({ score }) => score));
	const taskMeans = new Map([...scores].map(([task, row]) => [task, mean([...row.values()])]));
	const scaffoldMeans = new Map(
		[...scaffolds].map((scaffold) => [
			scaffold,
			mean([...scores.values()].map((row) => row.get(scaffold)!)),
		]),
	);
	return {
		status: "measured",
		taskCount: scores.size,
		scaffoldCount: scaffolds.size,
		taskVariance: mean([...taskMeans.values()].map((value) => (value - grandMean) ** 2)),
		scaffoldVariance: mean([...scaffoldMeans.values()].map((value) => (value - grandMean) ** 2)),
		residualVariance: mean(
			samples.map(
				({ task, scaffold, score }) =>
					(score - taskMeans.get(task)! - scaffoldMeans.get(scaffold)! + grandMean) ** 2,
			),
		),
	};
}
