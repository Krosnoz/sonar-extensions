// Copied from Sonar's packages/git/src/worktrees.ts: listedWorktreesAsync left out.
// The worktrees git lists for a repository, its main folder first. branch: null when detached. prunable: git marks a
// worktree whose folder or .git link is gone; a removal stopped halfway leaves one, where no git command works.

import { slashed } from "../processes/paths";
import { GIT_READ_MS, git } from "./run";

type ListedWorktree = { readonly path: string; readonly branch: string | null; readonly prunable: boolean };
type Listed = { readonly ok: boolean; readonly err: string; readonly worktrees: ListedWorktree[] };

const LIST = ["worktree", "list", "--porcelain"];

function listedFrom(run: { readonly ok: boolean; readonly out: string; readonly err: string }): Listed {
	const worktrees = run.out.split(/\r?\n\r?\n/).flatMap((block) => {
		const path = /^worktree (.+)$/m.exec(block)?.[1]?.trim();
		const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]?.trim() ?? null;
		return path ? [{ path: slashed(path), branch, prunable: /^prunable/m.test(block) }] : [];
	});
	return { ok: run.ok, err: run.err, worktrees };
}

// ok: false when git failed (err: what it said) or was too slow; the list is then empty.
export const listedWorktrees = (repo: string): Listed => listedFrom(git(repo, LIST, undefined, GIT_READ_MS));
