// When a branch put in the merge queue may land (tools/queue/eta.ts), from the rounds the runner wrote of itself: what
// `bun run queue <branch>` says to the agent, for it to say it to the user at once.

import { expect, test } from "bun:test";
import type { QueueState } from "../src/lib/machine-files";
import { saysQueueWaiting } from "./sonar";
import { enqueue, leave, waiting } from "../src/engine/entries";
import { expectedEnd } from "../src/engine/eta";
import { messages } from "../src/engine/i18n-messages";

const now = Date.parse("2026-10-11T12:00:00.000Z");
const round = (minutes: number) => ({ round: 1, at: "2026-10-11T11:00:00.000Z", minutes, landed: [], setAside: [], unsettled: "" });
const state = (batch: QueueState["batch"]): QueueState => ({
	updatedAt: "",
	runner: null,
	phase: "idle",
	batch,
	waiting: [],
	// Median: 20 minutes.
	recent: [round(18), round(45), round(20)],
});
const minutesFrom = (end: ReturnType<typeof expectedEnd>) => end && (end.at.getTime() - now) / 60_000;

test("a branch waits one round when none is under way, and one more for each full batch before it", () => {
	const eight = ["a", "b", "c", "d", "e", "f", "g", "h"];
	expect(expectedEnd(state(null), eight, "a", now)).toEqual({ minutes: 20, at: new Date(now + 20 * 60_000) });
	expect(minutesFrom(expectedEnd(state(null), eight, "f", now))).toBe(20);
	expect(minutesFrom(expectedEnd(state(null), eight, "g", now))).toBe(40);
});

test("a round under way ends first: its branches at its end, the others one round later", () => {
	// Started 5 minutes ago: 15 minutes left.
	const batch = { round: 2, since: "2026-10-11T11:55:00.000Z", phaseSince: "2026-10-11T11:55:00.000Z", branches: ["a"], testing: [] };
	expect(minutesFrom(expectedEnd(state(batch), ["a", "b"], "a", now))).toBe(15);
	expect(minutesFrom(expectedEnd(state(batch), ["a", "b"], "b", now))).toBe(35);
	// Longer than the rounds before it: its end is not known, as a pass's. On 18/11/2026, a round ran 43 min against 6:
	// "now + one round" moved 5 minutes on at each watch, and the branch's session heard a new time every 5 minutes.
	const late = { ...batch, since: "2026-10-11T11:00:00.000Z" };
	expect(expectedEnd(state(late), ["a", "b"], "a", now)).toBeNull();
	expect(expectedEnd(state(late), ["a", "b"], "b", now)).toBeNull();
});

// 17/11/2026: verify/maj-1117 came at 07:32, third of three, while the full pass behind the night's landings ran since
// 07:21:51. The queue said "around 07:38", as if the pass were a round of 6 minutes; the pass lasted 1 h 30 and the branch
// landed at 09:00.
test("a full pass under way goes first, for as long as the last passes lasted", () => {
	const at = (time: string) => Date.parse(`2026-11-17T${time}.000Z`);
	const since = "2026-11-17T07:21:51.000Z";
	const pass: QueueState = {
		...state({ round: 9, since, phaseSince: since, branches: ["feat/reflexion-etats", "feat/github"], testing: [] }),
		phase: "behind",
		recent: [round(5.6), round(3.5), round(5.8)],
	};
	const three = ["feat/devices-file", "fix/defauts-vus-1711", "verify/maj-1117"];
	const end = expectedEnd(pass, three, "verify/maj-1117", at("07:32:00"), { minutes: 90, due: true });
	expect(end?.at.getTime()).toBe(at("08:51:51") + 5.6 * 60_000);
	// Longer than the passes before it: its end is not known.
	expect(expectedEnd(pass, three, "verify/maj-1117", at("08:55:00"), { minutes: 90, due: true })).toBeNull();
	// Due and not started: it goes before the next round. No pass measured yet: no time.
	const due = { ...state(null), recent: pass.recent };
	expect(expectedEnd(due, three, "verify/maj-1117", at("03:00:00"), { minutes: 90, due: true })?.at.getTime()).toBe(at("04:30:00") + 5.6 * 60_000);
	expect(expectedEnd(due, three, "verify/maj-1117", at("03:00:00"), { minutes: null, due: true })).toBeNull();
});

test("no time is said without a round to measure by, or for a branch that does not wait", () => {
	expect(expectedEnd({ ...state(null), recent: [] }, ["a"], "a", now)).toBeNull();
	expect(expectedEnd(state(null), ["a"], "z", now)).toBeNull();
});

test("the line the agent says while it waits keeps the marker the end-of-turn check knows", () => {
	expect(saysQueueWaiting(messages.waiting("fix/a", 2, 3, "18:42"))).toBe(true);
	expect(saysQueueWaiting(messages.waiting("fix/a", 1, 1, null))).toBe(true);
	expect(messages.waiting("fix/a", 1, 1, null)).toEndWith("fin prévue inconnue.");
});

// 17/11/2026, on the running Sonar: told to say the line as it is, an agent said it without its marker.
test("the line an agent says without its marker is still a wait, the full pass first too, in both languages", () => {
	const unmarked = (line: string) => line.replace(/^\[Sonar · queue · waiting\] /, "");
	expect(saysQueueWaiting(unmarked(messages.waiting("verify/maj-1117", 3, 3, "08:57", true)))).toBe(true);
	expect(saysQueueWaiting(unmarked(messages.waiting("fix/a", 1, 1, null)))).toBe(true);
	expect(saysQueueWaiting("In the merge queue: fix/a, place 1 of 2, the full pass on main (every test) goes first, expected end around 08:57.")).toBe(true);
	expect(saysQueueWaiting("In the merge queue: fix/a, place 2 of 2, expected end unknown.")).toBe(true);
});

test("the queue keeps who put a branch in it, and an entry written before that is still read", () => {
	for (const entry of waiting()) leave(entry);
	enqueue("feat/a", "s-2");
	enqueue("feat/b");
	expect(waiting().map(({ branch, by }) => ({ branch, by }))).toEqual([
		{ branch: "feat/a", by: "s-2" },
		{ branch: "feat/b", by: undefined },
	]);
	for (const entry of waiting()) leave(entry);
});
