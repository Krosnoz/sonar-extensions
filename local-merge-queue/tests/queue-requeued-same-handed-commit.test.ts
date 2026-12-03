// A branch handed to the queue at a commit (SONAR_MERGE_HEAD, src/engine/entries.ts#enqueue), then a later commit on the
// branch that no one hands to the queue, then the same commit handed again during the gate (Sonar's server after a
// restart). The round lands the handed commit: nothing new waits. The next round must not run a gate again, tell the
// session a second time nor note a second landing, and the later commit, never handed, stays out of main.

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

// `enqueue` as Sonar's merge command runs it: the branch and the commit it announced.
function hand(branch: string, head: string): void {
	process.env["SONAR_MERGE_BRANCH"] = branch;
	process.env["SONAR_MERGE_HEAD"] = head;
	try {
		enqueue(branch, "agent-b");
	} finally {
		delete process.env["SONAR_MERGE_BRANCH"];
		delete process.env["SONAR_MERGE_HEAD"];
	}
}

test("a branch handed again at the same commit during its gate lands once, without the commit that came after", async () => {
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
	const checked = run(["rev-parse", "HEAD"], tree);
	hand("feat/b", checked);
	// A commit after the branch was handed to the queue, never handed to it.
	writeFileSync(join(tree, "b.txt"), "b, unchecked\n");
	run(["commit", "-q", "-am", "feat/b: unchecked"], tree);

	const told: string[] = [];
	const tell = async (branch: string, text: string) => void told.push(`${branch}: ${text.slice(0, 40)}`);
	let gates = 0;
	const checks: Checks = {
		// During the gate, the same commit is handed again.
		gate: async () => {
			gates += 1;
			if (gates === 1) hand("feat/b", checked);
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
	expect(run(["log", "--format=%s", "main"]).split("\n")).toEqual(["feat/b: checked", "start"]);
}, 60_000);
