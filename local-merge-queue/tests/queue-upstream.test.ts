// The merge queue (src/queue.ts) with main following a remote branch, as GitHub's: a landing goes there; a pull request
// merged there comes into main before a round, and its branch lands without being replayed; main and its remote apart,
// nothing lands, and the log says why; the remote out of reach, the queue goes on.

import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueWorktree } from "../src/engine/candidate";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, waiting } from "../src/engine/entries";
import { type Checks, round } from "../src/engine/round";

let repo = "";
let remote = "";
const run = (args: string[], cwd = repo) => {
	const done = Bun.spawnSync(["git", "-c", "user.email=queue@test", "-c", "user.name=Queue", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};
// A commit writing one file, in a folder on its current branch.
const commit = (cwd: string, file: string) => {
	writeFileSync(join(cwd, file), `${file}\n`);
	run(["add", "-A"], cwd);
	run(["commit", "-q", "-m", file], cwd);
};
// Another computer's clone of the remote, as GitHub's own copy, where a pull request is merged.
const clone = () => {
	const there = mkdtempSync(join(tmpdir(), "sonar-upstream-clone-"));
	run(["clone", "-q", remote, there], tmpdir());
	return there;
};

const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };
const checks: Checks = { gate: async () => green, full: async () => green, again: async () => green };
const told: { branch: string; text: string }[] = [];
const next = async () => round(repo, queueWorktree(repo), waiting(), checks, async (branch, text) => void told.push({ branch, text }));

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	told.length = 0;
	remote = mkdtempSync(join(tmpdir(), "sonar-upstream-"));
	run(["init", "-q", "--bare", "-b", "main"], remote);
	repo = mkdtempSync(join(tmpdir(), "sonar-queue-"));
	run(["init", "-q", "-b", "main"]);
	// The queue replays commits in its own worktree: it needs a name.
	run(["config", "user.email", "queue@test"]);
	run(["config", "user.name", "Queue"]);
	commit(repo, "a.txt");
	run(["remote", "add", "origin", remote]);
	run(["push", "-q", "-u", "origin", "main"]);
});

test("a landing goes to main's remote branch", async () => {
	run(["checkout", "-q", "-b", "feat/b"]);
	commit(repo, "b.txt");
	run(["checkout", "-q", "main"]);
	enqueue("feat/b");
	expect(await next()).toEqual({ landed: ["feat/b"], setAside: [], unsettled: "" });
	expect(run(["rev-parse", "main"], remote)).toBe(run(["rev-parse", "main"]));
}, 60_000);

test("a pull request merged on the remote comes into main first; its branch lands without being replayed", async () => {
	run(["checkout", "-q", "-b", "fix/issue-4"]);
	commit(repo, "fix.txt");
	run(["push", "-q", "origin", "fix/issue-4"]);
	run(["checkout", "-q", "main"]);
	const there = clone();
	run(["merge", "-q", "--no-ff", "-m", "Merge pull request #5", "origin/fix/issue-4"], there);
	run(["push", "-q", "origin", "main"], there);
	enqueue("fix/issue-4");
	expect(await next()).toEqual({ landed: ["fix/issue-4"], setAside: [], unsettled: "" });
	expect(run(["log", "-1", "--format=%s", "main"])).toBe("Merge pull request #5");
	expect(run(["rev-parse", "main"])).toBe(run(["rev-parse", "main"], remote));
}, 60_000);

test("main and its remote branch apart: nothing lands, and why", async () => {
	commit(repo, "here.txt");
	const there = clone();
	commit(there, "there.txt");
	run(["push", "-q", "origin", "main"], there);
	run(["checkout", "-q", "-b", "feat/b"]);
	commit(repo, "b.txt");
	run(["checkout", "-q", "main"]);
	enqueue("feat/b");
	const outcome = await next();
	expect(outcome.landed).toEqual([]);
	expect(outcome.unsettled).toStartWith("main and its remote branch went apart");
	expect(waiting().map((entry) => entry.branch)).toEqual(["feat/b"]);
}, 60_000);

test("a remote that cannot be read (no network, GitHub down) holds nothing back; the main session hears main was not sent", async () => {
	run(["remote", "set-url", "origin", join(tmpdir(), `sonar-no-remote-${crypto.randomUUID()}`)]);
	run(["checkout", "-q", "-b", "feat/b"]);
	commit(repo, "b.txt");
	run(["checkout", "-q", "main"]);
	enqueue("feat/b");
	expect(await next()).toEqual({ landed: ["feat/b"], setAside: [], unsettled: "" });
	expect(told.find((each) => each.branch === "main" && each.text.includes("n'a pas rejoint sa branche distante"))).toBeDefined();
}, 60_000);
