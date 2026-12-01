// The full pass behind the landings: a round lands after its short gate (./round.ts), and every test runs later on main's
// head, in the queue's worktree, once a night (dueBehind): the branches that come meanwhile wait for its end. Green, or red once and green
// with the failed checks alone, the landings are covered. Red, a test that already failed in a pass before these landings,
// and still fails alone on main before them, accuses none of their branches (./known-red.ts): the main session hears of
// it. Halving among the branches of every landing, in the order they came, finds the first one after which main fails
// the other failed checks, and withdraws it alone (./withdraw.ts). The checks still red without it have their own
// culprit among the branches after it: halving again there, on main without it, finds it, and it goes too, until none
// is red. When none fails them at first, the checks were unstable, or a commit from outside the queue came after the
// last landing: the main session hears of it, and the landings are covered. When a branch cannot be withdrawn (a revert
// that conflicts, every check still red), or a check stays red with no culprit after the branches withdrawn, the queue
// halts at main's head, naming them; the main session hears it, and the sessions of the waiting branches: nothing lands
// until main moves.

import { unstableJobs } from "../lib/verify/said";
import { resetTo } from "./candidate";
import type { Verdict } from "./checks";
import { waiting as waitingBranches } from "./entries";
import { baseBranch } from "../lib/tools/git";
import { git, lines } from "./git";
import { messages } from "./i18n-messages";
import { keepMainDebt } from "./main-debt";
import { knownRed } from "./known-red";
import { noteMissed } from "./missed";
import type { PassAhead } from "./eta";
import { notePass, passMinutes } from "./past-passes";
import { type Checks, failures, keep, type Step, type Tell } from "./round";
import { branchesOf, type Landed, type Landing, landedOf, landingsAfter, landingsWithout, saveUncovered, uncovered } from "./uncovered";
import { revertBranch, withdraw } from "./withdraw";

// The first `hour` ("HH:MM", the machine's time) after `from`.
export function nightAfter(from: Date, hour: string): Date {
	const [hours = 0, minutes = 0] = hour.split(":").map(Number);
	const night = new Date(from);
	night.setHours(hours, minutes, 0, 0);
	if (night <= from) night.setDate(night.getDate() + 1);
	return night;
}

// The pass runs once the hour (`mergeQueue.fullAt`) came after the oldest landing to cover, or `first` (main red without a
// round's branches). By day, every 8 landings or whenever the queue was empty, a pass of 60 to 100 minutes made the branches
// wait 3 h for gates of 7 minutes (05/11/2026).
export const dueBehind = (landings: readonly Landing[], now: Date, hour: string, first = false): boolean => {
	const oldest = landings[0];
	return oldest !== undefined && (first || now >= nightAfter(new Date(oldest.at), hour));
};

// The pass the next round waits for, on the clock `now`, with the pass's hour `hour` (./eta.ts).
export const passAhead = (now: Date, hour: string): PassAhead => ({ minutes: passMinutes(), due: dueBehind(uncovered().landings, now, hour) });

// line: for the runner's log. stop: the queue halted. settled: false when nothing was decided (the run named no test, main
// did not move): the runner counts it as a round that moved nothing.
export type Pass = { line: string; stop: boolean; settled: boolean };

const covered = (line: string): Pass => (saveUncovered({ landings: [], halted: null }), { line, stop: false, settled: true });
const named = (verdict: Verdict) => verdict.red.length > 0 || verdict.quick || verdict.debt.length > 0;

// The first branch after which main fails the failed checks, those before it passing; `high`: one known to fail,
// branches.length for main's head. branches.length when each passes them. Each branch `gone`, withdrawn from main
// already, is reverted there too: main no longer has it. A revert that does not apply leaves it in. `red`: the checks
// red at that branch's head, the last red run, kept for a halt (./missed.ts).
async function firstRed(
	path: string,
	branches: readonly Landed[],
	checks: Checks,
	failed: Verdict,
	step: Step,
	low: number,
	high: number,
	gone: readonly Landed[] = [],
	red: readonly string[] = [],
): Promise<{ at: number; red: readonly string[] }> {
	const middle = Math.floor((low + high) / 2);
	const branch = branches[middle];
	if (low >= high || !branch) return { at: low, red };
	step(
		"behind-halving",
		branches.slice(0, middle + 1).map((each) => each.branch),
	);
	resetTo(path, branch.head);
	for (const each of gone) revertBranch(path, each, messages.revertCommit(each.branch));
	const { green, red: redHere } = await checks.again(path, failed);
	return firstRed(path, branches, checks, failed, step, green ? middle + 1 : low, green ? high : middle, gone, green ? red : redHere);
}

// Each withdrawal leaves red the checks that do not accuse its branch: their own culprit came after it, found on main
// without it, and withdrawn too, until none is red (03/11/2026 at 08:11: each red test had its own branch; the queue
// withdrew one, then halted). One red without a culprit among them, or a withdrawal that cannot be done, halts the queue,
// the branches withdrawn named. `red`: the checks still red, for the past passes.
async function withdrawEach(
	repo: string,
	path: string,
	landings: readonly Landing[],
	branches: readonly Landed[],
	first: Landed,
	found: { at: number; red: readonly string[] },
	accusing: Verdict,
	checks: Checks,
	tell: Tell,
	step: Step,
): Promise<{ pass: Pass; red: readonly string[] }> {
	const gone: { branch: Landed; head: string }[] = [];
	// The landings after the first one withdrawn may lean on what went; those withdrawn since went too.
	const left = () => landingsWithout(landingsAfter(landings, first), new Set(gone.map((each) => each.branch.branch)));
	const said = () => `Withdrawn from main: ${gone.map((each) => `${each.branch.branch} (revert ${each.head.slice(0, 7)})`).join(", ")}`;
	const halted = async (why: string, failing: Verdict) => {
		const at = git(repo, ["rev-parse", baseBranch(repo)]).out;
		const pass = await halt(repo, gone.length ? left() : landings, at, why, failing, tell);
		return { pass: gone.length ? { ...pass, line: `${said()}.\n${pass.line}` } : pass, red: failing.red };
	};
	const already = (why: string) => (gone.length ? `${why}\n${messages.alreadyWithdrawn(gone.map((each) => each.branch.branch))}` : why);
	// `red`: the checks red at the culprit's head; `before`: they all passed right before it.
	const each = async (culprit: Landed, failing: Verdict, red: readonly string[], before: boolean): Promise<{ pass: Pass; red: readonly string[] }> => {
		const done = await withdraw(repo, path, culprit, failing, checks, tell, step);
		if (done.kind === "halted") {
			// It stays, but its gate missed them (./missed.ts). A test a later branch broke still passed at its head.
			if (before) noteMissed(repo, culprit, red);
			return halted(already(done.why), failing);
		}
		if (done.kind === "unsettled") {
			if (gone.length) saveUncovered({ landings: left(), halted: null });
			return { pass: { line: gone.length ? `${said()}.\n${done.why}` : done.why, stop: false, settled: false }, red: failing.red };
		}
		gone.push({ branch: culprit, head: done.head });
		// Green without it: its gate missed them (./missed.ts).
		noteMissed(
			repo,
			culprit,
			failing.red.filter((file) => !done.still?.red.includes(file)),
		);
		if (!done.still) {
			saveUncovered({ landings: left(), halted: null });
			return {
				pass: { line: `${said()}; ${branchesOf(left()).length} branch(es) left to cover.\n${failures(accusing)}`, stop: false, settled: true },
				red: [],
			};
		}
		const after = branches.slice(branches.indexOf(culprit) + 1);
		const withdrawn = gone.map((one) => one.branch);
		const next = await firstRed(path, after, checks, done.still, step, 0, after.length, withdrawn);
		const culpritAfter = after[next.at];
		if (!culpritAfter) return halted(messages.stillRed(withdrawn.map((one) => one.branch).join(", "), failures(done.still)), done.still);
		// Right before the first branch after it: main at its head without it, the tree of the branch before it.
		return each(culpritAfter, done.still, next.red, next.at > 0 || before);
	};
	// Nothing proves the first branch's base green: a commit from outside the queue may come after the last pass.
	return each(first, accusing, found.red, found.at > 0);
}

// The sessions whose branches wait hear it too: on 19/10/2026 at 00:48, three waited, and only the main session heard it.
// The checks still red stay with the halt: the runner runs them again on main before it keeps the halt (./runner.ts).
async function halt(repo: string, landings: readonly Landing[], head: string, why: string, failing: Verdict, tell: Tell): Promise<Pass> {
	saveUncovered({ landings, halted: { at: head, why, failed: { red: failing.red, quick: failing.quick, debt: failing.debt } } });
	const at = head.slice(0, 7);
	await Promise.all([
		tell(baseBranch(repo), messages.halted(at, why)),
		...waitingBranches().flatMap((entry) => (entry.by ? [tell(entry.branch, messages.heldBack(entry.branch, at, why), entry.by)] : [])),
	]);
	return { line: `Halted at ${at}: ${why}`, stop: true, settled: true };
}

// No branch fails the checks that failed twice on main's head. Nothing came after the last landing (its debt report
// aside): they passed at the third run, unstable. Else a commit from outside the queue: the main session hears of it.
// Neither halts the queue, which would hold every branch until someone moves main, often at night.
async function noneRed(repo: string, landings: readonly Landing[], head: string, failed: Verdict, tell: Tell): Promise<Pass> {
	const last = landings.at(-1)?.head ?? head;
	const outside = lines(git(repo, ["log", "--format=%h %s", `${last}..${head}`]).out);
	const count = `${landings.length} landing(s) covered`;
	if (!outside.length)
		return covered(`Full pass on ${head.slice(0, 7)} red twice, green after its last branch: red once, green alone. ${count}.\n${failures(failed)}`);
	await tell(baseBranch(repo), messages.outside(failures(failed), outside));
	return covered(
		`Full pass on ${head.slice(0, 7)} red, green after each branch: commits from outside the queue (${outside.join("; ")}). ${count}.\n${failures(failed)}`,
	);
}

// A test that failed in a pass before these landings (from `from` on), and still fails alone on `from`, accuses none of
// their branches (./known-red.ts); the main session hears of it. The run again held the known ones too, and one red makes
// it red (./checks.ts): alone, those that accuse may pass (31/10/2026: green after each branch, they had the queue accuse
// two commits from outside it). `why`: the landings are covered.
async function knownAside(repo: string, path: string, checks: Checks, verdict: Verdict, from: string, tell: Tell, again: () => void) {
	const before = await knownRed(repo, path, checks.again, verdict, from, again);
	const known = verdict.red.filter((file) => before.has(file));
	const accusing: Verdict = { ...verdict, red: verdict.red.filter((file) => !before.has(file)) };
	if (known.length) await tell(baseBranch(repo), messages.knownRed(known.map(messages.red).join("\n")));
	const aside = (why: string | null) => ({ known, accusing, why });
	if (!named(accusing)) return aside("red on tests that failed in a pass before these landings");
	if (!known.length) return aside(null);
	again();
	return aside((await checks.again(path, accusing)).green ? "red, the tests that accuse green alone" : null);
}

export async function behind(repo: string, path: string, checks: Checks, tell: Tell, step: Step = () => {}): Promise<Pass> {
	const { landings } = uncovered();
	const names = branchesOf(landings);
	const main = baseBranch(repo);
	const head = git(repo, ["rev-parse", main]).out;
	const at = head.slice(0, 7);
	const started = Date.now();
	resetTo(path, head);
	step("behind", names);
	const verdict = await checks.full(path);
	keep([`${main} ${at}`, ...names], verdict.output);
	// Measured on main's head, commits from outside the queue included: the next batch's reference.
	keepMainDebt(path);
	const unstable = unstableJobs(verdict.output);
	// What failed in this pass, for the next ones (./past-passes.ts).
	const noted = (pass: Pass, failed = [...verdict.red, ...unstable]): Pass => (notePass(head, failed, Math.round((Date.now() - started) / 6000) / 10), pass);
	if (verdict.green)
		return noted(
			covered(
				`Full pass on ${at} green: ${landings.length} landing(s) covered.${unstable.length ? ` Unstable (red once, green alone): ${unstable.join(", ")}.` : ""}`,
			),
		);
	if (!named(verdict)) return { line: `The full pass failed without naming a test:\n${verdict.output.slice(-2000)}`, stop: false, settled: false };
	step("behind-again", names);
	if ((await checks.again(path, verdict)).green)
		return noted(covered(`Full pass on ${at} red once, green with the failed checks alone: ${landings.length} landing(s) covered.\n${failures(verdict)}`));
	const branches = landedOf(landings);
	const { known, accusing, why } = await knownAside(repo, path, checks, verdict, branches[0]?.from ?? head, tell, () => step("behind-again", names));
	if (why) return noted(covered(`Full pass on ${at} ${why}: ${landings.length} landing(s) covered.\n${failures(verdict)}`));
	const found = await firstRed(path, branches, checks, accusing, step, 0, branches.length);
	const culprit = branches[found.at];
	if (!culprit) return noted(await noneRed(repo, landings, head, accusing, tell));
	// The branches before it passed the failed checks, and the rest of the run. The tests the branches withdrawn made red
	// are not main's: they went with them.
	const done = await withdrawEach(repo, path, landings, branches, culprit, found, accusing, checks, tell, step);
	return noted(done.pass, [...known, ...done.red, ...unstable]);
}
