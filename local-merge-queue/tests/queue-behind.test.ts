// The full pass behind the merge queue's landings (tools/queue/behind.ts), in a throwaway repository: rounds land after a
// gate that passes everything, and the full pass fails while main holds a file named "broken". Green, the landings are
// covered; red, halving among the branches finds the one that brought it, reverted alone on main and its session told;
// checks green after the last branch (unstable, or a commit from outside the queue) halt nothing; a revert that conflicts
// halts the queue until main moves, and tells the sessions of the waiting branches. The runner runs the pass once a night,
// and waits for its hour; a branch that comes during it waits for its end. Stopped after two passes that named no test, it
// tells the sessions of the branches that came meanwhile.

import { beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { behind, dueBehind, nightAfter } from "../src/engine/behind";
import { queueWorktree } from "../src/engine/candidate";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, waiting } from "../src/engine/entries";
import { missed } from "../src/engine/missed";
import { type Checks, round } from "../src/engine/round";
import { logFile, run as runQueue } from "../src/engine/runner";
import { branchesOf, saveUncovered, uncovered } from "../src/engine/uncovered";
import { forgetPasses, nightOnceIdle, queueTemplate } from "./template";

let repo = "";
const fresh = queueTemplate("sonar-behind-", { "a.txt": "one\n", "docs/debt.md": "| Lint warnings | 0 |\n" });
// Its own git, by Bun.spawnSync rather than tests/support/shared/repository.ts: as tools/tests/queue-refusal.test.ts, the file then
// runs on its own, out of the one process of the files that start none (tools/verify.ts).
const git = (args: string[], cwd = repo) => {
	const done = Bun.spawnSync(["git", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};
// A branch from main with one commit writing these files, put in the queue by session `by`.
function branch(name: string, files: Record<string, string>, by?: string): void {
	git(["checkout", "-q", "-b", name, "main"]);
	for (const [file, content] of Object.entries(files)) writeFileSync(join(repo, file), content);
	git(["add", "-A"]);
	git(["commit", "-q", "-m", `${name}: ${Object.keys(files).join(", ")}`]);
	git(["checkout", "-q", "main"]);
	enqueue(name, by);
}

let calls: string[] = [];
const verdict = (path: string): Verdict => {
	const broken = git(["ls-files", "broken"], path) !== "";
	return { green: !broken, red: broken ? ["tests/x.test.ts"] : [], quick: false, debt: [], output: broken ? "  red: tests/x.test.ts" : "" };
};
const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };
const checks: Checks = {
	gate: async () => (calls.push("gate"), green),
	full: async (path) => (calls.push("full"), verdict(path)),
	again: async (path) => (calls.push("again"), verdict(path)),
};
let told: { branch: string; text: string; by?: string }[] = [];
const tell = async (name: string, text: string, by?: string) => void told.push({ branch: name, text, ...(by ? { by } : {}) });
const land = async () => round(repo, queueWorktree(repo), waiting(), checks, tell);
const subjects = () => git(["log", "--format=%s", "main"]).split("\n");

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	saveUncovered({ landings: [], halted: null });
	forgetPasses();
	repo = fresh();
	calls = [];
	told = [];
});

test("a green full pass covers every landing; a branch that comes during it waits for its end", async () => {
	branch("feat/b", { "b.txt": "b\n" });
	await land();
	branch("feat/c", { "c.txt": "c\n" });
	await land();
	expect(uncovered().landings.map((each) => branchesOf([each]))).toEqual([["feat/b"], ["feat/c"]]);
	told = [];
	const arriving: Checks = {
		...checks,
		full: async (path) => {
			branch("feat/late", { "late.txt": "x\n" });
			return checks.full(path);
		},
	};
	const pass = await behind(repo, queueWorktree(repo), arriving, tell);
	expect(pass).toMatchObject({ stop: false, settled: true });
	expect(pass.line).toContain("green: 2 landing(s) covered");
	expect(uncovered()).toEqual({ landings: [], halted: null });
	expect(calls).toEqual(["gate", "gate", "full"]);
	expect(told).toEqual([]);
	expect(waiting().map((each) => each.branch)).toEqual(["feat/late"]);
}, 60_000);

test("a red full pass withdraws alone the branch of a round that made main red, and tells its session alone", async () => {
	branch("feat/b", { "b.txt": "b\n" }, "s-b");
	branch("feat/broken", { broken: "x\n" }, "s-broken");
	branch("feat/d", { "d.txt": "d\n" }, "s-d");
	expect((await land()).landed).toEqual(["feat/b", "feat/broken", "feat/d"]);
	branch("feat/e", { "e.txt": "e\n" });
	await land();
	told = [];
	calls = [];
	const pass = await behind(repo, queueWorktree(repo), checks, tell);
	expect(pass).toMatchObject({ stop: false, settled: true });
	expect(pass.line).toContain("Withdrawn from main: feat/broken");
	// Again on main's head, then halving among the 4 branches: after feat/d (red), after feat/broken (red), after feat/b
	// (green); then the revert, checked.
	expect(calls).toEqual(["full", "again", "again", "again", "again", "again"]);
	expect(subjects().slice(0, 2)).toEqual(["Retrait de feat/broken : la passe complète de la file était rouge avec ce changement", "feat/e: e.txt"]);
	expect(git(["ls-files"]).split("\n")).toEqual(["a.txt", "b.txt", "d.txt", "docs/debt.md", "e.txt"]);
	expect(told.map((each) => [each.branch, each.by])).toEqual([
		["feat/broken", "s-broken"],
		["main", undefined],
	]);
	expect(told[0]?.text).toContain("La file de fusion a retiré feat/broken de main");
	expect(told[0]?.text).toContain("Rouge : tests/x.test.ts");
	expect(told[0]?.text).toContain("git rebase --reapply-cherry-picks main");
	expect(told[1]?.text).toContain("Commit posé sur main par la file de fusion");
	// feat/b is covered; those after feat/broken may lean on what went: they wait for the next pass, as they landed.
	expect(uncovered().landings.map((each) => branchesOf([each]))).toEqual([["feat/d"], ["feat/e"]]);
	// Its gate let the red test through: the next gate that changes its file runs that test (tools/queue/missed.ts).
	expect(missed().map(({ test: file, files, branch: name }) => ({ file, files, name }))).toEqual([
		{ file: "tests/x.test.ts", files: ["broken"], name: "feat/broken" },
	]);
}, 60_000);

const red: Verdict = { green: false, red: ["tests/x.test.ts"], quick: false, debt: [], output: "  red: tests/x.test.ts" };

test("checks red twice on main's head and green after its last branch were unstable: covered, the queue goes on", async () => {
	branch("feat/b", { "b.txt": "b\n" });
	await land();
	branch("feat/c", { "c.txt": "c\n" });
	await land();
	let again = 0;
	const unstable: Checks = { ...checks, full: async () => (calls.push("full"), red), again: async () => (calls.push("again"), ++again === 1 ? red : green) };
	told = [];
	calls = [];
	const pass = await behind(repo, queueWorktree(repo), unstable, tell);
	expect(pass).toMatchObject({ stop: false, settled: true });
	expect(pass.line).toContain("red once, green alone");
	expect(calls).toEqual(["full", "again", "again"]);
	expect(uncovered()).toEqual({ landings: [], halted: null });
	expect(told).toEqual([]);
}, 60_000);

test("a fault from a commit outside the queue: the main session hears of it, the landings are covered, the queue goes on", async () => {
	branch("feat/b", { "b.txt": "b\n" });
	await land();
	writeFileSync(join(repo, "broken"), "x\n");
	git(["add", "broken"]);
	git(["commit", "-q", "-m", "outside: broken"]);
	const head = git(["rev-parse", "main"]);
	told = [];
	const pass = await behind(repo, queueWorktree(repo), checks, tell);
	expect(pass).toMatchObject({ stop: false, settled: true });
	expect(git(["rev-parse", "main"])).toBe(head);
	expect(uncovered()).toEqual({ landings: [], halted: null });
	expect(told.map((each) => each.branch)).toEqual(["main"]);
	expect(told[0]?.text).toContain("hors de la file");
	expect(told[0]?.text).toContain(`${head.slice(0, 7)} outside: broken`);
	expect(told[0]?.text).toContain("Rouge : tests/x.test.ts");
}, 60_000);

test("a withdrawal that conflicts halts the queue at main's head, main as it is, until main moves", async () => {
	branch("feat/b", { "b.txt": "b\n" });
	await land();
	branch("feat/broken", { broken: "x\n" });
	await land();
	branch("feat/e", { broken: "y\n" });
	await land();
	const head = git(["rev-parse", "main"]);
	told = [];
	const pass = await behind(repo, queueWorktree(repo), checks, tell);
	expect(pass).toMatchObject({ stop: true, settled: true });
	expect(git(["rev-parse", "main"])).toBe(head);
	expect(uncovered().halted).toEqual({
		at: head,
		why: expect.stringContaining("entre en conflit"),
		failed: { red: ["tests/x.test.ts"], quick: false, debt: [] },
	});
	expect(told.map((each) => each.branch)).toEqual(["main"]);
	expect(told[0]?.text).toContain("La file de fusion s'est arrêtée");
	// Nothing withdrawn, but halving proved it: red at feat/broken's head, green at feat/b's. Its gate missed the test.
	expect(missed().map(({ test: file, files, branch: name }) => ({ file, files, name }))).toEqual([
		{ file: "tests/x.test.ts", files: ["broken"], name: "feat/broken" },
	]);
	// Halted: its test runs again on main, still red; the runner lands nothing while main stays there.
	branch("feat/f", { "f.txt": "f\n" });
	calls = [];
	await runQueue(repo, { checks, tell });
	expect(calls).toEqual(["again"]);
	expect(waiting().map((each) => each.branch)).toEqual(["feat/f"]);
	// main moved (a human removed the file): the round lands, then the full pass covers every landing.
	git(["rm", "-q", "broken"]);
	git(["commit", "-q", "-m", "fix by hand"]);
	calls = [];
	await runQueue(repo, { checks, tell, now: nightOnceIdle });
	expect(calls).toEqual(["gate", "full"]);
	expect(uncovered()).toEqual({ landings: [], halted: null });
	expect(subjects()[0]).toBe("feat/f: f.txt");
}, 60_000);

// 19/10/2026: the queue halted at 00:48; three branches waited, and only the main session heard it.
test("a halt tells the session of a branch that waits, which keeps its place", async () => {
	branch("feat/broken", { broken: "x\n" });
	await land();
	branch("feat/e", { broken: "y\n" });
	await land();
	branch("feat/w", { "w.txt": "w\n" }, "s-w");
	told = [];
	const pass = await behind(repo, queueWorktree(repo), checks, tell);
	expect(pass).toMatchObject({ stop: true, settled: true });
	expect(told.map((each) => [each.branch, each.by])).toEqual([
		["main", undefined],
		["feat/w", "s-w"],
	]);
	expect(told[1]?.text).toContain("La file de fusion s'est arrêtée");
	expect(told[1]?.text).toContain("Ta branche feat/w n'y est pour rien");
	expect(waiting().map((each) => each.branch)).toEqual(["feat/w"]);
	// The first branch: nothing proves the test passed before it.
	expect(missed()).toEqual([]);
}, 60_000);

// 05/11/2026: by day, the pass every 8 landings or whenever the queue was empty, of 60 to 100 minutes, made branches wait
// 3 h for gates of 7 minutes.
test("the full pass is due once the night's hour came after the oldest landing to cover, or first when main is red", () => {
	const at = (day: number, hours: number, minutes = 0) => new Date(2026, 10, day, hours, minutes);
	const landing = (when: Date) => ({ base: "a", head: "b", at: when.toISOString(), branches: [] });
	expect([nightAfter(at(5, 14), "03:00"), nightAfter(at(6, 2, 59), "03:00"), nightAfter(at(6, 3), "03:00"), nightAfter(at(5, 23), "22:30")]).toEqual([
		at(6, 3),
		at(6, 3),
		at(7, 3),
		at(6, 22, 30),
	]);
	const day = [landing(at(5, 14)), landing(at(6, 2))];
	expect([
		dueBehind(day, at(5, 23), "03:00"),
		dueBehind(day, at(6, 3), "03:00"),
		// The PC off at 03:00: the pass runs at the runner's next start.
		dueBehind(day, at(6, 9), "03:00"),
		dueBehind(day, at(5, 23), "03:00", true),
		dueBehind([], at(6, 9), "03:00", true),
	]).toEqual([false, true, true, true, false]);
});

test("by day the runner lands the rounds without a full pass, waits for the night's hour, then covers them", async () => {
	process.env["SONAR_QUEUE_WATCH_MS"] = "50";
	let ahead = 0;
	// One branch comes during the first gate: two rounds land, one branch each.
	const coming = ["feat/2"];
	const arriving: Checks = {
		...checks,
		gate: async (path, base) => {
			const name = coming.shift();
			if (name) branch(name, { [`${name.slice(5)}.txt`]: "x\n" });
			return checks.gate(path, base);
		},
	};
	branch("feat/1", { "1.txt": "x\n" });
	const logged = () => (existsSync(logFile()) ? readFileSync(logFile(), "utf8") : "");
	const before = logged().length;
	const running = runQueue(repo, { checks: arriving, tell, now: () => new Date(Date.now() + ahead) });
	try {
		while (!logged().slice(before).includes("No branch waits: the full pass waits for 03:00.")) await Bun.sleep(50);
		expect(calls).toEqual(["gate", "gate"]);
		expect(uncovered().landings.map((each) => branchesOf([each]))).toEqual([["feat/1"], ["feat/2"]]);
		ahead = nightAfter(new Date(), "03:00").getTime() - Date.now();
		await running;
	} finally {
		delete process.env["SONAR_QUEUE_WATCH_MS"];
	}
	expect(calls).toEqual(["gate", "gate", "full"]);
	expect(subjects().slice(0, 2)).toEqual(["feat/2: 2.txt", "feat/1: 1.txt"]);
	expect(uncovered().landings).toEqual([]);
	// Each landing says how long its branch waited since it was put in the queue.
	expect(readFileSync(logFile(), "utf8")).toMatch(/Queued to landed: feat\/1 0 min\.\n/);
}, 60_000);

// 18/10/2026: two full passes stopped at their time limit; the two branches that came during them were not told.
test("stopped after two full passes that named no test, the queue tells the session of a branch that came during them", async () => {
	// Landings to cover, written without their rounds.
	const head = git(["rev-parse", "main"]);
	const landing = (name: string) => ({ base: head, head, at: new Date().toISOString(), branches: [{ branch: name, head }] });
	saveUncovered({ landings: ["feat/1", "feat/2"].map(landing), halted: null });
	const cut: Verdict = { green: false, red: [], quick: false, debt: [], output: "✓ tests/a.test.ts · 1.0 s" };
	// It comes during the second pass, after the runner read the branches waiting.
	let runs = 0;
	const stopping: Checks = {
		...checks,
		full: async () => {
			if (++runs === 2) branch("feat/5", { "5.txt": "x\n" }, "s-5");
			return cut;
		},
	};
	told = [];
	await runQueue(repo, { checks: stopping, tell, now: nightOnceIdle });
	expect(told.map((each) => [each.branch, each.by])).toEqual([
		["main", undefined],
		["feat/5", "s-5"],
	]);
	expect(told[0]?.text).toContain("Branches en attente : feat/5.");
	expect(readFileSync(logFile(), "utf8")).toContain("Stopped: two rounds in a row moved nothing.");
}, 60_000);
