import { expect, test } from "bun:test";
import { diagnoseTriggerCausality } from "../../src/diagnosis/trigger-causal-cycle.js";

test("reports causal cycle edges even when the events were interleaved", () => {
	expect(
		diagnoseTriggerCausality([
			{ id: "a", parent: "b", kind: "activate", trigger: "timer", activation: "one" },
			{ id: "separate", kind: "cancel", trigger: "other", disarmed: true },
			{ id: "b", parent: "a", kind: "activate", trigger: "timer", activation: "two" },
		]).cycle,
	).toEqual(["a", "b", "a"]);
});

test("reports repeated activation and the first failed disarm edge", () => {
	const report = diagnoseTriggerCausality([
		{ id: "a", kind: "activate", trigger: "timer", activation: "once" },
		{ id: "b", kind: "activate", trigger: "timer", activation: "once" },
		{ id: "c", parent: "b", kind: "cancel", trigger: "timer", disarmed: false },
		{ id: "d", parent: "c", kind: "cancel", trigger: "timer", disarmed: false },
	]);
	expect(report.duplicates).toEqual([{ trigger: "timer", first: "a", repeated: "b" }]);
	expect(report.firstFailedDisarm).toEqual({ trigger: "timer", parent: "b", event: "c" });
	expect(report.cycle).toBeNull();
});
