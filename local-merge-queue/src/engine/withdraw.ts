// The branch that made main red, withdrawn alone: its own commits, from the head before it to its own, reverted on top of
// main in the queue's worktree, as one commit (the debt report kept as main has it: the next gate measures it again).
// The failed checks run again there, then main moves forward to it (./forward.ts). Its session and the main session are
// told of the checks green without it, which accuse it; those still red accuse another branch (./behind.ts). A revert that
// conflicts (a branch after it leans on it), or every failed check still red without it, withdraw nothing: main stays as
// it is, and a human decides.

import { resetTo } from "./candidate";
import type { Verdict } from "./checks";
import { forward } from "./forward";
import { baseBranch } from "../lib/tools/git";
import { git, lines } from "./git";
import { messages } from "./i18n-messages";
import { type Checks, failures, type Step, type Tell } from "./round";
import { queueSettings } from "./settings";
import type { Landed } from "./uncovered";

// One commit on top of the worktree's that reverts the branch's commits; false, with the files in conflict, when it does
// not apply. Reverted one commit at a time, newest first, then joined.
export function revertBranch(path: string, branch: Landed, message: string): { ok: true } | { ok: false; files: string[] } {
	const before = git(path, ["rev-parse", "HEAD"]).out;
	const debt = queueSettings().debtReport;
	let run = git(path, ["revert", "--no-edit", `${branch.from}..${branch.head}`]);
	while (!run.ok) {
		const files = lines(git(path, ["diff", "--name-only", "--diff-filter=U"]).out);
		if (!debt || !files.length || files.some((file) => file !== debt)) {
			resetTo(path, before);
			return { ok: false, files: files.length ? files : [run.out.split("\n").find((line) => /^(error|fatal):/.test(line)) ?? "revert failed"] };
		}
		git(path, ["checkout", "--ours", "--", debt]);
		git(path, ["add", debt]);
		const empty = git(path, ["diff", "--cached", "--quiet"]).ok;
		run = git(path, ["-c", "core.editor=true", "revert", empty ? "--skip" : "--continue"]);
	}
	git(path, ["reset", "--soft", before]);
	git(path, ["commit", "--no-verify", "-m", message]);
	return { ok: true };
}

// withdrawn: main's new head, and `still` the failed checks it left red, that accuse another branch. halted: why the queue
// cannot withdraw it alone. unsettled: main did not move (./forward.ts).
export type Withdrawal = { kind: "withdrawn"; head: string; still?: Verdict } | { kind: "halted"; why: string } | { kind: "unsettled"; why: string };

export async function withdraw(repo: string, path: string, branch: Landed, failed: Verdict, checks: Checks, tell: Tell, step: Step): Promise<Withdrawal> {
	step("withdraw", [branch.branch]);
	const main = baseBranch(repo);
	const from = git(repo, ["rev-parse", main]).out;
	resetTo(path, from);
	const reverted = revertBranch(path, branch, messages.revertCommit(branch.branch));
	if (!reverted.ok) return { kind: "halted", why: messages.revertConflict(branch.branch, reverted.files) };
	const again = await checks.again(path, failed);
	const still: Verdict = again.green
		? { ...failed, red: [], quick: false, debt: [] }
		: { ...failed, red: again.red, quick: again.quick, debt: again.debt.length ? failed.debt : [] };
	// Only the checks green without it accuse it: one red still, unstable or main's own, must not withdraw it.
	const accused: Verdict = {
		...failed,
		red: failed.red.filter((file) => !still.red.includes(file)),
		quick: failed.quick && !still.quick,
		debt: still.debt.length ? [] : failed.debt,
	};
	if (!accused.red.length && !accused.quick && !accused.debt.length) return { kind: "halted", why: messages.stillRed(branch.branch, failures(failed)) };
	const head = git(path, ["rev-parse", "HEAD"]).out;
	const moved = forward(repo, head);
	if (moved.stop) return { kind: "unsettled", why: moved.stop };
	const said = failures(accused);
	await Promise.all([
		tell(branch.branch, messages.withdrawn(branch.branch, said, failed.output.slice(-3000)), branch.by),
		tell(main, messages.mainWithdrawn(from.slice(0, 7), head.slice(0, 7), branch.branch, said)),
		...(moved.notSent ? [tell(main, messages.notSent(moved.notSent))] : []),
	]);
	return { kind: "withdrawn", head, ...(again.green ? {} : { still }) };
}
