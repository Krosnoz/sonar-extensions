// A branch put in the queue again during its gate, without a new commit (src/engine/entries.ts#enqueue, #leave): the
// agent runs `bun run queue feat/b` again, or Sonar's server hands the merge to the queue again after a restart cut its
// merge command (apps/server/src/merges/clock.ts#mergeRound). The round lands feat/b. Nothing is left to land: the next
// round must not run a gate for it again, nor tell its session a second time that it landed, nor note a second landing
// for the pass behind.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueWorktree } from "../src/engine/candidate";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, waiting } from "../src/engine/entries";
import { type Checks, round } from "../src/engine/round";
import { saveUncovered, uncovered } from "../src/engine/uncovered";

const report = `## Totals\n\n| Measure | Value |\n| --- | --- |\n| Type errors | 0 |\n| Lint warnings | 10 |\n`;
const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };

test("a branch queued again during its gate with the same commit lands once, and is told once", async () => {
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
	enqueue("feat/b", "agent-b");

	const told: string[] = [];
	const tell = async (branch: string, text: string) => void told.push(`${branch}: ${text.slice(0, 40)}`);
	let gates = 0;
	const checks: Checks = {
		// During the gate, the branch is put in the queue again, its commit unchanged.
		gate: async () => {
			gates += 1;
			if (gates === 1) enqueue("feat/b", "agent-b");
			return green;
		},
		full: async () => green,
		again: async () => green,
	};
	const path = queueWorktree(repo);
	expect((await round(repo, path, waiting(), checks, tell)).landed).toEqual(["feat/b"]);
	// The runner goes on while branches wait: its next round.
	const next = waiting().length ? await round(repo, path, waiting(), checks, tell) : { landed: [] };
	expect({
		secondRoundLanded: next.landed,
		gates,
		toldB: told.filter((each) => each.startsWith("feat/b: ")).length,
		landingsNoted: uncovered().landings.length,
	}).toEqual({ secondRoundLanded: [], gates: 1, toldB: 1, landingsNoted: 1 });
}, 60_000);
