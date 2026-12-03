// What keeps a branch out of the merge queue (`bun run queue <branch>`), if anything; then a test it weakens without
// saying it (./test-guard.ts).

import { listedWorktrees } from "../lib/git/worktrees";
import { baseBranch } from "../lib/tools/git";
import { machineOf } from "./elsewhere";
import { git } from "./git";
import { unsaidText } from "./i18n-guard";
import { branchTestChanges, unsaid } from "./test-guard";

// A branch already landed, its commits replayed on main under other ids, brings nothing: queued again, it made the
// queue run a round for nothing, and stop its full pass (20/10/2026). A branch withdrawn by a revert, then put back,
// still brings its changes, though `git cherry` finds its patch in main.
const bringsNothing = (repo: string, main: string, branch: string): boolean => {
	const merged = git(repo, ["merge-tree", "--write-tree", main, branch]);
	return merged.ok && merged.out.split("\n")[0] === git(repo, ["rev-parse", `${main}^{tree}`]).out;
};

// The queue replays a branch's commits with `git cherry-pick --empty=drop`, which git has since 2.45: with an older
// git, every branch was set aside. `said`: what `git --version` says.
export function gitTooOld(said: string): string {
	const [major = 0, minor = 0] = (/(\d+)\.(\d+)/.exec(said)?.slice(1) ?? []).map(Number);
	return major > 2 || (major === 2 && minor >= 45) ? "" : `The merge queue needs git 2.45 or later: this computer has "${said}".`;
}

export function refusal(repo: string, branch: string, home?: string): string {
	const machine = machineOf(repo, home);
	if (machine)
		return `The merges of this project run on ${machine} (its merge setting, in Sonar's Fusion screen): this PC's queue does not take ${branch}. After the user's yes to an ask, call announce_merge again with its mandate and ask: Sonar sends the branch to ${machine}.`;
	if (!git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).ok) return `No branch ${branch}.`;
	const main = baseBranch(repo);
	if (git(repo, ["rev-list", "--count", `${main}..${branch}`]).out === "0") return `${branch} has no commit that ${main} lacks.`;
	// Asked here, once git answered in this repository: the first step an older git cannot do follows.
	const old = gitTooOld(git(repo, ["--version"]).out);
	if (old) return old;
	if (bringsNothing(repo, main, branch)) return `${branch} brings nothing to ${main}: its changes are already there, landed under other commits.`;
	const folder = listedWorktrees(repo).worktrees.find((tree) => tree.branch === branch)?.path;
	if (folder && git(folder, ["status", "--porcelain"]).out) return `${folder} has uncommitted changes: commit them, they are not part of the branch.`;
	return "";
}

// A branch that weakens a test without saying it (./test-guard.ts), asked once the others pass: "" when none.
export async function weakenedRefusal(repo: string, branch: string): Promise<string> {
	const weakened = unsaid(await branchTestChanges(repo, branch));
	return weakened.length ? unsaidText(weakened) : "";
}
