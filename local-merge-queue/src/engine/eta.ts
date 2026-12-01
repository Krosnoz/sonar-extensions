// When a branch put in the merge queue may land, at the earliest, for its agent to say it to the user instead of
// waiting in silence: from the rounds the runner wrote of itself (./state.ts). A round takes the median of the last
// ones; the round under way ends first, then the branch goes with the batch of its place. A red round adds one. The full
// pass behind the landings (./behind.ts) is no round: under way or due, it goes first, for as long as the last passes
// lasted (./past-passes.ts). On 17/11/2026, a pass under way counted as a round of 6 minutes: "around 07:38" was 09:00.

import type { QueueState } from "../lib/machine-files";
import { BATCH } from "./round";

const MINUTE = 60_000;

// The full pass ahead of the rounds: `minutes`, the median of the last passes, null before the first one; `due`: it runs
// before the next round.
export type PassAhead = { minutes: number | null; due: boolean };

const passUnderWay = (state: QueueState) => state.batch !== null && (state.phase.startsWith("behind") || state.phase === "withdraw");
export const passFirst = (state: QueueState, pass: PassAhead): boolean => passUnderWay(state) || pass.due;

// `waiting`: the branches in the queue, the oldest first. Null without a round to measure by, or a branch not waiting; null
// too while a pass goes first and no pass was measured, or it lasts longer than they did.
export function expectedEnd(
	state: QueueState,
	waiting: readonly string[],
	branch: string,
	now: number,
	pass: PassAhead = { minutes: null, due: false },
): { minutes: number; at: Date } | null {
	const lasted = state.recent.map((round) => round.minutes).toSorted((a, b) => a - b);
	const minutes = lasted[Math.floor(lasted.length / 2)];
	if (minutes === undefined || !waiting.includes(branch)) return null;
	// The pass's batch names the landings it covers, not branches waiting.
	const round = passUnderWay(state) ? null : state.batch;
	const roundLeft = round ? Date.parse(round.since) + minutes * MINUTE - now : 0;
	// Longer than the rounds before it, its end is not known. Said as "now + one round", it moved on at each watch: on
	// 18/11/2026, a round of 43 min had the branch behind it hear a new time every 5 minutes.
	if (roundLeft < 0) return null;
	if (round?.branches.includes(branch)) return { minutes, at: new Date(now + roundLeft) };
	let ahead = roundLeft;
	if (passFirst(state, pass)) {
		if (pass.minutes === null) return null;
		const passEnd = round || !state.batch ? now + roundLeft + pass.minutes * MINUTE : Date.parse(state.batch.since) + pass.minutes * MINUTE;
		if (passEnd <= now) return null;
		ahead = passEnd - now;
	}
	const next = waiting.filter((each) => !round?.branches.includes(each));
	return { minutes, at: new Date(now + ahead + (Math.floor(next.indexOf(branch) / BATCH) + 1) * minutes * MINUTE) };
}

// "HH:MM", the machine's time.
export const clock = (at: Date): string => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
