// Sonar's merge queue port, filled with what the queue's files say (./files.ts), read at each call: the machine view
// asks `now` every few seconds, the statistics `rounds` every minute. The queue's folder is the one its settings name
// (./settings.ts). Without a repository set, the queue is empty and at rest, and has no rounds. A branch Sonar gives
// (`enqueue`) goes through the queue's own command (./command.ts), as an agent's.

import { join } from "node:path";
import { type MergeQueueProvider, type QueueCheck, type QueueNow, queueNowOf, type QueueRounds } from "@sonar/extension";
import type { QueueSettings } from "../engine/settings";
import { lockHolder } from "../lib/processes/lock";
import { queueCommand } from "./command";
import { entriesOf, logRounds, progressOf, stateOf } from "./files";
import { savedSettings } from "./settings";

const REASON_MOST = 500;
const WAITING_MOST = 200;
const RECENT_MOST = 20;
const ROUNDS_MOST = 10_000;

const isDate = (text: string) => Number.isFinite(Date.parse(text));
// The queue's folder by default, as the engine's (../engine/settings.ts).
const folderOf = (dataDir: string, settings: QueueSettings) => settings.folder ?? `${dataDir}/queue`;

// The full check that holds its lock now, and where it is once it said so. A progress written by another check (an
// earlier one) is not this one's.
function checkOf(settings: QueueSettings, worktree: string): QueueCheck | null {
	const held = settings.checkLock ? lockHolder(settings.checkLock) : null;
	if (!held) return null;
	const progress = settings.checkProgress ? progressOf(settings.checkProgress) : null;
	const mine = progress?.pid === held.pid ? progress : null;
	return {
		pid: held.pid,
		since: isDate(held.since) ? held.since : (mine?.since ?? new Date().toISOString()),
		folder: held.folder || mine?.folder || worktree,
		progress: mine && { jobs: mine.jobs, phase: mine.phase, files: mine.files, expected: mine.expected, endedAt: mine.endedAt },
	};
}

export function queueNow(dataDir: string): QueueNow {
	const settings = savedSettings(dataDir);
	if (!settings.repo) return { phase: "idle", batch: null, waiting: [], recent: [], runner: null, check: null, worktree: "" };
	const folder = folderOf(dataDir, settings);
	const worktree = `${folder}/worktree`;
	const state = stateOf(join(folder, "state.json"));
	// The runner's lock holds its process alone; when it started is in the state it wrote as it took the lock.
	const held = lockHolder(join(folder, "runner.lock"));
	const since = state?.runner?.pid === held?.pid ? state?.runner?.since : undefined;
	const now: QueueNow = {
		repo: settings.repo,
		phase: state?.phase ?? "idle",
		batch: state?.batch ?? null,
		waiting: entriesOf(folder).slice(0, WAITING_MOST),
		recent: (state?.recent ?? []).slice(-RECENT_MOST),
		runner: held && { pid: held.pid, since: since ?? new Date().toISOString() },
		check: checkOf(settings, worktree),
		worktree,
	};
	// A progress Sonar cannot read (too many files, a name too long) must not hide the queue: it is left out.
	if (now.check?.progress && !queueNowOf(now)) return { ...now, check: { ...now.check, progress: null } };
	return now;
}

// The state's rounds, exact, and the log's older ones (written right after the state, to the second).
export function queueRounds(dataDir: string): QueueRounds | null {
	const settings = savedSettings(dataDir);
	if (!settings.repo) return null;
	const folder = folderOf(dataDir, settings);
	const recent = (stateOf(join(folder, "state.json"))?.recent ?? []).map((round) => ({
		at: Date.parse(round.at),
		landed: round.landed,
		setAside: round.setAside.map((each) => each.branch),
	}));
	const first = Math.min(...recent.map((round) => round.at));
	const logged = logRounds(join(folder, "runner.log")).filter((round) => round.at < first - 1000);
	return { repo: settings.repo, rounds: [...logged, ...recent].slice(-ROUNDS_MOST) };
}

// `script`: the queue's command, which takes the branch a project's merge gives (its method "queue" in Sonar).
export const mergeQueue = (dataDir: string, script: string): MergeQueueProvider => ({
	name: "Merge queue",
	now: async () => queueNow(dataDir),
	rounds: async () => queueRounds(dataDir),
	// "" once the branch is in the queue; else the end of what the command said, within the contract's 500 characters.
	enqueue: async ({ branch, folder, sessionId, head }) => {
		const { ok, said } = await queueCommand(script, dataDir, { cwd: folder, sessionId, branch, head });
		return ok ? "" : said.slice(-REASON_MOST) || "The queue's command failed without a word.";
	},
});
