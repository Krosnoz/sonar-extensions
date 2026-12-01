// What the runner says of itself, for the machine view: in the queue's state.json (QueueState of @sonar/api), written
// aside then renamed, so that a reader never sees half of it. The queue does not depend on it: a write that fails is
// left at that, and the next one tries again.

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { QueueState } from "../lib/machine-files";
import { Option, Schema } from "effect";
import { readOrEmpty, writeAside } from "../lib/tools/fs-atomic";
import { type Entry, queueDir } from "./entries";
import type { Outcome, Step } from "./round";

const RECENT = 20;
const json = Schema.fromJsonString(QueueState);
const decode = Schema.decodeUnknownOption(json);
const encode = Schema.encodeSync(json);

// The previous file, kept for its rounds; unreadable, an empty one.
function previous(file: string): QueueState {
	const empty: QueueState = { updatedAt: "", runner: null, phase: "idle", batch: null, waiting: [], recent: [] };
	return Option.getOrElse(decode(readOrEmpty(file)), () => empty);
}

const stateFile = () => join(queueDir(), "state.json");

// What the runner last wrote, for `bun run queue <branch>` to say when the branch may land (./eta.ts).
export const written = (): QueueState => previous(stateFile());

function write(file: string, state: QueueState): void {
	try {
		mkdirSync(dirname(file), { recursive: true });
		writeAside(file, encode(state));
	} catch {
		// The machine view shows the last state written.
	}
}

export function queueState(file = stateFile()) {
	let state = previous(file);
	// The branches the round checks once built: one set aside among them is the culprit, the others conflicted.
	let applied: readonly string[] = [];
	const save = (change: Partial<QueueState>) => {
		state = { ...state, ...change, updatedAt: new Date().toISOString() };
		write(file, state);
	};
	const step: Step = (phase, batch) => {
		const now = new Date().toISOString();
		const current = state.batch ?? { round: (state.recent.at(-1)?.round ?? 0) + 1, since: now, phaseSince: now, branches: [], testing: [] };
		if (phase === "verify") applied = batch;
		const halving = phase === "halving" || phase === "behind-halving";
		save({
			phase,
			batch: halving ? { ...current, phaseSince: now, testing: [...batch] } : { ...current, phaseSince: now, branches: [...batch], testing: [] },
		});
	};
	return {
		// `repo`: the repository it lands on, which the server's statistics name the project of.
		started: (repo: string) => save({ repo, runner: { pid: process.pid, since: new Date().toISOString() }, phase: "idle", batch: null }),
		waiting: (entries: readonly Entry[]) => save({ waiting: entries.map(({ branch, at }) => ({ branch, at })) }),
		step,
		ended: (outcome: Outcome, minutes: number) => {
			const ended = {
				round: state.batch?.round ?? (state.recent.at(-1)?.round ?? 0) + 1,
				at: new Date().toISOString(),
				minutes,
				landed: outcome.landed,
				setAside: outcome.setAside.map((branch) => ({
					branch,
					why: outcome.weakened?.includes(branch) ? ("tests" as const) : applied.includes(branch) ? ("culprit" as const) : ("conflict" as const),
				})),
				unsettled: outcome.unsettled,
			};
			applied = [];
			save({ recent: [...state.recent, ended].slice(-RECENT), batch: null, phase: "idle" });
		},
		// The pass behind main ended: it is not a round, and leaves the rounds' times alone (./eta.ts).
		idle: () => save({ phase: "idle", batch: null }),
		stopped: () => save({ phase: "stopped", runner: null, batch: null }),
	};
}
