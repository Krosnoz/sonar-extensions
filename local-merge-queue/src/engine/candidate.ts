// A candidate for main, built in the queue's own worktree (~/.sonar/queue/worktree): main, then each branch's own
// commits in turn, replayed as they are (cherry-pick), so that main's history stays a straight line. A branch that
// conflicts with main or with a branch before it is set aside; the others go on. A conflict on the debt report alone
// (`debtReport` in the settings) is not one: the report is measured again on the candidate.

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { sameFolder } from "../lib/processes/paths";
import { queueDir } from "./entries";
import { baseBranch } from "../lib/tools/git";
import { git, lines } from "./git";
import { queueSettings } from "./settings";

// heads: the candidate's head after each branch applied, in order: what the pass behind main halves and withdraws. tip:
// the branch's own commit the round replayed, for an entry put in the queue again meanwhile (./entries.ts#leave).
export type Built = {
	base: string;
	head: string;
	applied: string[];
	heads: { branch: string; head: string; tip: string }[];
	conflicts: { branch: string; files: string[] }[];
};

// The repository a folder belongs to: the worktree is kept from one round to the next, only for this one.
const common = (cwd: string) => git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).out;

export function queueWorktree(repo: string): string {
	const path = join(queueDir(), "worktree");
	if (existsSync(join(path, ".git")) && sameFolder(common(path), common(repo))) return path;
	rmSync(path, { recursive: true, force: true });
	git(repo, ["worktree", "prune"]);
	const added = git(repo, ["worktree", "add", "--detach", path, baseBranch(repo)]);
	if (!added.ok) throw new Error(`Could not create the queue's worktree: ${added.out}`);
	return path;
}

// Replays one branch, at `tip`, on the candidate; false, with the files in conflict, when it does not apply.
function replay(path: string, base: string, tip: string): { ok: true } | { ok: false; files: string[] } {
	// Already in main (landed by hand meanwhile): nothing to replay.
	if (git(path, ["rev-list", "--count", `${base}..${tip}`]).out === "0") return { ok: true };
	const before = git(path, ["rev-parse", "HEAD"]).out;
	const debt = queueSettings().debtReport;
	// A commit already in the candidate (the same change) is dropped, not kept empty. A commit empty from the start
	// (git commit --allow-empty, carrying the branch's Test-change lines) is kept: without --allow-empty, cherry-pick
	// stops on it, and the round's guard reads these lines on the candidate.
	let run = git(path, ["cherry-pick", "--empty=drop", "--allow-empty", `${base}..${tip}`]);
	while (!run.ok) {
		const files = lines(git(path, ["diff", "--name-only", "--diff-filter=U"]).out);
		if (!debt || !files.length || files.some((file) => file !== debt)) {
			git(path, ["cherry-pick", "--abort"]);
			git(path, ["reset", "--hard", before]);
			// No file in conflict (a merge commit, which cherry-pick does not replay): git's error, not its first line,
			// which is often only "Auto-merging <file>".
			return { ok: false, files: files.length ? files : [run.out.split("\n").find((line) => /^(error|fatal):/.test(line)) ?? "cherry-pick failed"] };
		}
		// A report the candidate does not track (Sonar's own, ./main-debt.ts) stays out; else the branch's.
		if (git(path, ["cat-file", "-e", `HEAD:${debt}`]).ok) {
			git(path, ["checkout", "--theirs", debt]);
			git(path, ["add", debt]);
		} else git(path, ["rm", "-q", "--", debt]);
		const empty = git(path, ["diff", "--cached", "--quiet"]).ok;
		run = git(path, ["-c", "core.editor=true", "cherry-pick", empty ? "--skip" : "--continue"]);
	}
	return { ok: true };
}

// The worktree at `commit`, and nothing else. A run stopped half-way leaves a cherry-pick or a revert open and files
// changed: all go. A git it cut short leaves its lock, which made every round after it fail: the worktree is the
// runner's alone and the round before is over, so the lock is stale (actions/checkout removes it the same way).
export function resetTo(path: string, commit: string): void {
	rmSync(git(path, ["rev-parse", "--path-format=absolute", "--git-path", "index.lock"]).out, { force: true });
	git(path, ["cherry-pick", "--abort"]);
	git(path, ["revert", "--abort"]);
	git(path, ["reset", "--hard", commit]);
	git(path, ["clean", "-fd"]);
}

// `pins`: the commit each branch was put in the queue at (./entries.ts#enqueue), replayed instead of its tip.
export function build(repo: string, path: string, branches: readonly string[], pins: ReadonlyMap<string, string> = new Map()): Built {
	const base = git(repo, ["rev-parse", baseBranch(repo)]).out;
	resetTo(path, base);
	const applied: string[] = [];
	const heads: Built["heads"] = [];
	const conflicts: Built["conflicts"] = [];
	for (const branch of branches) {
		// Read once: a commit added during the replay is not the one said replayed. Pinned, the commit it was queued at.
		const tip = git(repo, ["rev-parse", pins.get(branch) ?? branch]).out;
		const result = replay(path, base, tip);
		if (result.ok) {
			applied.push(branch);
			heads.push({ branch, head: git(path, ["rev-parse", "HEAD"]).out, tip });
		} else conflicts.push({ branch, files: result.files });
	}
	return { base, head: git(path, ["rev-parse", "HEAD"]).out, applied, heads, conflicts };
}
