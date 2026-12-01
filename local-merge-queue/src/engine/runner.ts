// The merge queue's runner: one at a time on the machine, in the background, round after round, with the full pass behind
// the landings (./behind.ts) once a night. With landings to cover and no branch waiting, it waits for a branch or for the
// pass's hour; it stops once none waits and every landing is covered. It holds a lock file in ~/.sonar/queue (its process), touched every 30 s: a lock whose process is gone, or not
// touched for 2 minutes, is taken over (Windows reuses process numbers: a live number alone proves nothing).

import { appendFileSync, existsSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { lockHolder } from "../lib/processes/lock";
import { sonarPaths } from "../lib/sonar-home";
import { linkLock } from "../lib/tools/lock";
import { behind, dueBehind, passAhead } from "./behind";
import { queueWorktree, resetTo } from "./candidate";
import { fullCheck, partialCheck } from "./checks";
import { type Entry, queueDir, waiting } from "./entries";
import { baseBranch } from "../lib/tools/git";
import { git } from "./git";
import { messages } from "./i18n-messages";
import { endsUnknown, lateNews } from "./late";
import { keepMainDebt, mainDebt } from "./main-debt";
import { teller } from "./notify";
import { type Checks, round, type Tell } from "./round";
import { queueSettings } from "./settings";
import { queueState, written } from "./state";
import { branchesOf, type Failed, saveUncovered, uncovered } from "./uncovered";

const lockFile = () => join(queueDir(), "runner.lock");
export const logFile = (): string => join(queueDir(), "runner.log");
const SLEEP_CHECK_MS = 10_000;
// A branch waits this long past the time said before its session hears the new one: a round a little long is not news.
const LATE_MS = 5 * 60_000;
// How often a runner with nothing to do looks for a branch, or for the pass's hour; SONAR_QUEUE_WATCH_MS sets it (the
// tests'), read at each use.
const watchMs = (): number => Number(process.env["SONAR_QUEUE_WATCH_MS"]) || SLEEP_CHECK_MS;

export const runnerAlive = (): boolean => lockHolder(lockFile()) !== null;

// Written aside, then linked under the lock's name: the link fails if another runner holds it.
function takeLock(): boolean {
	if (!runnerAlive()) rmSync(lockFile(), { force: true });
	return linkLock(lockFile(), String(process.pid));
}

// Taken over after a long pause, the lock is its new holder's: only its own is touched or removed.
const mine = () => {
	try {
		return readFileSync(lockFile(), "utf8") === String(process.pid);
	} catch {
		return false;
	}
};
const release = () => mine() && rmSync(lockFile(), { force: true });

const log = (line: string) => appendFileSync(logFile(), `${new Date().toLocaleString()} ${line}\n`);

// The PC sleeps (see apps/server/src/sleep): no round starts before its wake, then the branches waiting are read. The
// queue depends on that file of Sonar's server, as on its routes (./notify.ts).
const asleep = () => existsSync(sonarPaths(queueSettings().home).asleep);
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

// How long each landed branch waited since its `bun run queue`: the queue's speed, as the agents feel it.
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
	if (waiting().length || passDue(now)) return;
	await Bun.sleep(watchMs());
	return branchOrHour(now);
};
// No branch waits: with landings to cover, the runner waits for a branch or for the pass's hour, the PC's sleep included,
// then goes on (`goesOn`); without, it stops.
async function idle(now: () => Date, stopped: () => void, goesOn: () => Promise<boolean>): Promise<boolean> {
	if (!uncovered().landings.length) return (log("No branch waits: the runner stops."), stopped(), false);
	log(`No branch waits: the full pass waits for ${queueSettings().fullAt}.`);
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

// `given`: the checks, the teller, the clock and how long past its time a branch waits before its session hears, for
// the tests; else the real ones.
export async function run(repo: string, given?: { checks: Checks; tell: Tell; now?: () => Date; lateMs?: number }): Promise<void> {
	if (!takeLock()) return;
	const state = queueState();
	state.started(repo);
	process.on("exit", release);
	const touch = setInterval(() => mine() && utimesSync(lockFile(), new Date(), new Date()), 30_000);
	const path = queueWorktree(repo);
	// main's report: the debt the batch must not raise (./main-debt.ts).
	const mainReport = () => mainDebt(repo);
	const checks: Checks = given?.checks ?? {
		gate: (at, base) => fullCheck(at, mainReport(), base),
		full: (at) => fullCheck(at, mainReport()),
		again: (at, failed) => partialCheck(at, failed, mainReport()),
	};
	const tell = given?.tell ?? teller(repo, log);
	const unsettledTwice = async (why: string) => {
		await tellStopped(repo, why, tell);
		return (log("Stopped: two rounds in a row moved nothing."), state.stopped(), true);
	};
	const now = given?.now ?? (() => new Date());
	const late = setInterval(lateTeller(tell, now, given?.lateMs ?? LATE_MS), watchMs());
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
	const stopped = await next(0);
	clearInterval(touch);
	clearInterval(late);
	if (stopped) endsUnknown(waiting(), now().getTime());
	release();
	// A branch added as the lock went: its `bun run queue` saw a runner at work and started none.
	if (!stopped && waiting().length) await run(repo, given);
}
