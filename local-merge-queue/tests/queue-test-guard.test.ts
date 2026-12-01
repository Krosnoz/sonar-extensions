// The guard of the tests (tools/queue/test-guard.ts), in a throwaway repository: a branch that skips a test, removes
// one, takes checks out of a test file or changes what sets the tests, without saying it in a commit (a line
// "Test-change: <file>: <reason>"), is refused at the queue's door and set aside by a round; its session hears why. Said,
// the change lands, and the sessions hear it.

import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { queueWorktree } from "../src/engine/candidate";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, waiting } from "../src/engine/entries";
import { weakenedRefusal } from "../src/engine/refusal";
import { type Checks, round } from "../src/engine/round";
import { saveUncovered } from "../src/engine/uncovered";
import { queueTemplate } from "./template";

const TESTS = [
	'import { expect, test } from "bun:test";',
	'test("adds", () => {',
	"\texpect(1 + 1).toBe(2);",
	"\texpect(2 + 2).toBe(4);",
	"});",
	'test("subtracts", () => {',
	"\texpect(2 - 1).toBe(1);",
	"});",
	"",
].join("\n");

let repo = "";
const fresh = queueTemplate("sonar-guard-", { "tests/sum.test.ts": TESTS, "tests/other.test.ts": TESTS, "bunfig.toml": "" });
const run = (args: string[]) => {
	const done = Bun.spawnSync(["git", ...args], { cwd: repo });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};
// A branch from main with one commit: these files written, or removed when null; its message the branch's name, then `said`.
function branch(name: string, files: Record<string, string | null>, said = ""): void {
	run(["checkout", "-q", "-b", name, "main"]);
	for (const [file, content] of Object.entries(files)) {
		if (content === null) run(["rm", "-q", file]);
		else {
			mkdirSync(dirname(join(repo, file)), { recursive: true });
			writeFileSync(join(repo, file), content);
		}
	}
	run(["add", "-A"]);
	run(["commit", "-q", "-m", said ? `${name}\n\n${said}` : name]);
	run(["checkout", "-q", "main"]);
}

const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };
const checks: Checks = { gate: async () => green, full: async () => green, again: async () => green };
let told: { branch: string; text: string }[] = [];
const tell = async (name: string, text: string) => void told.push({ branch: name, text });
const next = () => round(repo, queueWorktree(repo), waiting(), checks, tell);

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	repo = fresh();
	saveUncovered({ landings: [], halted: null });
	told = [];
});

test("a branch that skips a test is refused at the door, and set aside by a round; its session hears the file and how to say it", async () => {
	const base = run(["rev-parse", "main"]);
	branch("feat/skip", { "tests/sum.test.ts": TESTS.replace('test("subtracts"', 'test.skip("subtracts"') });
	expect(await weakenedRefusal(repo, "feat/skip")).toContain("tests/sum.test.ts");
	enqueue("feat/skip");
	expect(await next()).toEqual({ landed: [], setAside: ["feat/skip"], unsettled: "", weakened: ["feat/skip"] });
	const [said] = told;
	expect(said?.branch).toBe("feat/skip");
	expect(said?.text).toContain("tests/sum.test.ts");
	expect(said?.text).toContain("Test-change:");
	expect(run(["rev-parse", "main"])).toBe(base);
});

test("checks taken out of a test file, a test file removed and a file that sets the tests changed are each refused", async () => {
	branch("feat/fewer", { "tests/sum.test.ts": TESTS.replace("\texpect(2 + 2).toBe(4);\n", "") });
	branch("feat/removed", { "tests/other.test.ts": null });
	branch("feat/settings", { "bunfig.toml": '[test]\npreload = ["./nothing.ts"]\n' });
	branch("feat/more", { "tests/sum.test.ts": TESTS.replace("\texpect(2 - 1).toBe(1);\n", "\texpect(2 - 1).toBe(1);\n\texpect(3 - 1).toBe(2);\n") });
	expect(await weakenedRefusal(repo, "feat/fewer")).toContain("tests/sum.test.ts");
	expect(await weakenedRefusal(repo, "feat/removed")).toContain("tests/other.test.ts");
	expect(await weakenedRefusal(repo, "feat/settings")).toContain("bunfig.toml");
	// More checks weaken nothing.
	expect(await weakenedRefusal(repo, "feat/more")).toBe("");
});

test("a change said in a commit lands, and its session and main's hear the reason", async () => {
	branch(
		"feat/said",
		{ "tests/sum.test.ts": TESTS.replace("\texpect(2 + 2).toBe(4);\n", "") },
		"Test-change: tests/sum.test.ts: the second sum checked the same thing as the first.",
	);
	expect(await weakenedRefusal(repo, "feat/said")).toBe("");
	enqueue("feat/said");
	const outcome = await next();
	expect(outcome.landed).toEqual(["feat/said"]);
	const heard = told.map((each) => each.text).join("\n");
	expect(heard).toContain("tests/sum.test.ts");
	expect(heard).toContain("the second sum checked the same thing as the first.");
});

// The guard's message asks for the line "in a commit": an empty one (git commit --allow-empty) replays, and stays in main.
test("a change said in an empty last commit lands, with that commit in main", async () => {
	branch("feat/empty", { "tests/sum.test.ts": TESTS.replace("\texpect(2 + 2).toBe(4);\n", "") });
	run(["checkout", "-q", "feat/empty"]);
	run(["commit", "-q", "--allow-empty", "-m", "Tests\n\nTest-change: tests/sum.test.ts: the second sum checked the same thing as the first."]);
	run(["checkout", "-q", "main"]);
	expect(await weakenedRefusal(repo, "feat/empty")).toBe("");
	enqueue("feat/empty");
	expect(await next()).toEqual({ landed: ["feat/empty"], setAside: [], unsettled: "" });
	expect(run(["log", "--format=%s", "main"]).split("\n")).toEqual(["Tests", "feat/empty", "start"]);
	expect(told.map((each) => each.text).join("\n")).toContain("the second sum checked the same thing as the first.");
});

test("a change said for another file does not cover this one", async () => {
	branch("feat/elsewhere", { "tests/sum.test.ts": TESTS.replace('test("adds"', 'test.only("adds"') }, "Test-change: tests/other.test.ts: unrelated.");
	expect(await weakenedRefusal(repo, "feat/elsewhere")).toContain("tests/sum.test.ts");
});
