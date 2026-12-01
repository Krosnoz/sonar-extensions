// A halt of the merge queue (tools/queue/runner.ts#halted) at the runner's start, in a throwaway repository: the tests
// still red when it halted run again on main as it halted, and the full pass fails while main holds a file named
// "broken". Green again, the halt goes and the branch that waits lands; red, it holds; a halt on the debt, or written
// before a halt kept its tests, holds without running anything.
// 06/11/2026 at 11:08: halted at 0a50789 on tests/server-claude-sessions.test.ts, green alone in 13 s on the same main;
// four branches waited until a human edited ~/.sonar/queue/uncovered.json.

import { beforeEach, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, queueDir, waiting } from "../src/engine/entries";
import type { Checks } from "../src/engine/round";
import { logFile, run as runQueue } from "../src/engine/runner";
import { type Failed, saveUncovered, uncovered } from "../src/engine/uncovered";
import { nightOnceIdle, queueTemplate } from "./template";

let repo = "";
const fresh = queueTemplate("sonar-halt-recheck-", { "a.txt": "one\n", "docs/debt.md": "| Lint warnings | 0 |\n" });
const git = (args: string[], cwd = repo) => {
	const done = Bun.spawnSync(["git", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};
function branch(name: string, files: Record<string, string>): void {
	git(["checkout", "-q", "-b", name, "main"]);
	for (const [file, content] of Object.entries(files)) writeFileSync(join(repo, file), content);
	git(["add", "-A"]);
	git(["commit", "-q", "-m", `${name}: ${Object.keys(files).join(", ")}`]);
	git(["checkout", "-q", "main"]);
	enqueue(name);
}

let calls: string[] = [];
let againOn: string[][] = [];
const verdict = (path: string): Verdict => {
	const broken = git(["ls-files", "broken"], path) !== "";
	return { green: !broken, red: broken ? ["tests/x.test.ts"] : [], quick: false, debt: [], output: broken ? "  red: tests/x.test.ts" : "" };
};
const checks: Checks = {
	gate: async () => (calls.push("gate"), { green: true, red: [], quick: false, debt: [], output: "" }),
	full: async (path) => (calls.push("full"), verdict(path)),
	again: async (path, failed) => (calls.push("again"), againOn.push(failed.red), verdict(path)),
};
const tell = async () => {};
const red: Failed = { red: ["tests/x.test.ts"], quick: false, debt: [] };
// main's head halted, with these checks still red, as tools/queue/behind.ts#halt writes it.
const haltHere = (failed?: Failed) => {
	const at = git(["rev-parse", "main"]);
	saveUncovered({ landings: [], halted: { at, why: "Même sans feat/a, ces tests restent rouges :\nRouge : tests/x.test.ts", ...(failed ? { failed } : {}) } });
	return at;
};
const subjects = () => git(["log", "--format=%s", "main"]).split("\n");

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	saveUncovered({ landings: [], halted: null });
	rmSync(join(queueDir(), "passes.json"), { force: true });
	repo = fresh();
	calls = [];
	againOn = [];
});

test("the tests of a halt green again on main: the halt goes, the branch that waits lands", async () => {
	const at = haltHere(red);
	branch("feat/f", { "f.txt": "f\n" });
	await runQueue(repo, { checks, tell, now: nightOnceIdle });
	expect(againOn).toEqual([["tests/x.test.ts"]]);
	expect(calls).toEqual(["again", "gate", "full"]);
	expect(uncovered()).toEqual({ landings: [], halted: null });
	expect(subjects()[0]).toBe("feat/f: f.txt");
	expect(readFileSync(logFile(), "utf8")).toContain(`The tests red at the halt pass again on main (${at.slice(0, 7)}): the queue goes on.\n`);
}, 60_000);

test("the tests of a halt still red on main: the halt holds, nothing lands, the branch keeps its place", async () => {
	writeFileSync(join(repo, "broken"), "x\n");
	git(["add", "broken"]);
	git(["commit", "-q", "-m", "broken"]);
	const at = haltHere(red);
	branch("feat/f", { "f.txt": "f\n" });
	await runQueue(repo, { checks, tell });
	expect(calls).toEqual(["again"]);
	expect(uncovered().halted).toMatchObject({ at, failed: red });
	expect(waiting().map((each) => each.branch)).toEqual(["feat/f"]);
	expect(subjects()[0]).toBe("broken");
}, 60_000);

test("a halt on the debt, or written before a halt kept its tests, holds without running anything", async () => {
	for (const failed of [{ red: [], quick: false, debt: ["Lint warnings: 0 → 2"] }, undefined]) {
		const at = haltHere(failed);
		branch(`feat/${failed ? "debt" : "old"}`, { "f.txt": "f\n" });
		calls = [];
		await runQueue(repo, { checks, tell });
		expect(calls).toEqual([]);
		expect(uncovered().halted?.at).toBe(at);
	}
	expect(waiting().map((each) => each.branch)).toEqual(["feat/debt", "feat/old"]);
}, 60_000);
