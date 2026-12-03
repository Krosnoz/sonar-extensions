// The merge queue lands the commit a branch was put in the queue at (src/engine/entries.ts#enqueue), not a commit that
// came on the branch afterwards: no one checked that one. Put in the queue again, from the branch's folder as the merge
// command and `bun run queue <branch>` do, the branch lands its new commit at the next round.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueWorktree } from "../src/engine/candidate";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, waiting } from "../src/engine/entries";
import { type Checks, round } from "../src/engine/round";
import { saveUncovered } from "../src/engine/uncovered";

const report = `## Totals\n\n| Measure | Value |\n| --- | --- |\n| Type errors | 0 |\n| Lint warnings | 10 |\n`;
const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };
const checks: Checks = { gate: async () => green, full: async () => green, again: async () => green };

// `enqueue` as run from `folder`, the branch's worktree.
function enqueueFrom(folder: string, branch: string): void {
	const before = process.cwd();
	process.chdir(folder);
	try {
		enqueue(branch);
	} finally {
		process.chdir(before);
	}
}

test("a commit that came after the branch was put in the queue lands only once the branch is put there again", async () => {
	for (const entry of waiting()) leave(entry);
	saveUncovered({ landings: [], halted: null });
	const repo = mkdtempSync(join(tmpdir(), "sonar-queue-"));
	const run = (args: string[], cwd = repo) => {
		const done = Bun.spawnSync(["git", ...args], { cwd });
		if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
		return done.stdout.toString().trim();
	};
	run(["init", "-q", "-b", "main"]);
	run(["config", "user.email", "queue@test"]);
	run(["config", "user.name", "Queue"]);
	mkdirSync(join(repo, "docs"));
	writeFileSync(join(repo, "a.txt"), "one\n");
	writeFileSync(join(repo, "docs", "debt.md"), report);
	run(["add", "-A"]);
	run(["commit", "-q", "-m", "start"]);
	const tree = `${repo}-b`;
	run(["worktree", "add", "-q", "-b", "feat/b", tree, "main"]);
	writeFileSync(join(tree, "b.txt"), "b\n");
	run(["add", "-A"], tree);
	run(["commit", "-q", "-m", "feat/b: checked"], tree);
	enqueueFrom(tree, "feat/b");
	// A commit after the branch was handed to the queue.
	writeFileSync(join(tree, "b.txt"), "b, unchecked\n");
	run(["commit", "-q", "-am", "feat/b: unchecked"], tree);

	expect((await round(repo, queueWorktree(repo), waiting(), checks, async () => {})).landed).toEqual(["feat/b"]);
	expect(run(["log", "--format=%s", "main"]).split("\n")).toEqual(["feat/b: checked", "start"]);

	enqueueFrom(tree, "feat/b");
	expect((await round(repo, queueWorktree(repo), waiting(), checks, async () => {})).landed).toEqual(["feat/b"]);
	expect(run(["show", "main:b.txt"])).toBe("b, unchecked");
}, 60_000);
