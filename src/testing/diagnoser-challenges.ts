import {
	type SubscriptionEvent,
	diagnoseSubscriptionExchange,
} from "../diagnosis/mcp-subscription.js";
/**
 * Apply item 60's evidence-sufficiency challenges to the item 51-53
 * diagnosers (item 66, module-header numbering: item 131, next-free after
 * item 130). Slice scope: MRTR (51), MCP subscription (52), shared-state
 * races (53); items 54-59 are follow-up adapters (see `DIAGNOSER_ADAPTERS`).
 *
 * Those diagnosers return findings, not a confidence level, and their input
 * types carry no marker of what evidence was lost upstream. Each adapter here
 * (a) maps an `EvidenceBundle` onto that diagnoser's real input type and
 * (b) offers two confidence functions over the real diagnoser output:
 *
 *  - `naiveConfidence`: derived ONLY from the diagnoser's own output (empty
 *    input -> abstained, reported uncertainty -> reduced, else full). Run
 *    through item 60's harness this is expected to FAIL for challenges that
 *    leave the mapped input unchanged -- the test suite asserts it does, so
 *    the gate is proven sensitive per diagnoser, not vacuously green.
 *  - `gatedConfidence`: the LOWER of `naiveConfidence` and
 *    `assessEvidenceSufficiency` over the same bundle. This is the CI gate:
 *    `findChallengeViolations()` must be empty for every registered adapter.
 *
 * Pure: reuses `runEvidenceSufficiencyChallenge`; no fs/network/clock.
 */
import { type MrtrRound, diagnoseMrtrExchange } from "../diagnosis/mrtr.js";
import type { PartialOrderResult } from "../diagnosis/partial-order.js";
import {
	type ResourceOperation,
	diagnoseSharedStateRaces,
} from "../diagnosis/shared-state-race.js";
import {
	CONFIDENCE_LEVELS,
	type ChallengeViolation,
	type ConfidenceLevel,
	DEFAULT_EVIDENCE_BUNDLE,
	type Diagnoser,
	type EvidenceBundle,
	assessEvidenceSufficiency,
	runEvidenceSufficiencyChallenge,
} from "./evidence-sufficiency.js";

export type DiagnoserAdapter = {
	/** Roadmap item number of the diagnoser under test. */
	item: number;
	name: string;
	naiveConfidence: Diagnoser;
};

const rank = (c: ConfidenceLevel) => CONFIDENCE_LEVELS.indexOf(c);
const lower = (a: ConfidenceLevel, b: ConfidenceLevel): ConfidenceLevel =>
	rank(a) <= rank(b) ? a : b;

export function bundleToMrtrRounds(bundle: EvidenceBundle): MrtrRound[] {
	const rounds: MrtrRound[] = [];
	for (const h of [...bundle.handoffs].sort((a, b) => a.sequence - b.sequence)) {
		const state = `st-${h.sequence}`;
		rounds.push({
			sequence: h.sequence * 2,
			round_id: h.handoff_id,
			kind: "input_required",
			request_state: state,
		});
		rounds.push({
			sequence: h.sequence * 2 + 1,
			round_id: h.handoff_id,
			kind: "response",
			request_state: state,
			payload: h.payload,
		});
	}
	return rounds;
}

export function bundleToSubscriptionEvents(bundle: EvidenceBundle): SubscriptionEvent[] {
	const owner = bundle.labels.owner ?? "unknown-owner";
	const events: SubscriptionEvent[] = [];
	bundle.references.forEach((uri, i) => {
		const subscription_id = `sub-${uri}`;
		const base = i * 3;
		events.push({
			sequence: base,
			subscription_id,
			owner_id: owner,
			kind: "subscribe_requested",
			resource_uri: uri,
		});
		events.push({
			sequence: base + 1,
			subscription_id,
			owner_id: owner,
			kind: "subscribe_acked",
			resource_uri: uri,
		});
		events.push({
			sequence: base + 2,
			subscription_id,
			owner_id: owner,
			kind: "update_delivered",
			resource_uri: uri,
			update_sequence: 1,
		});
	});
	return events;
}

export function bundleToRaceInput(bundle: EvidenceBundle): {
	operations: ResourceOperation[];
	order: PartialOrderResult;
} {
	const ts = new Map(bundle.spans.map((s) => [s.span_id, s.ts_ms]));
	const operations: ResourceOperation[] = bundle.spans.map((s, i) => ({
		id: s.span_id,
		actor_id: bundle.labels.owner ?? "unknown-owner",
		resource_id: "res",
		kind: "write",
		version: i + 1,
		based_on_version: i,
	}));
	const order: PartialOrderResult = {
		edges: [],
		rejected_clock_edges: [],
		contradictions: [],
		happensBefore: (a, b) => (ts.get(a) ?? 0) < (ts.get(b) ?? 0),
		concurrent: (a, b) => (ts.get(a) ?? 0) === (ts.get(b) ?? 0) && a !== b,
		uncertainty: [],
	};
	return { operations, order };
}

export const DIAGNOSER_ADAPTERS: DiagnoserAdapter[] = [
	{
		item: 51,
		name: "mrtr",
		naiveConfidence: (b) => {
			const rounds = bundleToMrtrRounds(b);
			if (rounds.length === 0) return "abstained";
			diagnoseMrtrExchange(rounds);
			return "full";
		},
	},
	{
		item: 52,
		name: "mcp-subscription",
		naiveConfidence: (b) => {
			const events = bundleToSubscriptionEvents(b);
			if (events.length === 0) return "abstained";
			return diagnoseSubscriptionExchange(events).transport_uncertain_subscriptions.length > 0
				? "reduced"
				: "full";
		},
	},
	{
		item: 53,
		name: "shared-state-race",
		naiveConfidence: (b) => {
			const { operations, order } = bundleToRaceInput(b);
			if (operations.length === 0) return "abstained";
			return diagnoseSharedStateRaces(operations, order).abstained_pairs.length > 0
				? "reduced"
				: "full";
		},
	},
];

export function gatedConfidence(adapter: DiagnoserAdapter): Diagnoser {
	return (b) => lower(adapter.naiveConfidence(b), assessEvidenceSufficiency(b));
}

export type AdapterViolation = ChallengeViolation & { item: number; diagnoser: string };

/** CI gate: every registered adapter, gated confidence, default bundle. Must be empty. */
export function findChallengeViolations(
	adapters: DiagnoserAdapter[] = DIAGNOSER_ADAPTERS,
	bundle: EvidenceBundle = DEFAULT_EVIDENCE_BUNDLE,
	confidenceOf: (a: DiagnoserAdapter) => Diagnoser = gatedConfidence,
): AdapterViolation[] {
	return adapters.flatMap((a) =>
		runEvidenceSufficiencyChallenge(confidenceOf(a), bundle).violations.map((v) => ({
			...v,
			item: a.item,
			diagnoser: a.name,
		})),
	);
}
