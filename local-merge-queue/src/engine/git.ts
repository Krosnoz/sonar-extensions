// Git for the merge queue: a command in a folder, and the repository's main folder (the first worktree git lists).

import { git as runGit } from "../lib/git/run";
import { listedWorktrees } from "../lib/git/worktrees";

export function git(cwd: string, args: readonly string[]): { ok: boolean; out: string } {
	const run = runGit(cwd, args);
	return { ok: run.ok, out: `${run.out}${run.err}`.trim() };
}

export const lines = (text: string): string[] =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);

export const mainFolder = (repo: string): string => listedWorktrees(repo).worktrees[0]?.path ?? repo;
