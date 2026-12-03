// A merge queue, as an extension gives it (ServerApi's provide.mergeQueue of ./contract.ts): the queue that lands the
// projects' branches, and the full check it runs. Plain data, copied from the core's own types, never imported from them:
// an extension built once keeps working while the core changes. Dates are ISO 8601 texts; times in milliseconds are
// named `at`.

// A round's phases, then those of the full pass behind the landings, on the base branch: its check, the failed checks
// again, the halving among the landings, the withdrawal of the one that made the base red.
export type QueuePhase = "idle" | "build" | "verify" | "again" | "halving" | "land" | "behind" | "behind-again" | "behind-halving" | "withdraw" | "stopped";

// A round that ended. `round` counts up across the queue's restarts; `minutes`: how long it took; `unsettled`: why
// nothing moved ("" when a branch landed or was set aside).
export type QueueRoundDone = {
	readonly round: number;
	readonly at: string;
	readonly minutes: number;
	readonly landed: readonly string[];
	readonly setAside: readonly { readonly branch: string; readonly why: "conflict" | "culprit" | "tests" }[];
	readonly unsettled: string;
};

// A test file of a full check: waiting, running, then green or failed; a failed one runs again alone at the end
// ("again"), and is then unstable (green this time) or red.
export type QueueCheckFile = {
	readonly name: string;
	readonly state: "waiting" | "running" | "green" | "failed" | "again" | "unstable" | "red";
	readonly seconds: number | null;
};

// The full check under way on the machine: a round's, in the queue's `worktree`, or one an agent runs in its folder.
// `progress`: null until it said where it is. `jobs`: the files run at once; `expected`: the seconds each file took
// at the previous full check, by its name.
export type QueueCheck = {
	readonly pid: number;
	readonly since: string;
	readonly folder: string;
	readonly progress: {
		readonly jobs: number;
		readonly phase: "tests" | "again" | "debt" | "done";
		readonly files: readonly QueueCheckFile[];
		readonly expected: Readonly<Record<string, number>>;
		readonly endedAt: string | null;
	} | null;
};

// What the queue does now. `repo`: the folder of the repository it lands on (Sonar names its project from it), absent
// before it knows it. `batch`: the round under way,
// its branches, and the half under test while halving. `waiting`: the branches queued, the oldest first. `recent`: the
// last rounds, the latest last. `runner`: its process, null once it stopped. `worktree`: the queue's own folder, where a
// round's check runs.
export type QueueNow = {
	readonly repo?: string;
	readonly phase: QueuePhase;
	readonly batch: {
		readonly round: number;
		readonly since: string;
		readonly phaseSince: string;
		readonly branches: readonly string[];
		readonly testing: readonly string[];
	} | null;
	readonly waiting: readonly { readonly branch: string; readonly at: string }[];
	readonly recent: readonly QueueRoundDone[];
	readonly runner: { readonly pid: number; readonly since: string } | null;
	readonly check: QueueCheck | null;
	readonly worktree: string;
};

// Every round the queue ran on the repository it serves (`repo`, its folder), the oldest first, for the statistics: the
// branches it landed and those it set aside.
export type QueueRounds = {
	readonly repo: string;
	readonly rounds: readonly { readonly at: number; readonly landed: readonly string[]; readonly setAside: readonly string[] }[];
};

// A branch the core gives the queue to land: `folder`, where the branch is checked out; `sessionId`, the Claude Code
// conversation of the session that announced it, null without one; `head`, the commit announced and verified, the one
// to land: a commit that comes on the branch afterwards was not verified.
export type QueueEntry = { readonly branch: string; readonly folder: string; readonly sessionId: string | null; readonly head: string };

// The merge queue an extension fills the port with. The core keeps the rest: the machine view, Sonar's own processes,
// the statistics, the merge command.
export type MergeQueueProvider = {
	// The queue's name, as the page says it: 1 to 40 characters.
	readonly name: string;
	// What it does now, asked every few seconds: the extension answers from memory or small files.
	readonly now: () => Promise<QueueNow>;
	// Its rounds; null while it serves no repository.
	readonly rounds: () => Promise<QueueRounds | null>;
	// Takes a branch: "" once it is in the queue, else why the queue refuses it. Optional: without it, the queue is only
	// read, and a project cannot choose it as its merge method.
	readonly enqueue?: (entry: QueueEntry) => Promise<string>;
};
