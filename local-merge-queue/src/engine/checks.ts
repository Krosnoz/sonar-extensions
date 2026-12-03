// The checks of a candidate, in the queue's worktree: its packages (bun install), then the gate's tests or all of them
// (bun run verify, which also writes the debt report), or only what failed; then the debt compared with main's report,
// on the measures that must not rise (the setting `debtMeasures`, else every one). Without a debt report in the
// settings, no debt is compared.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stopTree } from "../lib/processes/tree";
import { rose } from "../lib/tools/debt-totals";
import { STARTING, WAITING } from "../lib/verify/lock";
import { redQuickFiles } from "../lib/verify/quick";
import { isQuickJob, redJobs } from "../lib/verify/said";
import { asleep } from "./asleep";
import { mainFolder } from "./git";
import { queueSettings } from "./settings";

// red: the red files, the quick ones among them when the output names them; quick: the quick job red, its files unnamed.
export type Verdict = { green: boolean; red: string[]; quick: boolean; debt: string[]; output: string };

// A round of tests is stopped when it falls silent, not when it is slow: no test file ends for SILENCE_MS (CircleCI's
// no_output_timeout). Every test took 90 minutes on a loaded machine and was cut at 725 then 817 files of 832, though it
// went on (15/11/2026); a fixed total could not tell that from a stuck test (a browser that never closes). The slowest
// file seen green took 1 172 s, red 1 818 s (the queue's logs, 11/2026); the end of a pass runs the red files alone,
// one by one, so the silence there lasts a whole file.
const SILENCE_MS = 45 * 60_000;
// A net only: a run that prints for ever must not hold the queue for ever.
const TOTAL_MS = 4 * 60 * 60_000;
// What prints no file line (the packages, the debt) has this total only.
const PLAIN_MS = 45 * 60_000;
// The PC's sleep file only says that the PC sleeps now: the total reads it this often, to leave out the time asleep.
const SLEEP_TICK_MS = 250;

export type Limits = { total: number; silence?: number };
const TESTS: Limits = { total: TOTAL_MS, silence: SILENCE_MS };

type Child = { pid: number; stdout: ReadableStream<Uint8Array>; stderr: ReadableStream<Uint8Array>; exited: Promise<number> };

// A file that ended, green, failed once, unstable or red (../verify/pool.ts).
const FILE_ENDED = /^[✓…~✗] \S.* · [\d.]+ s/m;

// A limit on the time awake only: the PC's sleep suspends the check, not the runner, so the time asleep does not count,
// whatever the number and the length of the sleeps. `slept`: the time asleep since `armed`, read at each tick (`read`:
// the last one).
function awakeLimit(ms: number, stop: () => void) {
	let total: ReturnType<typeof setTimeout> | undefined;
	let ticker: ReturnType<typeof setInterval> | undefined;
	let armed = 0;
	let read = 0;
	let slept = 0;
	const tick = () => {
		const now = Date.now();
		const sleeping = asleep();
		if (sleeping) slept += now - read;
		read = now;
		return sleeping;
	};
	// At its end, the limit is armed again for the time awake it has left; asleep, that time does not run, so it is read
	// again one tick later at the soonest, not in a loop.
	const due = () => {
		const sleeping = tick();
		const left = ms - (Date.now() - armed - slept);
		if (left > 0) total = setTimeout(due, sleeping ? Math.max(left, SLEEP_TICK_MS) : left);
		else stop();
	};
	const disarm = () => {
		clearTimeout(total);
		clearInterval(ticker);
	};
	const arm = () => {
		disarm();
		armed = read = Date.now();
		slept = 0;
		ticker = setInterval(tick, SLEEP_TICK_MS);
		total = setTimeout(due, ms);
	};
	return { arm, disarm };
}

// Its output, once it exits, or is stopped after `total` ms awake, or `silence` ms without a file ending, or when `signal`
// aborts. The wait for another full check on the machine (../verify/lock.ts) does not count: behind the checks of three
// other sessions, a round would stop before testing.
export async function limited(child: Child, limits: Limits, signal?: AbortSignal): Promise<{ ok: boolean; output: string }> {
	const stop = () => void stopTree(child.pid);
	signal?.addEventListener("abort", stop);
	if (signal?.aborted) stop();
	const total = awakeLimit(limits.total, stop);
	let silence: ReturnType<typeof setTimeout> | undefined;
	const arm = () => {
		total.arm();
		armSilence();
	};
	// The PC's sleep suspends the check, not the runner: silent while asleep, it is not stuck, and the wake resumes it.
	const silent = () => (asleep() ? armSilence() : stop());
	const armSilence = () => {
		clearTimeout(silence);
		if (limits.silence !== undefined) silence = setTimeout(silent, limits.silence);
	};
	const disarm = () => {
		total.disarm();
		clearTimeout(silence);
	};
	arm();
	let out = "";
	let tail = "";
	const decoder = new TextDecoder();
	const reading = child.stdout.pipeTo(
		new WritableStream({
			write(chunk) {
				const before = out;
				const text = decoder.decode(chunk, { stream: true });
				out += text;
				if (out.includes(WAITING) && !before.includes(WAITING)) disarm();
				if (out.includes(STARTING) && !before.includes(STARTING)) arm();
				// Complete lines only: a file line cut between two chunks counts once it is whole.
				const lines = (tail + text).split("\n");
				tail = lines.pop() ?? "";
				if (lines.some((each) => FILE_ENDED.test(each))) armSilence();
			},
		}),
	);
	const [err, code] = await Promise.all([new Response(child.stderr).text(), child.exited, reading]);
	disarm();
	return { ok: code === 0, output: `${out}${err}` };
}

// What the queue runs gets the variables of the setting `env`: Sonar's check then takes the machine's lock and says
// where it is (SONAR_VERIFY_REPORT=1, its tools/verify/report.ts).
const spawn = (path: string, command: readonly string[], limits: Limits = { total: PLAIN_MS }) =>
	limited(Bun.spawn([...command], { cwd: path, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...queueSettings().env } }), limits);
// `{main}` in a command: the repository's main folder, where the runner runs. The check that judges a branch is main's,
// run on the candidate's files: a branch that changes it cannot make itself pass.
const fromMain = (word: string) => word.replaceAll("{main}", mainFolder(queueSettings().repo));

// The measures of the candidate's debt report above main's; none without a report in the settings. The report may be
// absent (a repository whose git does not track it): tests that ended without writing it get it measured again
// (partialCheck); tests cut before their end name no debt, so the round sees a failure that names nothing and lands nothing.
const debtRose = (path: string, mainReport: string, ended: boolean) => {
	const file = queueSettings().debtReport;
	if (!file) return [];
	const report = join(path, file);
	if (existsSync(report)) return rose(mainReport, readFileSync(report, "utf8"), queueSettings().debtMeasures);
	return ended ? ["no debt report"] : [];
};

// The red files a run names, the quick ones read in the quick job's run alone; `quick`: the quick job red without its
// files named.
function redFiles(output: string): { red: string[]; quick: boolean } {
	const red = redJobs(output);
	const quick = red.some(isQuickJob) ? redQuickFiles(output) : [];
	return { red: [...red.filter((name) => !isQuickJob(name)), ...quick], quick: red.some(isQuickJob) && !quick.length };
}

// All the tests, or with `base` only the gate's (../verify/gate.ts), then the debt report. The commands are the
// settings' (./settings.ts).
export async function fullCheck(path: string, mainReport: string, base?: string): Promise<Verdict> {
	const settings = queueSettings();
	const install = await spawn(path, settings.install);
	if (!install.ok) return { green: false, red: [], quick: false, debt: [], output: install.output };
	const command = base ? settings.gate.map((word) => fromMain(word).replaceAll("{base}", base)) : settings.full;
	const tests = await spawn(path, command, TESTS);
	const { red, quick } = redFiles(tests.output);
	// The tests ended when they passed or named what failed; cut, they name nothing.
	const debt = debtRose(path, mainReport, tests.ok || red.length > 0 || quick);
	return {
		green: tests.ok && !debt.length,
		red,
		quick,
		debt,
		output: tests.output,
	};
}

// Only what failed: the red files, quick ones included, every quick test if the quick job was red without naming its
// files (the setting `quickAgain` in place of `{files}`; without it, not run again), the debt report if it rose (measured
// again by the setting `debt`; without it, read again as it is).
export async function partialCheck(path: string, failed: Verdict, mainReport: string): Promise<Verdict> {
	const settings = queueSettings();
	const install = await spawn(path, settings.install);
	if (!install.ok) return { ...failed, output: install.output };
	const again = (files: readonly string[]) =>
		spawn(
			path,
			settings.again.flatMap((word) => (word === "{files}" ? files : [fromMain(word)])),
			TESTS,
		);
	// A red test that a later branch brings is not in an earlier half of the batch: it cannot fail there. Run, the missing
	// file failed, and halving set the first branch aside (30/10/2026: tests/page/board-steady.page.ts, from the sixth).
	const present = failed.red.filter((file) => existsSync(join(path, file)));
	// The quick job red without `quickAgain`: not run again, it stays red.
	const quickRun = failed.quick ? (settings.quickAgain ? again(settings.quickAgain) : { ok: false, output: "" }) : null;
	const runs = await Promise.all([present.length ? again(present) : null, quickRun]);
	const measure = async () => settings.debt && (await spawn(path, settings.debt.map(fromMain)));
	const debt = failed.debt.length ? (await measure(), debtRose(path, mainReport, true)) : [];
	const testsOk = runs.every((each) => each?.ok ?? true);
	// The files still red, when the run names them, quick ones included: those that passed accuse a withdrawn branch
	// (./behind.ts). The quick job red without its files named keeps every one run.
	const named = redFiles(runs[0]?.output ?? "");
	const still = named.quick ? [] : named.red.filter((file) => present.includes(file));
	return {
		green: testsOk && !debt.length,
		red: testsOk ? [] : still.length ? still : present,
		quick: failed.quick && !testsOk,
		debt,
		output: runs.map((each) => each?.output ?? "").join("\n"),
	};
}
