// The merge queue: an agent commits again on its branch and runs `bun run queue <branch>` while a round checks that
// branch (its gate lasts minutes). The queue answers that the branch waits, keeping its place (src/engine/entries.ts
// #enqueue). The round lands the branch as it was built, then leaves its entry: the new commit must still wait for a
// round, or be in main; it must not be lost.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueWorktree } from "../src/engine/candidate";
import type { Verdict } from "../src/engine/checks";
import { enqueue, keepSaid, leave, waiting } from "../src/engine/entries";
import { type Checks, round } from "../src/engine/round";
import { saveUncovered } from "../src/engine/uncovered";

const report = `## Totals\n\n| Measure | Value |\n| --- | --- |\n| Type errors | 0 |\n| Lint warnings | 10 |\n`;
const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };

test("a commit queued again while a round checks its branch is not lost", async () => {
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
	// The agent's worktree, on its branch, with one commit; then `bun run queue feat/b`.
	const tree = `${repo}-b`;
	run(["worktree", "add", "-q", "-b", "feat/b", tree, "main"]);
	writeFileSync(join(tree, "b.txt"), "b\n");
	run(["add", "-A"], tree);
	run(["commit", "-q", "-m", "feat/b: first"], tree);
	enqueue("feat/b");

	let answered = "";
	const checks: Checks = {
		// While the gate runs, the agent commits again and puts its branch in the queue.
		gate: async () => {
			writeFileSync(join(tree, "b.txt"), "b, second\n");
			run(["commit", "-q", "-am", "feat/b: second"], tree);
			answered = enqueue("feat/b").branch;
			return green;
		},
		full: async () => green,
		again: async () => green,
	};
	expect((await round(repo, queueWorktree(repo), waiting(), checks, async () => {})).landed).toEqual(["feat/b"]);
	expect(answered).toBe("feat/b");

	// "feat/b: second" is in main, or feat/b still waits for its next round.
	const inMain = run(["log", "--format=%s", "main"]).split("\n").includes("feat/b: second");
	expect({ inMain, waits: waiting().map((each) => each.branch) }).toEqual(inMain ? { inMain, waits: [] } : { inMain, waits: ["feat/b"] });
}, 60_000);

// The runner's late news (src/engine/late.ts) keep what they said in the entry, from a copy read before the agent put
// its branch in the queue again: written back, that copy must not erase the new request.
test("a commit queued again while the late news rewrite its entry is not lost", async () => {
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
	run(["commit", "-q", "-m", "feat/b: first"], tree);
	enqueue("feat/b");

	const checks: Checks = {
		// While the gate runs, the late news read the entry, the agent commits again and puts its branch in the queue,
		// then the late news write what they said.
		gate: async () => {
			const [read] = waiting();
			writeFileSync(join(tree, "b.txt"), "b, second\n");
			run(["commit", "-q", "-am", "feat/b: second"], tree);
			enqueue("feat/b");
			if (read) keepSaid(read, { again: Date.now() + 30 * 60_000 });
			return green;
		},
		full: async () => green,
		again: async () => green,
	};
	expect((await round(repo, queueWorktree(repo), waiting(), checks, async () => {})).landed).toEqual(["feat/b"]);

	const inMain = run(["log", "--format=%s", "main"]).split("\n").includes("feat/b: second");
	expect({ inMain, waits: waiting().map((each) => each.branch) }).toEqual(inMain ? { inMain, waits: [] } : { inMain, waits: ["feat/b"] });
}, 60_000);
