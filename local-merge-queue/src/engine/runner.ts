// The merge queue's runner: one at a time on the machine, in the background, round after round, with the full pass behind
// the landings (./behind.ts) once a night. With landings to cover and no branch waiting, it waits for a branch or for the
// pass's hour; it stops once none waits and every landing is covered. It holds a lock file in ~/.sonar/queue (its process), touched every 30 s: a lock whose process is gone, or not
// touched for 2 minutes, is taken over (Windows reuses process numbers: a live number alone proves nothing).

import { appendFileSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { lockHolder } from "../lib/processes/lock";
import { linkLock } from "../lib/tools/lock";
import { asleep } from "./asleep";
import { behind, dueBehind, passAhead } from "./behind";
import { queueWorktree, resetTo } from "./candidate";
import { fullCheck, partialCheck } from "./checks";
import { type Entry, queueDir, waiting } from "./entries";
import { baseBranch } from "../lib/tools/git";
import { git } from "./git";
import { messages } from "./i18n-messages";
import { endsUnknown, lateNews } from "./late";
import { keepMainDebt, mainDebt } from "./main-debt";
import { reteller, teller } from "./notify";
import { type Checks, round, type Tell } from "./round";
import { queueSettings } from "./settings";
import { queueState, written } from "./state";
import { branchesOf, type Failed, saveUncovered, uncovered } from "./uncovered";
import { untold } from "./untold";

const lockFile = () => join(queueDir(), "runner.lock");
export const logFile = (): string => join(queueDir(), "runner.log");
const SLEEP_CHECK_MS = 10_000;
// A branch waits this long past the time said before its session hears the new one: a round a little long is not news.
const LATE_MS = 5 * 60_000;
// How often a runner with nothing to do looks for a branch, or for the pass's hour; SONAR_QUEUE_WATCH_MS sets it (the
// tests'), read at each use.
const watchMs = (): number => Number(process.env["SONAR_QUEUE_WATCH_MS"]) || SLEEP_CHECK_MS;

export const runnerAlive = (): boolean => lockHolder(lockFile()) !== null;

// Written aside, then linked under the lock's name: the link fails if another runner holds it. Its mark: its process,
// then when it took it, so that two runs of one process (the run after the lock went, a test) are told apart. Null when
// another holds it.
function takeLock(): string | null {
	if (!runnerAlive()) rmSync(lockFile(), { force: true });
	const mark = `${process.pid}\n${new Date().toISOString()} ${crypto.randomUUID()}`;
	return linkLock(lockFile(), mark) ? mark : null;
}

// Taken over after a long pause, the lock is its new holder's: only its own is touched or removed.
const holds = (mark: string) => {
	try {
		return readFileSync(lockFile(), "utf8") === mark;
	} catch {
		return false;
	}
};
const release = (mark: string) => holds(mark) && rmSync(lockFile(), { force: true });

// A runner whose lock was taken over while a check ran (a PC asleep in a gate): the new holder took its branches, and
// lands them. It stops before it acts on what its check said: landed twice, a branch would be told twice.
class LockLost extends Error {}
const whileHeld = (checks: Checks, mark: string): Checks => {
	const held = <A>(verdict: A): A => {
		if (!holds(mark)) throw new LockLost();
		return verdict;
	};
	return {
		gate: async (at, base) => held(await checks.gate(at, base)),
		full: async (at) => held(await checks.full(at)),
		again: async (at, failed) => held(await checks.again(at, failed)),
	};
};

const log = (line: string) => appendFileSync(logFile(), `${new Date().toLocaleString()} ${line}\n`);

// The PC sleeps: no round starts before its wake, then the branches waiting are read.
const sleeping = async (): Promise<void> => {
	if (!asleep()) return;
	await Bun.sleep(SLEEP_CHECK_MS);
	return sleeping();
};
async function awakeWaiting(): Promise<Entry[]> {
	if (asleep()) log("The PC sleeps: the queue waits for its wake.");
	await sleeping();
	return waiting();
}

// How long each landed branch waited since its `bun queue.js`: the queue's speed, as the agents feel it.
function logWaited(entries: readonly Entry[], landed: readonly string[]): void {
	const times = entries.flatMap((entry) =>
		landed.includes(entry.branch) ? [`${entry.branch} ${Math.round((Date.now() - Date.parse(entry.at)) / 60_000)} min`] : [],
	);
	if (times.length) log(`Queued to landed: ${times.join(", ")}.`);
}

// Twice in a row, nothing moved: the main session hears it, and the sessions whose branches keep their place. Read
// again: the branches that came during a full pass of 45 minutes were not told (18/10/2026).
async function tellStopped(repo: string, why: string, tell: Tell): Promise<void> {
	const entries = waiting();
	const said = messages.stopped(
		why,
		entries.map((entry) => entry.branch),
	);
	await Promise.all([tell(baseBranch(repo), said), ...entries.flatMap((entry) => (entry.by ? [tell(entry.branch, said, entry.by)] : []))]);
}

// At each watch, the sessions of the branches waiting past the time said hear the new one (./late.ts). Not while the PC
// sleeps, nor while the queue halts: their sessions heard why.
function lateTeller(tell: Tell, now: () => Date, graceMs: number): () => void {
	let telling = false;
	return () => {
		if (telling || asleep() || uncovered().halted) return;
		telling = true;
		const news = lateNews(waiting(), written(), passAhead(now(), queueSettings().fullAt), now().getTime(), graceMs);
		void Promise.all(news.map((each) => tell(each.branch, each.text, each.by))).finally(() => {
			telling = false;
		});
	};
}

// The pass behind the landings is due (./behind.ts) on the clock `now`.
const passDue = (now: () => Date, first?: boolean) => dueBehind(uncovered().landings, now(), queueSettings().fullAt, first);
const branchOrHour = async (now: () => Date): Promise<void> => {
	if (waiting().length || passDue(now) || !leftToDo()) return;
	await Bun.sleep(watchMs());
	return branchOrHour(now);
};
// Without a branch: a landing to cover, or a news Sonar has not heard yet (./untold.ts).
const leftToDo = (): boolean => uncovered().landings.length > 0 || untold().length > 0;
// No branch waits: with something left to do, the runner waits for a branch, for the pass's hour, the PC's sleep included,
// or for Sonar to hear its news, then goes on (`goesOn`); without, it stops.
async function idle(now: () => Date, stopped: () => void, goesOn: () => Promise<boolean>): Promise<boolean> {
	if (!leftToDo()) return (log("No branch waits: the runner stops."), stopped(), false);
	const landings = uncovered().landings.length > 0;
	log(landings ? `No branch waits: the full pass waits for ${queueSettings().fullAt}.` : "No branch waits: the runner waits for Sonar to hear its news.");
	await branchOrHour(now);
	return goesOn();
}

// The tests still red at a halt, run again on main as it halted, in the queue's folder `path`. A halt on the debt, or
// written without its checks, holds as before: only tests run again.
async function passAgain(path: string, checks: Checks, at: string, failed?: Failed): Promise<boolean> {
	if (!failed || failed.debt.length || (!failed.red.length && !failed.quick)) return false;
	resetTo(path, at);
	return (await checks.again(path, { green: false, red: [...failed.red], quick: failed.quick, debt: [], output: "" })).green;
}

// A halt holds until main moves from where it halted: then the pass behind runs again, on the new head. Nothing lands
// meanwhile, so main moves only by a human: a test red only under load stopped every landing until one came (06/11/2026
// at 11:08, tests/server-claude-sessions.test.ts, green alone in 13 s on the same main). Its tests green again on main,
// the halt goes too.
async function halted(repo: string, path: string, checks: Checks): Promise<boolean> {
	const { halted: halt, landings } = uncovered();
	if (!halt) return false;
	const goOn = (line: string) => (saveUncovered({ landings, halted: null }), log(line), false);
	if (git(repo, ["rev-parse", baseBranch(repo)]).out !== halt.at) return goOn("main moved since the halt: the queue goes on.");
	if (await passAgain(path, checks, halt.at, halt.failed))
		return goOn(`The tests red at the halt pass again on main (${halt.at.slice(0, 7)}): the queue goes on.`);
	return (log(`Halted at ${halt.at.slice(0, 7)} until main moves: ${halt.why}`), true);
}

// The checks of the candidate; main's report: the debt the batch must not raise (./main-debt.ts).
const realChecks = (repo: string): Checks => {
	const mainReport = () => mainDebt(repo);
	return {
		gate: (at, base) => fullCheck(at, mainReport(), base),
		full: (at) => fullCheck(at, mainReport()),
		again: (at, failed) => partialCheck(at, failed, mainReport()),
	};
};

// `given`: the checks, the teller, the clock and how long past its time a branch waits before its session hears, for
// the tests; else the real ones.
export async function run(repo: string, given?: { checks: Checks; tell: Tell; now?: () => Date; lateMs?: number }): Promise<void> {
	const mark = takeLock();
	if (!mark) return;
	const state = queueState();
	state.started(repo);
	process.on("exit", () => release(mark));
	const touch = setInterval(() => holds(mark) && utimesSync(lockFile(), new Date(), new Date()), 30_000);
	const path = queueWorktree(repo);
	const checks = whileHeld(given?.checks ?? realChecks(repo), mark);
	const tell = given?.tell ?? teller(repo, log);
	const unsettledTwice = async (why: string) => {
		await tellStopped(repo, why, tell);
		return (log("Stopped: two rounds in a row moved nothing."), state.stopped(), true);
	};
	const now = given?.now ?? (() => new Date());
	const late = setInterval(lateTeller(tell, now, given?.lateMs ?? LATE_MS), watchMs());
	const retell = reteller(repo, log);
	const again = setInterval(() => void (untold().length && !asleep() && retell()), watchMs());
	// Round after round, and the pass behind them; `unsettled`: the rounds in a row that moved nothing. True when it
	// stopped with branches waiting.
	// `behindFirst`: main failed without the last round's branches, the pass behind its landings goes before any round.
	const next = async (unsettled: number, behindFirst?: boolean): Promise<boolean> => {
		const entries = await awakeWaiting();
		state.waiting(entries);
		if (await halted(repo, path, checks)) return (state.stopped(), true);
		const { landings } = uncovered();
		if (passDue(now, behindFirst)) {
			log(`Full pass behind: ${branchesOf(landings).join(", ")}`);
			const pass = await behind(repo, path, checks, tell, state.step);
			state.idle();
			log(pass.line);
			if (pass.stop) return (state.stopped(), true);
			if (pass.settled) return next(0);
			return unsettled < 1 ? next(unsettled + 1) : unsettledTwice(pass.line);
		}
		if (!entries.length) return idle(now, state.stopped, () => next(unsettled));
		log(`Round: ${entries.map((entry) => entry.branch).join(", ")}`);
		const started = performance.now();
		const outcome = await round(repo, path, entries, checks, tell, state.step);
		state.ended(outcome, Math.round((performance.now() - started) / 6000) / 10);
		log(`Landed: ${outcome.landed.join(", ") || "none"}. Set aside: ${outcome.setAside.join(", ") || "none"}.`);
		// The worktree still holds the landed candidate and the report its gate wrote.
		if (outcome.landed.length) for (const line of keepMainDebt(path)) log(line);
		logWaited(entries, outcome.landed);
		if (!outcome.unsettled) return next(0);
		log(outcome.unsettled);
		// The count goes on: a pass that names no test, then a round red on main alone, and again, moved nothing for ever.
		if (outcome.mainRed && uncovered().landings.length) return next(unsettled, true);
		return unsettled < 1 ? next(unsettled + 1) : unsettledTwice(outcome.unsettled);
	};
	const stopped = await next(0).catch((error: unknown) => {
		if (error instanceof LockLost) return null;
		throw error;
	});
	clearInterval(touch);
	clearInterval(late);
	clearInterval(again);
	if (stopped === null) return log("Lock taken over during a check: this runner stops, its round is the new runner's.");
	if (stopped) endsUnknown(waiting(), now().getTime());
	release(mark);
	// A branch added as the lock went: its `bun queue.js` saw a runner at work and started none.
	if (!stopped && waiting().length) await run(repo, given);
}
