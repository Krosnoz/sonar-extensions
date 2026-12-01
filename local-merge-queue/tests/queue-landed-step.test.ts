// The merge queue's step after a landing (tools/queue/landed-step.ts): the command hears the landing in
// SONAR_QUEUE_LANDED, the runner's log keeps its last line, and a command that fails or outlasts its time blocks
// nothing. The setting `landed` through a round: without it, nothing runs after the landing; set, its command runs once
// main moved.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueWorktree } from "../src/engine/candidate";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, queueDir, waiting } from "../src/engine/entries";
import { type AfterLanding, afterLanding } from "../src/engine/landed-step";
import { type Checks, round } from "../src/engine/round";
import { saveUncovered } from "../src/engine/uncovered";
import { BASE, restoreSettings, writeSettings } from "./settings";
import { queueTemplate } from "./template";

const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };
const checks: Checks = { gate: async () => green, full: async () => green, again: async () => green };
let told: { branch: string; text: string }[] = [];
const tell = async (name: string, text: string) => void told.push({ branch: name, text });
afterEach(restoreSettings);

const logFile = () => join(queueDir(), "runner.log");
const lastLog = () => readFileSync(logFile(), "utf8").trim().split("\n").at(-1) ?? "";
const landing = { repo: "/somewhere/repo", base: "a".repeat(40), head: "b".repeat(40), landed: [{ branch: "feat/x", head: "b".repeat(40), by: "s-1" }] };
// A folder that holds the command's file.
const worktree = () => {
	const path = mkdtempSync(join(tmpdir(), "sonar-landed-step-"));
	writeFileSync(join(path, "step.txt"), "");
	return path;
};
const command = (code: string, stopAfterMs = 60_000): AfterLanding => ({ run: ["bun", "-e", code], needs: "step.txt", stopAfterMs });

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	saveUncovered({ landings: [], halted: null });
	rmSync(logFile(), { force: true });
	told = [];
});

test("the command hears the landing in SONAR_QUEUE_LANDED, and the runner's log keeps its last line", async () => {
	await afterLanding(worktree(), command("console.log('first'); console.log('heard ' + process.env.SONAR_QUEUE_LANDED)"), landing);
	const line = lastLog();
	expect(line).toContain("After the landing, bun -e console.log('first');");
	// After the command's name, its last line alone, and its time.
	const said = line.slice(line.indexOf("SONAR_QUEUE_LANDED): ") + "SONAR_QUEUE_LANDED): ".length);
	expect(said.slice(0, said.lastIndexOf(", "))).toBe(`heard ${JSON.stringify(landing)}`);
	expect(said).toMatch(/, [\d.]+ s\.$/);
});

test("a command that fails, or outlasts its time, is stopped and logged; the step ends all the same", async () => {
	await afterLanding(worktree(), command("console.error('broken'); process.exit(3)"), landing);
	expect(lastLog()).toMatch(/failed \(exit 3: broken\), [\d.]+ s\. Nothing else follows\.$/);
	await afterLanding(worktree(), command("setInterval(() => {}, 1000)", 500), landing);
	expect(lastLog()).toMatch(/failed \(stopped after 0\.5 s\), [\d.]+ s\. Nothing else follows\.$/);
});

test("a worktree without the command's file runs nothing", async () => {
	const path = mkdtempSync(join(tmpdir(), "sonar-landed-step-"));
	await afterLanding(path, command("console.log('ran')"), landing);
	expect(() => readFileSync(logFile(), "utf8")).toThrow();
});

const fresh = queueTemplate("sonar-landed-step-", { "a.txt": "one\n", "docs/debt.md": "| Lint warnings | 0 |\n" });
// A new repository with one branch waiting. Its own git, by Bun.spawnSync: the file then runs on its own process.
function oneWaiting(): string {
	const repo = fresh();
	const git = (args: string[]) => Bun.spawnSync(["git", ...args], { cwd: repo });
	git(["checkout", "-q", "-b", "feat/x", "main"]);
	writeFileSync(join(repo, "b.txt"), "two\n");
	git(["add", "-A"]);
	git(["commit", "-q", "-m", "feat/x: b.txt"]);
	git(["checkout", "-q", "main"]);
	enqueue("feat/x", "s-1");
	return repo;
}

// The setting's default: no command, so the round lands and writes no line of a step after it.
test("without the setting `landed`, a round lands and runs nothing after", async () => {
	const repo = oneWaiting();
	const outcome = await round(repo, queueWorktree(repo), waiting(), checks, tell);
	expect(outcome.landed).toEqual(["feat/x"]);
	expect(() => readFileSync(logFile(), "utf8")).toThrow();
}, 60_000);

test("with the setting `landed`, a round runs its command once main moved, and the log keeps its last line", async () => {
	writeSettings({ ...BASE, landed: { run: ["bun", "-e", "console.log('heard ' + JSON.parse(process.env.SONAR_QUEUE_LANDED).landed[0].branch)"] } });
	const repo = oneWaiting();
	const outcome = await round(repo, queueWorktree(repo), waiting(), checks, tell);
	expect(outcome.landed).toEqual(["feat/x"]);
	expect(lastLog()).toMatch(/After the landing, bun -e .*: heard feat\/x, [\d.]+ s\.$/);
}, 60_000);
