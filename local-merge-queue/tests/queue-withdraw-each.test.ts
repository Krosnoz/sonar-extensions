// The full pass behind the merge queue's landings (tools/queue/behind.ts) when its red tests have more than one culprit,
// in a throwaway repository: each file "broken-<n>" makes the test tests/<n>.test.ts red. Once a branch is withdrawn, the
// tests still red have their own culprit among the branches after it, withdrawn too; a test red without any, or a revert
// that conflicts, halts the queue, the branches already withdrawn named. A round red on main alone and a pass that names
// no test, again and again, stop the runner.

import { beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { behind } from "../src/engine/behind";
import { queueWorktree } from "../src/engine/candidate";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, waiting } from "../src/engine/entries";
import { missed } from "../src/engine/missed";
import { type Checks, round } from "../src/engine/round";
import { run as runQueue } from "../src/engine/runner";
import { branchesOf, noteLanding, saveUncovered, uncovered } from "../src/engine/uncovered";
import { forgetPasses, queueTemplate } from "./template";

let repo = "";
const fresh = queueTemplate("sonar-withdraw-each-", { "a.txt": "one\n", "docs/debt.md": "| Lint warnings | 0 |\n" });
// Its own git, by Bun.spawnSync, as tools/tests/queue-behind.test.ts: the file runs on its own process.
const git = (args: string[], cwd = repo) => {
	const done = Bun.spawnSync(["git", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};
function branch(name: string, files: Record<string, string>, by?: string): void {
	git(["checkout", "-q", "-b", name, "main"]);
	for (const [file, content] of Object.entries(files)) writeFileSync(join(repo, file), content);
	git(["add", "-A"]);
	git(["commit", "-q", "-m", `${name}: ${Object.keys(files).join(", ")}`]);
	git(["checkout", "-q", "main"]);
	enqueue(name, by);
}

let calls: string[] = [];
const redOf = (path: string): string[] =>
	git(["ls-files"], path)
		.split("\n")
		.flatMap((file) => (file.startsWith("broken-") ? [`tests/${file.slice(7)}.test.ts`] : []));
const verdictOf = (red: string[]): Verdict => ({ green: !red.length, red, quick: false, debt: [], output: red.map((file) => `  red: ${file}`).join("\n") });
const green: Verdict = verdictOf([]);
// Run again, only the failed tests can be red.
const checks: Checks = {
	gate: async () => (calls.push("gate"), green),
	full: async (path) => (calls.push("full"), verdictOf(redOf(path))),
	again: async (path, failed) => (calls.push("again"), verdictOf(redOf(path).filter((file) => failed.red.includes(file)))),
};
let told: { branch: string; text: string; by?: string }[] = [];
const tell = async (name: string, text: string, by?: string) => void told.push({ branch: name, text, ...(by ? { by } : {}) });
const land = async () => round(repo, queueWorktree(repo), waiting(), checks, tell);
const subjects = () => git(["log", "--format=%s", "main"]).split("\n");
const left = () => uncovered().landings.map((each) => branchesOf([each]));

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	saveUncovered({ landings: [], halted: null });
	forgetPasses();
	repo = fresh();
	calls = [];
	told = [];
});

type Landed = [string, Record<string, string>, string?][];

// One round per branch, as they came.
async function landByRounds(branches: Landed): Promise<void> {
	for (const [name, files, by] of branches) {
		branch(name, files, by);
		await land();
	}
	told = [];
	calls = [];
}

// The landings a round leaves, without the round: one commit on main per branch, one landing written for each.
function landEach(branches: Landed): void {
	for (const [name, files, by] of branches) {
		const base = git(["rev-parse", "main"]);
		for (const [file, content] of Object.entries(files)) writeFileSync(join(repo, file), content);
		git(["add", "-A"]);
		git(["commit", "-q", "-m", `${name}: ${Object.keys(files).join(", ")}`]);
		const head = git(["rev-parse", "main"]);
		noteLanding({ base, head, at: new Date().toISOString(), branches: [{ branch: name, head, ...(by ? { by } : {}) }] });
	}
}

// 03/11/2026 at 08:11: each red test had its own branch; the queue withdrew the first one and halted.
test("each red test with its own branch: the queue withdraws both, tells both sessions, and goes on", async () => {
	await landByRounds([
		["feat/x", { "x.txt": "x\n" }, "s-x"],
		["feat/one", { "broken-one": "1\n" }, "s-one"],
		["feat/two", { "broken-two": "2\n" }, "s-two"],
		["feat/c", { "c.txt": "c\n" }, "s-c"],
	]);
	const pass = await behind(repo, queueWorktree(repo), checks, tell);
	expect(pass).toMatchObject({ stop: false, settled: true });
	expect(pass.line).toMatch(/^Withdrawn from main: feat\/one \(revert [0-9a-f]{7}\), feat\/two \(revert [0-9a-f]{7}\); 1 branch\(es\) left to cover\./);
	expect(subjects().slice(0, 2)).toEqual([
		"Retrait de feat/two : la passe complète de la file était rouge avec ce changement",
		"Retrait de feat/one : la passe complète de la file était rouge avec ce changement",
	]);
	expect(git(["ls-files"]).split("\n")).toEqual(["a.txt", "c.txt", "docs/debt.md", "x.txt"]);
	expect(told.map((each) => [each.branch, each.by])).toEqual([
		["feat/one", "s-one"],
		["main", undefined],
		["feat/two", "s-two"],
		["main", undefined],
	]);
	// Each branch is accused by the test it made red alone; the run's output follows.
	const accused = (at: number) => told[at]?.text.split("\n\n")[0];
	expect(accused(0)).toContain("Rouge : tests/one.test.ts");
	expect(accused(0)).not.toContain("tests/two.test.ts");
	expect(accused(2)).toContain("Rouge : tests/two.test.ts");
	expect(accused(2)).not.toContain("tests/one.test.ts");
	// feat/x is covered; feat/c, after the first branch withdrawn, waits for the next pass.
	expect(uncovered()).toEqual({ landings: [expect.objectContaining({ branches: [expect.objectContaining({ branch: "feat/c" })] })], halted: null });
}, 60_000);

test("a test red on main before the landings: the branch of the other one is withdrawn, then the queue halts, naming it", async () => {
	writeFileSync(join(repo, "broken-old"), "0\n");
	git(["add", "-A"]);
	git(["commit", "-q", "-m", "red already"]);
	landEach([
		["feat/one", { "broken-one": "1\n" }, "s-one"],
		["feat/c", { "c.txt": "c\n" }, "s-c"],
	]);
	const pass = await behind(repo, queueWorktree(repo), checks, tell);
	expect(pass).toMatchObject({ stop: true, settled: true });
	expect(subjects()[0]).toBe("Retrait de feat/one : la passe complète de la file était rouge avec ce changement");
	const head = git(["rev-parse", "main"]);
	expect(uncovered().halted).toEqual({
		at: head,
		why: expect.stringContaining("feat/one"),
		failed: { red: ["tests/old.test.ts"], quick: false, debt: [] },
	});
	expect(uncovered().halted?.why).toContain("tests/old.test.ts");
	expect(uncovered().halted?.why).not.toContain("tests/one.test.ts");
	expect(pass.line).toContain("Withdrawn from main: feat/one (revert");
	// feat/c was checked without feat/one and stays red: it is not withdrawn, and waits to be covered.
	expect(git(["ls-files"]).split("\n")).toEqual(["a.txt", "broken-old", "c.txt", "docs/debt.md"]);
	expect(left()).toEqual([["feat/c"]]);
	expect(told.filter((each) => each.by).map((each) => each.branch)).toEqual(["feat/one"]);
}, 60_000);

test("the second revert conflicts: the first branch is withdrawn, then the queue halts, naming it", async () => {
	landEach([
		["feat/one", { "broken-one": "1\n" }, "s-one"],
		["feat/two", { "broken-two": "2\n" }, "s-two"],
		["feat/e", { "broken-two": "e\n" }, "s-e"],
	]);
	const pass = await behind(repo, queueWorktree(repo), checks, tell);
	expect(pass).toMatchObject({ stop: true, settled: true });
	const head = git(["rev-parse", "main"]);
	expect(subjects()[0]).toBe("Retrait de feat/one : la passe complète de la file était rouge avec ce changement");
	expect(uncovered().halted).toEqual({
		at: head,
		why: expect.stringContaining("Le retrait de feat/two entre en conflit"),
		failed: { red: ["tests/two.test.ts"], quick: false, debt: [] },
	});
	expect(uncovered().halted?.why).toContain("feat/one");
	expect(left()).toEqual([["feat/two"], ["feat/e"]]);
	expect(told.filter((each) => each.by).map((each) => each.branch)).toEqual(["feat/one"]);
}, 60_000);

// 14/11/2026: the revert of the culprit conflicted, and the queue halted without noting the 5 page tests it broke; another
// test, red too, came from a later branch.
test("a revert that conflicts notes the tests its branch made red, not those a later branch broke", async () => {
	landEach([
		["feat/x", { "x.txt": "x\n" }, "s-x"],
		["feat/one", { "broken-one": "1\n", "shared.txt": "1\n" }, "s-one"],
		["feat/two", { "broken-two": "2\n" }, "s-two"],
		["feat/e", { "shared.txt": "e\n" }, "s-e"],
	]);
	const pass = await behind(repo, queueWorktree(repo), checks, tell);
	expect(pass).toMatchObject({ stop: true, settled: true });
	expect(uncovered().halted?.why).toContain("Le retrait de feat/one entre en conflit");
	expect(missed().map(({ test: file, files, branch: name }) => ({ file, files, name }))).toEqual([
		{ file: "tests/one.test.ts", files: ["broken-one", "shared.txt"], name: "feat/one" },
	]);
}, 60_000);

// A round red on main alone makes the pass behind go first; a pass that names no test moved nothing either.
test("rounds red on main alone and passes that name no test, in turn, stop the runner", async () => {
	const head = git(["rev-parse", "main"]);
	saveUncovered({ landings: [{ base: head, head, at: new Date().toISOString(), branches: [{ branch: "feat/old", head }] }], halted: null });
	branch("feat/w", { "w.txt": "w\n" }, "s-w");
	const red = verdictOf(["tests/main.test.ts"]);
	const cut: Verdict = { green: false, red: [], quick: false, debt: [], output: "cut" };
	let fulls = 0;
	const looping: Checks = {
		gate: async () => red,
		again: async () => red,
		full: async () => {
			// Without a stop, the runner would run them for ever.
			if (++fulls > 5) throw new Error("the runner loops");
			return cut;
		},
	};
	await runQueue(repo, { checks: looping, tell });
	expect(fulls).toBe(2);
	expect(waiting().map((each) => each.branch)).toEqual(["feat/w"]);
}, 60_000);
