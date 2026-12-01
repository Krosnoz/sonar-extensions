// main's debt for the merge queue (tools/queue/main-debt.ts): the report kept in the queue's folder once a batch landed,
// else the one main commits, else none; the totals that changed, for the runner's log. A branch from before
// docs/debt.md left git goes into the candidate without bringing it back.

import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, queueWorktree } from "../src/engine/candidate";
import { leave, queueDir, waiting } from "../src/engine/entries";
import { keepMainDebt, mainDebt } from "../src/engine/main-debt";
import { saveUncovered } from "../src/engine/uncovered";

const report = (warnings: number) => `## Totals\n\n| Measure | Value |\n| --- | --- |\n| Type errors | 0 |\n| Lint warnings | ${warnings} |\n`;

let repo = "";
const run = (args: string[], cwd = repo) => {
	const done = Bun.spawnSync(["git", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	rmSync(join(queueDir(), "main-debt.md"), { force: true });
	saveUncovered({ landings: [], halted: null });
	repo = mkdtempSync(join(tmpdir(), "sonar-queue-debt-"));
	run(["init", "-q", "-b", "main"]);
	run(["config", "user.email", "queue@test"]);
	run(["config", "user.name", "Queue"]);
	mkdirSync(join(repo, "docs"));
	writeFileSync(join(repo, "a.txt"), "one\n");
	writeFileSync(join(repo, "docs", "debt.md"), report(10));
	run(["add", "-A"]);
	run(["commit", "-q", "-m", "start"]);
}, 60_000);

test("main's report: the committed one until one is kept, then the kept one; the totals that changed", () => {
	expect(mainDebt(repo).trim()).toBe(report(10).trim());
	const tree = mkdtempSync(join(tmpdir(), "sonar-queue-tree-"));
	mkdirSync(join(tree, "docs"));
	writeFileSync(join(tree, "docs", "debt.md"), report(9));
	expect(keepMainDebt(tree)).toEqual(["Debt: Type errors — → 0", "Debt: Lint warnings — → 9"]);
	expect(mainDebt(repo)).toBe(report(9));
	writeFileSync(join(tree, "docs", "debt.md"), report(7));
	expect(keepMainDebt(tree)).toEqual(["Debt: Lint warnings 9 → 7"]);
	expect(keepMainDebt(tree)).toEqual([]);
}, 60_000);

test("neither kept nor committed: no reference", () => {
	run(["rm", "-q", "docs/debt.md"]);
	run(["commit", "-q", "-m", "report out of git"]);
	expect(mainDebt(repo)).toBe("");
}, 60_000);

test("a branch from before the report left git goes into the candidate without bringing it back", () => {
	run(["checkout", "-q", "-b", "feat/old"]);
	writeFileSync(join(repo, "b.txt"), "b\n");
	writeFileSync(join(repo, "docs", "debt.md"), report(11));
	run(["add", "-A"]);
	run(["commit", "-q", "-m", "feat/old: b.txt"]);
	run(["checkout", "-q", "main"]);
	run(["rm", "-q", "docs/debt.md"]);
	run(["commit", "-q", "-m", "report out of git"]);
	// The candidate alone (tools/queue/candidate.ts), where the report's conflict is settled: a whole round also follows
	// the remote and moves main, twice the git commands, and went past the time limit on a loaded machine.
	const path = queueWorktree(repo);
	expect(build(repo, path, ["feat/old"])).toMatchObject({ applied: ["feat/old"], conflicts: [] });
	expect(run(["ls-files"], path).split("\n")).toEqual(["a.txt", "b.txt"]);
}, 60_000);
