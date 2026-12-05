// The merge queue (src/queue.ts): branches of a throwaway repository checked together on top of main, with checks that
// fail when the candidate holds a file named "broken". Its gate green, they land in one fast-forward; red, halving finds
// the culprit and sets it aside, and the others land if the failed checks pass without it; a conflict sets its branch aside; the debt report alone never
// conflicts. The full pass behind the landings: tools/tests/queue-behind.test.ts.

import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rose } from "../src/lib/tools/debt-totals";
import { queueWorktree } from "../src/engine/candidate";
import { limited, type Verdict } from "../src/engine/checks";
import { enqueue, leave, queueDir, waiting } from "../src/engine/entries";
import { git } from "../src/engine/git";
import { type Checks, round, type Step } from "../src/engine/round";
import { saveUncovered, uncovered } from "../src/engine/uncovered";
import { STARTING, WAITING } from "../src/lib/verify/lock";
import { BASE, restoreSettings, writeSettings } from "./settings";
import { queueTemplate } from "./template";

const report = (warnings: number) => `## Totals\n\n| Measure | Value |\n| --- | --- |\n| Type errors | 0 |\n| Lint warnings | ${warnings} |\n`;

let repo = "";
const fresh = queueTemplate("sonar-queue-", { "a.txt": "one\n", "docs/debt.md": report(10) });
const run = (args: string[], cwd = repo) => {
	const done = Bun.spawnSync(["git", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};
// A branch from main with one commit writing these files.
function branch(name: string, files: Record<string, string>): void {
	run(["checkout", "-q", "-b", name, "main"]);
	for (const [file, content] of Object.entries(files)) writeFileSync(join(repo, file), content);
	run(["add", "-A"]);
	run(["commit", "-q", "-m", `${name}: ${Object.keys(files).join(", ")}`]);
	run(["checkout", "-q", "main"]);
	enqueue(name);
}

// The bases the gates ran on: one per round.
let gates: string[] = [];
const verdict = (path: string): Verdict => {
	const broken = Bun.spawnSync(["git", "ls-files", "broken"], { cwd: path }).stdout.toString().trim() !== "";
	return { green: !broken, red: broken ? ["tests/x.test.ts"] : [], quick: false, debt: [], output: broken ? "red: tests/x.test.ts" : "" };
};
const checks: Checks = {
	gate: async (path, base) => (gates.push(base), verdict(path)),
	full: () => Promise.reject(new Error("a round runs its gate, never every test")),
	again: async (path) => verdict(path),
};
let told: { branch: string; text: string }[] = [];
const tell = async (name: string, text: string) => void told.push({ branch: name, text });
// The phases a round told, and the full runs it kept under ~/.sonar/queue/runs (the ones added since `before`).
let steps: string[] = [];
const step: Step = (phase, batch) => void steps.push(`${phase}: ${batch.join(" ")}`);
const runs = () => join(queueDir(), "runs");
const kept = () => (existsSync(runs()) ? readdirSync(runs()) : []);
const keptSince = (before: Set<string>) =>
	kept()
		.filter((name) => !before.has(name))
		.toSorted()
		.map((name) => readFileSync(join(runs(), name), "utf8"));
const next = async () => round(repo, queueWorktree(repo), waiting(), checks, tell, step);

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	repo = fresh();
	gates = [];
	steps = [];
	saveUncovered({ landings: [], halted: null });
	told = [];
});

describe("merge queue", () => {
	test("green branches land together after one gate, on a straight line, and wait for their full pass", async () => {
		const base = run(["rev-parse", "main"]);
		branch("feat/b", { "b.txt": "b\n" });
		branch("feat/c", { "c.txt": "c\n" });
		const before = new Set(kept());
		expect(await next()).toEqual({ landed: ["feat/b", "feat/c"], setAside: [], unsettled: "" });
		expect(gates).toEqual([base]);
		expect(steps).toEqual(["build: feat/b feat/c", "verify: feat/b feat/c", "land: feat/b feat/c"]);
		// The gate's output is kept, green too, under its branches.
		expect(keptSince(before).map((output) => output.split("\n")[0])).toEqual(["feat/b, feat/c"]);
		const [head, first] = [run(["rev-parse", "main"]), run(["rev-parse", "main~1"])];
		expect(uncovered().landings).toEqual([
			{
				base,
				head,
				at: expect.any(String),
				branches: [
					{ branch: "feat/b", head: first },
					{ branch: "feat/c", head },
				],
			},
		]);
		expect(run(["log", "--format=%s", "main"]).split("\n")).toEqual(["feat/c: c.txt", "feat/b: b.txt", "start"]);
		expect(run(["rev-list", "--merges", "--count", "main"])).toBe("0");
		expect(waiting()).toEqual([]);
		expect(told.map((each) => each.branch)).toEqual(["feat/b", "feat/c", "main"]);
		expect(told.at(-1)?.text).toContain("b.txt, c.txt");
	}, 60_000);

	test("a red gate: halving sets the culprit aside with what failed; the others land in the same round, with the failed checks alone", async () => {
		branch("feat/b", { "b.txt": "b\n" });
		branch("feat/broken", { broken: "x\n" });
		branch("feat/d", { "d.txt": "d\n" });
		const before = new Set(kept());
		expect(await next()).toEqual({ landed: ["feat/b", "feat/d"], setAside: ["feat/broken"], unsettled: "" });
		expect(gates).toHaveLength(1);
		// Again, then halving on the half under test, then the batch without its culprit.
		const batch = "feat/b feat/broken feat/d";
		expect(steps).toEqual([
			`build: ${batch}`,
			`verify: ${batch}`,
			`again: ${batch}`,
			"halving: feat/b feat/broken",
			"halving: feat/b",
			"again: feat/b feat/d",
			"land: feat/b feat/d",
		]);
		const [output] = keptSince(before);
		expect(output).toStartWith("feat/b, feat/broken, feat/d\n");
		expect(output).toContain("red: tests/x.test.ts");
		expect(told.map((each) => each.branch)).toEqual(["feat/broken", "feat/b", "feat/d", "main"]);
		expect(told[0]?.text).toContain("Rouge : tests/x.test.ts");
		expect(told[1]?.text).toContain("La file de fusion a fusionné feat/b");
		expect(run(["log", "--format=%s", "main"]).split("\n")).toEqual(["feat/d: d.txt", "feat/b: b.txt", "start"]);
		expect(uncovered().landings.map((each) => each.branches.map((landed) => landed.branch))).toEqual([["feat/b", "feat/d"]]);
		expect(waiting()).toEqual([]);
	}, 60_000);

	test("a batch still red without its culprit lands nothing: the next round runs its gate again", async () => {
		const brokenBy = (path: string) => ["broken", "also"].some((file) => run(["ls-files", file], path) !== "");
		const red: Verdict = { green: false, red: ["tests/x.test.ts"], quick: false, debt: [], output: "red: tests/x.test.ts" };
		const both = (path: string) => (brokenBy(path) ? red : { ...red, green: true, red: [], output: "" });
		const twoCulprits: Checks = { ...checks, gate: async (path, base) => (gates.push(base), both(path)), again: async (path) => both(path) };
		branch("feat/b", { "b.txt": "b\n" });
		branch("feat/broken", { broken: "x\n" });
		branch("feat/also", { also: "x\n" });
		const again = () => round(repo, queueWorktree(repo), waiting(), twoCulprits, tell);
		expect(await again()).toEqual({ landed: [], setAside: ["feat/broken"], unsettled: "" });
		expect(run(["log", "--format=%s", "-1", "main"])).toBe("start");
		expect(await again()).toEqual({ landed: ["feat/b"], setAside: ["feat/also"], unsettled: "" });
		expect(gates).toHaveLength(2);
	}, 60_000);

	test("a gate red, then green with the failed checks alone, lands its batch at once: the full pass behind runs it again", async () => {
		branch("feat/b", { "b.txt": "b\n" });
		const red: Verdict = { green: false, red: ["tests/x.test.ts"], quick: false, debt: [], output: "red: tests/x.test.ts" };
		const unstable: Checks = { ...checks, gate: async (_path, base) => (gates.push(base), red) };
		expect(await round(repo, queueWorktree(repo), waiting(), unstable, tell)).toEqual({ landed: ["feat/b"], setAside: [], unsettled: "" });
		expect(gates).toHaveLength(1);
		expect(uncovered().landings.map((each) => each.branches.map((landed) => landed.branch))).toEqual([["feat/b"]]);
		expect(told.map((each) => each.branch)).toEqual(["feat/b", "main"]);
		expect(told[0]?.text).toContain("après sa barrière rouge une fois, puis verte avec les tests en échec seuls");
		expect(told[0]?.text).toContain("Rouge : tests/x.test.ts");
		expect(told[1]?.text).toContain("Vérifié : barrière rouge une fois, puis verte avec les tests en échec seuls");
	}, 60_000);

	test("a branch that conflicts is set aside, naming the file; the others land", async () => {
		branch("feat/b", { "a.txt": "two\n" });
		branch("feat/c", { "a.txt": "three\n" });
		expect(await next()).toEqual({ landed: ["feat/b"], setAside: ["feat/c"], unsettled: "" });
		expect(told.find((each) => each.branch === "feat/c")?.text).toContain("a.txt");
		expect(waiting()).toEqual([]);
	}, 60_000);

	test("a branch holding a merge of main is set aside, with git's reason", async () => {
		branch("feat/b", { "b.txt": "b\n" });
		writeFileSync(join(repo, "c.txt"), "c\n");
		run(["add", "-A"]);
		run(["commit", "-q", "-m", "main moves"]);
		run(["checkout", "-q", "feat/b"]);
		run(["merge", "-q", "--no-edit", "main"]);
		run(["checkout", "-q", "main"]);
		expect((await next()).setAside).toEqual(["feat/b"]);
		expect(told.find((each) => each.branch === "feat/b")?.text).toContain("error:");
	}, 60_000);

	test("a branch landed by hand meanwhile is not a conflict", async () => {
		branch("feat/b", { "b.txt": "b\n" });
		run(["merge", "-q", "--ff-only", "feat/b"]);
		expect(await next()).toEqual({ landed: ["feat/b"], setAside: [], unsettled: "" });
	}, 60_000);

	test("a commit of a branch that main already holds is dropped, not kept empty", async () => {
		branch("feat/b", { "b.txt": "b\n" });
		run(["checkout", "-q", "feat/b"]);
		writeFileSync(join(repo, "c.txt"), "c\n");
		run(["add", "-A"]);
		run(["commit", "-q", "-m", "feat/b: c.txt"]);
		run(["checkout", "-q", "main"]);
		writeFileSync(join(repo, "b.txt"), "b\n");
		run(["add", "-A"]);
		run(["commit", "-q", "-m", "main: b.txt"]);
		expect(await next()).toEqual({ landed: ["feat/b"], setAside: [], unsettled: "" });
		expect(run(["log", "--format=%s", "main"]).split("\n")).toEqual(["feat/b: c.txt", "main: b.txt", "start"]);
	}, 60_000);

	test("two branches that both rewrote the debt report land together", async () => {
		branch("feat/b", { "b.txt": "b\n", "docs/debt.md": report(11) });
		branch("feat/c", { "c.txt": "c\n", "docs/debt.md": report(9) });
		expect((await next()).landed).toEqual(["feat/b", "feat/c"]);
	}, 60_000);

	test("the debt report the gate wrote is not committed, unless debtCommit says so; a queue set on another repository, without a debt report, neither commits it nor lets it conflict", async () => {
		const writing = (warnings: number): Checks => ({
			...checks,
			gate: async (path, base) => (gates.push(base), writeFileSync(join(path, "docs", "debt.md"), report(warnings)), verdict(path)),
		});
		branch("feat/a", { "a2.txt": "a\n" });
		expect((await round(repo, queueWorktree(repo), waiting(), writing(8), tell)).landed).toEqual(["feat/a"]);
		expect(run(["log", "--format=%s", "main"]).split("\n")).toEqual(["feat/a: a2.txt", "start"]);
		writeSettings({ ...BASE, debtCommit: true });
		try {
			branch("feat/b", { "b.txt": "b\n" });
			expect((await round(repo, queueWorktree(repo), waiting(), writing(6), tell)).landed).toEqual(["feat/b"]);
			expect(run(["log", "--format=%s", "-2", "main"]).split("\n")).toEqual(["Rapport de dette à jour", "feat/b: b.txt"]);
			writeSettings({ repo });
			branch("feat/c", { "c.txt": "c\n" });
			expect((await round(repo, queueWorktree(repo), waiting(), writing(7), tell)).landed).toEqual(["feat/c"]);
			expect(run(["log", "--format=%s", "-1", "main"])).toBe("feat/c: c.txt");
			branch("feat/d", { "d.txt": "d\n", "docs/debt.md": report(11) });
			branch("feat/e", { "e.txt": "e\n", "docs/debt.md": report(9) });
			expect(await next()).toEqual({ landed: ["feat/d"], setAside: ["feat/e"], unsettled: "" });
			expect(told.find((each) => each.branch === "feat/e")?.text).toContain("docs/debt.md");
		} finally {
			restoreSettings();
		}
	}, 60_000);

	test("the debt report's measures that must not rise", () => {
		expect(rose(report(10), report(12))).toEqual(["Lint warnings: 10 → 12"]);
		expect(rose(report(10), report(9))).toEqual([]);
		// What nobody uses, and the dependency rules: errors and warnings count together.
		const guards = (unused: number, rules: string) =>
			`${report(0)}| Unused files, exports or dependencies (Knip) | ${unused} |\n| Dependency rules broken (dependency-cruiser): errors, warnings | ${rules} |\n`;
		expect(rose(guards(0, "0, 0"), guards(2, "0, 1"))).toEqual([
			"Unused files, exports or dependencies (Knip): 0 → 2",
			"Dependency rules broken (dependency-cruiser): errors, warnings: 0 → 1",
		]);
		expect(rose(guards(2, "1, 1"), guards(0, "0, 2"))).toEqual([]);
		const unformatted = (files: number) => `${report(0)}| Files not formatted (Oxfmt) | ${files} |\n`;
		expect(rose(unformatted(0), unformatted(1))).toEqual(["Files not formatted (Oxfmt): 0 → 1"]);
		const styles = (lines: number) => `${report(0)}| Style lines with a raw colour, radius or text size (outside tokens.css) | ${lines} |\n`;
		expect(rose(styles(0), styles(2))).toEqual(["Style lines with a raw colour, radius or text size (outside tokens.css): 0 → 2"]);
		// A measure new in the report is not compared on its first appearance: main's report does not have it yet.
		const tests = (errors: number) => `${report(0)}| Type errors in the tests (tsconfig.tests.json) | ${errors} |
`;
		expect(rose(report(0), tests(242))).toEqual([]);
		expect(rose(tests(242), tests(243))).toEqual(["Type errors in the tests (tsconfig.tests.json): 242 → 243"]);
	});
});

const check = (body: string) => Bun.spawn(["bun", "-e", body], { stdout: "pipe", stderr: "pipe" });

test("the time limit of a check leaves out its wait for another full check", async () => {
	const waits = `console.log("Another full check runs: ${WAITING}"); await Bun.sleep(1500); console.log("${STARTING}");`;
	expect((await limited(check(`${waits} await Bun.sleep(100);`), { total: 1000 })).ok).toBe(true);
	// Checks that never end on their own: stopping one lists Windows' processes first, two to nine seconds on a busy machine
	// (measured on 01/10/2026), and a check that ended meanwhile would pass.
	expect((await limited(check(`${waits} setInterval(() => {}, 1000);`), { total: 1000 })).ok).toBe(false);
	expect((await limited(check("setInterval(() => {}, 1000);"), { total: 1000 })).ok).toBe(false);
}, 30_000);

test("a check is stopped when its signal aborts, before its time limit", async () => {
	const stopping = new AbortController();
	setTimeout(() => stopping.abort(), 500);
	expect((await limited(check("setInterval(() => {}, 1000);"), { total: 60_000 }, stopping.signal)).ok).toBe(false);
}, 30_000);

test("a stale queue worktree is rebuilt", () => {
	const path = queueWorktree(repo);
	expect(git(path, ["rev-parse", "HEAD"]).out).toBe(run(["rev-parse", "main"]));
});
