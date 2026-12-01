// Copied from Sonar's packages/api/src/machine-files.ts: QueueState alone.
// What the merge queue and the full check say of themselves, in two files the machine view reads while the merge-queue
// plugin runs (the queue's `state.json` and `verifyProgress` of @sonar/config's sonarFiles). Each is written aside then renamed, so a reader never sees half of
// it; a missing file means nothing to show. Times are ISO strings, as in the queue's entries.

import { Schema } from "effect";

// A round's phases, then those of the full pass behind the landings, on main: its check, the failed checks again, the
// halving among the landings, the withdrawal of the one that made main red.
const QueuePhase = Schema.Literals(["idle", "build", "verify", "again", "halving", "land", "behind", "behind-again", "behind-halving", "withdraw", "stopped"]);

// A round that ended. `round` counts up across the runner's restarts; `unsettled`: why nothing moved ("" when a branch
// landed or was set aside).
const QueueRound = Schema.Struct({
	round: Schema.Number,
	at: Schema.String,
	minutes: Schema.Number,
	landed: Schema.Array(Schema.String),
	setAside: Schema.Array(Schema.Struct({ branch: Schema.String, why: Schema.Literals(["conflict", "culprit", "tests"]) })),
	unsettled: Schema.String,
});

// The round under way: its branches (those applied, once built), and the half under test while halving.
const QueueBatch = Schema.Struct({
	round: Schema.Number,
	since: Schema.String,
	phaseSince: Schema.String,
	branches: Schema.Array(Schema.String),
	testing: Schema.Array(Schema.String),
});

// `repo`: the repository the queue lands on (missing in a file written before it was told). `runner`: null once it
// stopped. `waiting`: the branches in the queue, the oldest first. `recent`: the last 20 rounds, the latest last.
export const QueueState = Schema.Struct({
	updatedAt: Schema.String,
	repo: Schema.optionalKey(Schema.String),
	runner: Schema.NullOr(Schema.Struct({ pid: Schema.Number, since: Schema.String })),
	phase: QueuePhase,
	batch: Schema.NullOr(QueueBatch),
	waiting: Schema.Array(Schema.Struct({ branch: Schema.String, at: Schema.String })),
	recent: Schema.Array(QueueRound),
});
export type QueueState = typeof QueueState.Type;
