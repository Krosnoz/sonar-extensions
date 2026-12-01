// The full pass behind the merge queue's landings (tools/queue/behind.ts) remembers what failed in the passes before
// (tools/queue/past-passes.ts), in a throwaway repository: a test that already failed in a pass before the landings accuses
// none of their branches, and the main session hears of it; a test that fails only after them still withdraws the branch
// that made it red, whose red tests are not kept for the next passes. A known test green alone on main before the
// landings accuses as any other (tools/queue/known-red.ts). A round (tools/queue/round.ts) follows the same rule.

import { beforeEach, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { behind } from "../src/engine/behind";
import { queueWorktree } from "../src/engine/candidate";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, queueDir, waiting } from "../src/engine/entries";
import { failedBefore, notePass } from "../src/engine/past-passes";
import { type Checks, round } from "../src/engine/round";
import { logFile, run as runQueue } from "../src/engine/runner";
import { saveUncovered, uncovered } from "../src/engine/uncovered";
import { nightOnceIdle, queueTemplate } from "./template";

let repo = "";
const fresh = queueTemplate("sonar-past-passes-", { "a.txt": "one\n", "docs/debt.md": "| Lint warnings | 0 |\n" });
// Its own git, by Bun.spawnSync, as tools/tests/queue-behind.test.ts: the file runs on its own (tools/verify.ts).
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
const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };
const red = (file: string): Verdict => ({ green: false, red: [file], quick: false, debt: [], output: `  red: ${file}` });
// Red on tests/x.test.ts while main holds a file named "broken".
const broken = (path: string): Verdict => (git(["ls-files", "broken"], path) ? red("tests/x.test.ts") : green);
const checks = (full: (path: string) => Verdict, again = full): Checks => ({
	gate: async () => (calls.push("gate"), green),
	full: async (path) => (calls.push("full"), full(path)),
	again: async (path) => (calls.push("again"), again(path)),
});
let told: { branch: string; text: string }[] = [];
const tell = async (name: string, text: string) => void told.push({ branch: name, text });
const land = async () =>
	round(
		repo,
		queueWorktree(repo),
		waiting(),
		checks(() => green),
		tell,
	);
const head = () => git(["rev-parse", "main"]);

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	saveUncovered({ landings: [], halted: null });
	rmSync(join(queueDir(), "passes.json"), { force: true });
	repo = fresh();
	calls = [];
	told = [];
});

test("a test unstable in a pass before these landings, red now, accuses none of their branches: covered, the main session hears it", async () => {
	branch("feat/b", { "b.txt": "b\n" });
	await land();
	const first = await behind(
		repo,
		queueWorktree(repo),
		checks(() => ({ ...green, output: "  unstable: tests/x.test.ts" })),
		tell,
	);
	expect(first.line).toContain("green");
	branch("feat/c", { "c.txt": "c\n" }, "s-c");
	await land();
	const before = head();
	calls = [];
	told = [];
	const pass = await behind(
		repo,
		queueWorktree(repo),
		checks(() => red("tests/x.test.ts")),
		tell,
	);
	expect(pass).toMatchObject({ stop: false, settled: true });
	expect(pass.line).toContain("failed in a pass before these landings");
	// Run again alone on main before the landings, still red there: no halving, no withdrawal, main as it was.
	expect(calls).toEqual(["full", "again", "again"]);
	expect(head()).toBe(before);
	expect(uncovered()).toEqual({ landings: [], halted: null });
	expect(told.map((each) => each.branch)).toEqual(["main"]);
	expect(told[0]?.text).toContain("déjà rouges ou instables dans une passe d'avant ces fusions");
	expect(told[0]?.text).toContain("Rouge : tests/x.test.ts");
}, 60_000);

test("a test that fails only after these landings still withdraws the branch that made it red, whose red tests are not kept", async () => {
	notePass(head(), ["tests/y.test.ts"]);
	branch("feat/b", { "b.txt": "b\n" }, "s-b");
	branch("feat/broken", { broken: "x\n" }, "s-broken");
	await land();
	told = [];
	const pass = await behind(repo, queueWorktree(repo), checks(broken), tell);
	expect(pass.line).toContain("Withdrawn from main: feat/broken");
	expect(told.map((each) => each.branch)).toEqual(["feat/broken", "main"]);
	expect(failedBefore(repo, head())).toEqual(new Set(["tests/y.test.ts"]));
}, 60_000);

// On 30/10/2026, tests/host-priority.test.ts, red in 4 of the 5 passes kept, was red in a round's gate and alone: the
// halving set the round's first branch aside, and nothing landed.
test("a test red in a pass on main before, red in a round's gate and alone, accuses none of its branches: they land", async () => {
	notePass(head(), ["tests/x.test.ts"]);
	branch("feat/b", { "b.txt": "b\n" }, "s-b");
	branch("feat/c", { "c.txt": "c\n" }, "s-c");
	const stillRed: Checks = { ...checks(() => red("tests/x.test.ts")), gate: async () => red("tests/x.test.ts") };
	const outcome = await round(repo, queueWorktree(repo), waiting(), stillRed, tell);
	expect(outcome).toMatchObject({ landed: ["feat/b", "feat/c"], setAside: [] });
	expect(told.find((each) => each.branch === "main")?.text).toContain("barrière rouge sur des tests déjà rouges ou instables dans une passe de main");
}, 60_000);

// On 30/10/2026, three page tests broken by a landing whose pass behind had not run yet were red on main itself: each
// round set its first branch aside, nothing landed, and the pass behind never came.
test("a test red on main alone accuses none of a round's branches: they wait, and the pass behind goes first", async () => {
	writeFileSync(join(repo, "broken"), "x\n");
	git(["add", "-A"]);
	git(["commit", "-q", "-m", "a landing that breaks tests/x.test.ts"]);
	branch("feat/b", { "b.txt": "b\n" }, "s-b");
	branch("feat/c", { "c.txt": "c\n" }, "s-c");
	const mainBroken: Checks = { ...checks(broken), gate: async (path) => broken(path) };
	const outcome = await round(repo, queueWorktree(repo), waiting(), mainBroken, tell);
	expect(outcome).toMatchObject({ landed: [], setAside: [], mainRed: true });
	expect(waiting().map((entry) => entry.branch)).toEqual(["feat/b", "feat/c"]);
}, 60_000);

// On 31/10/2026, the pass behind a round that found main red yielded to the round's branches, still waiting: the same
// round came back every hour, and main stayed red. No pass yields any more.
test("main red alone after a landing: the runner runs its pass behind first, which withdraws it, then the branches land", async () => {
	branch("feat/broken", { broken: "x\n" }, "s-broken");
	await land();
	branch("feat/b", { "b.txt": "b\n" }, "s-b");
	branch("feat/c", { "c.txt": "c\n" }, "s-c");
	told = [];
	await runQueue(repo, { checks: { ...checks(broken), gate: async (path) => broken(path) }, tell, now: nightOnceIdle });
	expect(git(["ls-files", "broken"])).toBe("");
	expect(git(["log", "--format=%s", "main"]).split("\n").slice(0, 2)).toEqual(["feat/c: c.txt", "feat/b: b.txt"]);
	expect(waiting()).toEqual([]);
	expect(uncovered().landings).toEqual([]);
	expect(readFileSync(logFile(), "utf8")).toContain("main fails without these branches");
}, 120_000);

// On 31/10/2026, a full pass on main was red on 6 tests red in a pass before and on 7 others: run again with the known
// ones, the lot stayed red; the 7 passed after each branch, and the queue accused two commits from outside it. Alone on
// main, they passed.
test("the tests that accuse, green alone on main without the known ones: covered, no commit accused", async () => {
	notePass(head(), ["tests/known.test.ts"]);
	branch("feat/b", { "b.txt": "b\n" }, "s-b");
	await land();
	writeFileSync(join(repo, "outside.txt"), "x\n");
	git(["add", "-A"]);
	git(["commit", "-q", "-m", "outside: a commit put on main outside the queue"]);
	const both: Verdict = { green: false, red: ["tests/known.test.ts", "tests/x.test.ts"], quick: false, debt: [], output: "" };
	const ran: string[][] = [];
	const knownRed: Checks = {
		...checks(() => both),
		again: async (_path, failed) => (calls.push("again"), ran.push(failed.red), failed.red.includes("tests/known.test.ts") ? both : green),
	};
	told = [];
	const pass = await behind(repo, queueWorktree(repo), knownRed, tell);
	expect(pass).toMatchObject({ stop: false, settled: true });
	expect(pass.line).toContain("the tests that accuse green alone");
	expect(ran).toEqual([["tests/known.test.ts", "tests/x.test.ts"], ["tests/known.test.ts"], ["tests/x.test.ts"]]);
	expect(uncovered()).toEqual({ landings: [], halted: null });
	expect(told.map((each) => each.branch)).toEqual(["main"]);
	expect(told[0]?.text).toContain("Rouge : tests/known.test.ts");
	expect(told[0]?.text).not.toContain("hors de la file");
}, 60_000);

test("a pass on main after these landings does not count: their branch is still withdrawn", async () => {
	branch("feat/broken", { broken: "x\n" }, "s-broken");
	await land();
	// A pass that ran on these landings already, and halted.
	notePass(head(), ["tests/x.test.ts"]);
	const pass = await behind(repo, queueWorktree(repo), checks(broken), tell);
	expect(pass.line).toContain("Withdrawn from main: feat/broken");
}, 60_000);

// On 04/11/2026, a page test had failed in an old pass for another reason; then a branch broke it for good, green on main
// before the landings and red after: the queue excused it as known, and the breakage landed with no branch accused.
test("a test known from an old pass, green on main before these landings and red after, withdraws the branch that made it red", async () => {
	notePass(head(), ["tests/x.test.ts"]);
	branch("feat/b", { "b.txt": "b\n" }, "s-b");
	branch("feat/broken", { broken: "x\n" }, "s-broken");
	await land();
	told = [];
	const pass = await behind(repo, queueWorktree(repo), checks(broken), tell);
	expect(pass.line).toContain("Withdrawn from main: feat/broken");
	expect(git(["ls-files", "broken"])).toBe("");
	expect(told.map((each) => each.branch)).toEqual(["feat/broken", "main"]);
}, 60_000);

test("a test known from an old pass, green on main without a round's branches, still sets aside the one that makes it red; another known test, not red, shields nothing", async () => {
	notePass(head(), ["tests/x.test.ts", "tests/y.test.ts"]);
	branch("feat/b", { "b.txt": "b\n" }, "s-b");
	branch("feat/broken", { broken: "x\n" }, "s-broken");
	const gateBroken: Checks = { ...checks(broken), gate: async (path) => broken(path) };
	const outcome = await round(repo, queueWorktree(repo), waiting(), gateBroken, tell);
	expect(outcome).toMatchObject({ landed: ["feat/b"], setAside: ["feat/broken"] });
}, 60_000);
