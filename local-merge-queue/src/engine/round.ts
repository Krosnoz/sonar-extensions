// One round of the merge queue: the waiting branches, oldest first, checked together on top of main, with one short
// gate (the tests their changes call for, ../verify/gate.ts). Green, or red once and green with the failed checks alone,
// they land at once: main moves forward to the candidate (./forward.ts), and every test runs later on main
// (./behind.ts). Red, the culprit is found by halving, with the failed checks alone: on the first half of the branches,
// then on the half of that half… It is set aside and its session told; the others land when they pass the failed checks
// and the debt without it, else wait for the next round. A test that failed in a pass on main before, and still fails
// alone on main without them, accuses none of them. main's remote branch (GitHub's) is followed before a round and after
// a landing (./upstream.ts).

import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testChanges } from "../lib/git/test-guard";
import { build, type Built } from "./candidate";
import type { Verdict } from "./checks";
import { type Entry, leave, queueDir } from "./entries";
import { forward } from "./forward";
import { baseBranch } from "../lib/tools/git";
import { git, lines, mainFolder } from "./git";
import { saidText, unsaidText } from "./i18n-guard";
import { messages } from "./i18n-messages";
import { knownRed } from "./known-red";
import { afterLanding } from "./landed-step";
import { queueSettings } from "./settings";
import { branchTestChanges, unsaid } from "./test-guard";
import { noteLanding } from "./uncovered";
import { followRemote } from "./upstream";

// More branches at once land more for one run, but a red batch then needs more halvings.
export const BATCH = 6;
// Full runs kept: about a week of rounds, a few hundred kilobytes each.
const KEPT_RUNS = 200;

// gate: the candidate's gate on top of `base`; full: every test (the pass behind, on main); again: what failed, alone.
export type Checks = {
	gate: (path: string, base: string) => Promise<Verdict>;
	full: (path: string) => Promise<Verdict>;
	again: (path: string, failed: Verdict) => Promise<Verdict>;
};
// To the session of a branch, or of the main folder (branch "main"); `by`: the session that put the branch in the queue.
export type Tell = (branch: string, text: string, by?: string) => Promise<void>;
// unsettled: why nothing landed nor was set aside, for the log; the branches wait for the next round. mainRed: main
// fails the batch's failed checks without its branches. weakened: those set aside for a test weakened without a word.
export type Outcome = { landed: string[]; setAside: string[]; unsettled: string; mainRed?: boolean; weakened?: string[] };
// Where the queue is, for the machine view (./state.ts): a round's batch at each phase, while halving the half under
// test; the pass behind (./behind.ts) with the branches of the landings it covers, the ones under test while halving.
type Phase = "build" | "verify" | "again" | "halving" | "land" | "behind" | "behind-again" | "behind-halving" | "withdraw";
export type Step = (phase: Phase, batch: readonly string[]) => void;
// The round's candidate with these branches, in its worktree.
type Candidate = (branches: readonly string[]) => Built;

export const failures = (verdict: Verdict): string =>
	[...verdict.red.map(messages.red), ...(verdict.quick ? [messages.quickRed] : []), ...verdict.debt.map(messages.debtRose)].join("\n");

// `unstable`: what failed in the gate and passed alone, for the sessions told; `known`: it failed alone too, but had failed
// in a pass on main before.
async function land(
	repo: string,
	path: string,
	built: Built,
	entries: readonly Entry[],
	tell: Tell,
	minutes: string,
	unstable: string,
	known: boolean,
): Promise<Omit<Outcome, "setAside">> {
	// The gate wrote the candidate's debt report: it lands with it, when the settings say so.
	const { debtReport, debtCommit } = queueSettings();
	if (debtReport && debtCommit && git(path, ["status", "--porcelain", debtReport]).out) {
		git(path, ["add", debtReport]);
		git(path, ["commit", "--no-verify", "-m", messages.debtCommit]);
	}
	const head = git(path, ["rev-parse", "HEAD"]).out;
	// Not moved: the next round builds again.
	const moved = forward(repo, head);
	if (moved.stop) return { landed: [], unsettled: moved.stop };
	const landed = entries.filter((each) => built.applied.includes(each.branch));
	// Put in the queue again during the gate without a new commit (an agent that queues twice, the server after a restart):
	// it landed, nothing waits for another gate. Handed again at a commit, that commit, not the branch's tip: a later commit
	// never handed to the queue does not wait.
	const tipOf = (branch: string) => built.heads.find((each) => each.branch === branch)?.tip;
	for (const entry of landed) leave(entry, (now) => (now.head ?? git(repo, ["rev-parse", entry.branch]).out) === tipOf(entry.branch));
	const branches = built.heads.map(({ branch, head: at }) => {
		const by = landed.find((entry) => entry.branch === branch)?.by;
		return { branch, head: at, ...(by ? { by } : {}) };
	});
	noteLanding({ base: built.base, head, at: new Date().toISOString(), branches });
	const changed = lines(git(mainFolder(repo), ["diff", "--name-only", `${built.base}..${head}`]).out);
	// The changes to the tests the branches said, with their reasons: the main session tells the user.
	const said = saidText(await testChanges(path, built.base, head, queueSettings().guard));
	await Promise.all([
		...landed.map((entry) =>
			tell(entry.branch, `${messages.landed(entry.branch, head.slice(0, 7), built.applied.length - 1, minutes, unstable, known)}${said}`, entry.by),
		),
		tell(baseBranch(repo), `${messages.mainMoved(built.base.slice(0, 7), head.slice(0, 7), built.applied, changed, unstable, known)}${said}`),
		...(moved.notSent ? [tell(baseBranch(repo), messages.notSent(moved.notSent))] : []),
	]);
	// Blocks nothing: main has moved.
	const after = queueSettings().landed;
	if (after) await afterLanding(path, after, { repo: mainFolder(repo), base: built.base, head, landed: branches });
	return { landed: built.applied, unsettled: "" };
}

// A gate's or a full run's whole output, in ~/.sonar/queue/runs, green or red: a file that failed once and passed alone
// says why only there, and the log keeps only a red round's end.
export function keep(applied: readonly string[], output: string): void {
	const dir = join(queueDir(), "runs");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, `${new Date().toISOString().replaceAll(":", "-")}.log`), `${applied.join(", ")}\n\n${output}`);
	for (const old of readdirSync(dir).toSorted().slice(0, -KEPT_RUNS)) rmSync(join(dir, old), { force: true });
}

function setAside(entry: Entry | undefined, reason: string, tell: Tell): Promise<void> {
	if (!entry) return Promise.resolve();
	leave(entry);
	return tell(entry.branch, messages.setAside(entry.branch, reason), entry.by);
}

// The first branch with which the batch fails, `high` branches failing and `low - 1` passing.
async function culprit(
	candidate: Candidate,
	path: string,
	applied: readonly string[],
	checks: Checks,
	failed: Verdict,
	step: Step,
	low: number,
	high: number,
): Promise<string> {
	if (low >= high) return applied[low - 1] ?? "";
	const middle = Math.floor((low + high) / 2);
	step("halving", applied.slice(0, middle));
	candidate(applied.slice(0, middle));
	const green = (await checks.again(path, failed)).green;
	return culprit(candidate, path, applied, checks, failed, step, green ? middle + 1 : low, green ? high : middle);
}

// A branch that weakens a test without saying it (./test-guard.ts) is set aside before the candidate is built: the door
// refused it, but the branch may have moved since. The others go on.
export async function round(repo: string, path: string, waiting: readonly Entry[], checks: Checks, tell: Tell, step: Step = () => {}): Promise<Outcome> {
	const guarded = await Promise.all(
		waiting.slice(0, BATCH).map(async (entry) => ({ entry, changes: unsaid(await branchTestChanges(repo, entry.head ?? entry.branch)) })),
	);
	const weakened = guarded.filter(({ changes }) => changes.length);
	if (!weakened.length) return checkedRound(repo, path, waiting, checks, tell, step);
	await Promise.all(weakened.map(({ entry, changes }) => setAside(entry, unsaidText(changes), tell)));
	const names = weakened.map(({ entry }) => entry.branch);
	const rest = waiting.filter((entry) => !names.includes(entry.branch));
	const outcome = rest.length ? await checkedRound(repo, path, rest, checks, tell, step) : { landed: [], setAside: [], unsettled: "" };
	return { ...outcome, setAside: [...names, ...outcome.setAside], weakened: names };
}

async function checkedRound(repo: string, path: string, waiting: readonly Entry[], checks: Checks, tell: Tell, step: Step): Promise<Outcome> {
	// A pull request merged on GitHub comes into main first; a landing not sent there yet goes now.
	const remote = followRemote(mainFolder(repo)).stop;
	if (remote) return { landed: [], setAside: [], unsettled: remote };
	const entries = waiting.slice(0, BATCH);
	const entryOf = (branch: string) => entries.find((entry) => entry.branch === branch);
	// Each branch as it was put in the queue, the same in every candidate of this round, whatever comes on it meanwhile.
	const pins = new Map(entries.flatMap((entry) => (entry.head ? [[entry.branch, entry.head] as const] : [])));
	const candidate: Candidate = (branches) => build(repo, path, branches, pins);
	step(
		"build",
		entries.map((entry) => entry.branch),
	);
	const built = candidate(entries.map((entry) => entry.branch));
	await Promise.all(built.conflicts.map((conflict) => setAside(entryOf(conflict.branch), messages.conflict(conflict.files), tell)));
	const conflicted = built.conflicts.map((conflict) => conflict.branch);
	if (!built.applied.length) return { landed: [], setAside: conflicted, unsettled: "" };
	step("verify", built.applied);
	const started = performance.now();
	const landing = async (unstable = "", known = false, batch = built) => {
		step("land", batch.applied);
		const minutes = ((performance.now() - started) / 60_000).toFixed(0);
		return { ...(await land(repo, path, batch, entries, tell, minutes, unstable, known)), setAside: conflicted };
	};
	const verdict = await checks.gate(path, built.base);
	keep(built.applied, verdict.output);
	if (verdict.green) return landing();
	// Nothing named to check again (install failed, run stopped): no culprit to look for.
	if (!verdict.red.length && !verdict.quick && !verdict.debt.length)
		return { landed: [], setAside: conflicted, unsettled: `The gate failed without naming a test:\n${verdict.output.slice(-2000)}` };
	// A failure that does not show again with the failed checks alone names no culprit: the batch lands, and the full pass
	// behind it runs every test again on main (./behind.ts). Another gate would cost its branches a quarter of an hour.
	step("again", built.applied);
	if ((await checks.again(path, verdict)).green) return landing(failures(verdict));
	// A test that failed in a pass on main before (./past-passes.ts) accuses none of these branches, as in the pass behind:
	// red whatever the branches, the halving set the first one aside (30/10/2026: tests/host-priority.test.ts, red in 4 of
	// the 5 passes kept). The batch lands; the pass behind runs it again on main. Green alone on main without the
	// branches, one of them broke it: it accuses (./known-red.ts).
	const before = await knownRed(repo, path, checks.again, verdict, built.base, () => step("again", []));
	const accusing: Verdict = { ...verdict, red: verdict.red.filter((file) => !before.has(file)) };
	if (!accusing.red.length && !accusing.quick && !accusing.debt.length) return landing(failures(verdict), true);
	const found = await culprit(candidate, path, built.applied, checks, accusing, step, 1, built.applied.length);
	// Named first, the branch may carry only main's own failure: a landing whose pass behind has not run yet broke these
	// tests (30/10/2026: three page tests red on main after a landing; nothing landed, so the pass behind never came, and
	// each round set its first branch aside). Red on main alone too, they accuse none: the pass behind runs first.
	if (found === built.applied[0] && (await redOnMain(repo, path, checks, accusing, step)))
		return { landed: [], setAside: conflicted, unsettled: `main fails without these branches:\n${failures(accusing)}`, mainRed: true };
	await setAside(entryOf(found), messages.culprit(failures(accusing), verdict.output.slice(-3000)), tell);
	const aside = [...conflicted, found];
	const rest = await withoutCulprit(candidate, path, built.applied, found, checks, accusing, step);
	if (!rest) return { landed: [], setAside: aside, unsettled: "" };
	return { ...(await landing(failures(accusing), false, rest)), setAside: aside };
}

// The batch without its culprit, when it passes the failed checks; else nothing lands, and the next round runs its gate
// again. Its other tests passed at the gate with the culprit in: another gate would cost them 10 to 60 minutes. A test
// that the culprit's absence breaks fails in the pass behind, which withdraws a branch (./behind.ts).
async function withoutCulprit(
	candidate: Candidate,
	path: string,
	applied: readonly string[],
	found: string,
	checks: Checks,
	failed: Verdict,
	step: Step,
): Promise<Built | undefined> {
	const rest = applied.filter((branch) => branch !== found);
	if (!rest.length) return undefined;
	step("again", rest);
	const rebuilt = candidate(rest);
	if (rebuilt.conflicts.length) return undefined;
	// The debt measured again on the rest, whether or not it rose at the gate: the culprit may have lowered what another
	// branch raised, and the worktree's report, kept as main's once the rest lands, would be the gate's, culprit included.
	const debt = failed.debt.length || !queueSettings().debtReport ? failed.debt : ["measured again without the culprit"];
	return (await checks.again(path, { ...failed, debt })).green ? rebuilt : undefined;
}

async function redOnMain(repo: string, path: string, checks: Checks, failed: Verdict, step: Step): Promise<boolean> {
	step("halving", []);
	build(repo, path, []);
	return !(await checks.again(path, failed)).green;
}
