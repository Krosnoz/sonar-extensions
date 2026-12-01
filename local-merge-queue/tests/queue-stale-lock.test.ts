// A round stopped half-way (its time limit, the PC short of memory) can leave git's lock in the queue's worktree. Every
// round after it then failed to build its candidate, and set each branch aside as a conflict (06/11/2026, three times).

import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, queueWorktree } from "../src/engine/candidate";
import { leave, waiting } from "../src/engine/entries";

let repo = "";
const run = (args: string[], cwd = repo) => {
	const done = Bun.spawnSync(["git", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	repo = mkdtempSync(join(tmpdir(), "sonar-queue-lock-"));
	run(["init", "-q", "-b", "main"]);
	run(["config", "user.email", "queue@test"]);
	run(["config", "user.name", "Queue"]);
	writeFileSync(join(repo, "a.txt"), "one\n");
	run(["add", "-A"]);
	run(["commit", "-q", "-m", "start"]);
	run(["checkout", "-q", "-b", "feat/b"]);
	writeFileSync(join(repo, "b.txt"), "b\n");
	run(["add", "-A"]);
	run(["commit", "-q", "-m", "feat/b: b.txt"]);
	run(["checkout", "-q", "main"]);
}, 60_000);

test("a lock left by a round stopped half-way: the next round builds its candidate, no branch set aside", () => {
	const path = queueWorktree(repo);
	writeFileSync(run(["rev-parse", "--path-format=absolute", "--git-path", "index.lock"], path), "");
	expect(build(repo, path, ["feat/b"])).toMatchObject({ applied: ["feat/b"], conflicts: [] });
	expect(run(["ls-files"], path).split("\n")).toEqual(["a.txt", "b.txt"]);
}, 60_000);

test("a cherry-pick left open with its lock: the next round still builds its candidate", () => {
	run(["checkout", "-q", "-b", "feat/c", "main"]);
	writeFileSync(join(repo, "a.txt"), "c\n");
	run(["commit", "-q", "-am", "feat/c: a.txt"]);
	run(["checkout", "-q", "main"]);
	writeFileSync(join(repo, "a.txt"), "main\n");
	run(["commit", "-q", "-am", "main: a.txt"]);
	const path = queueWorktree(repo);
	run(["reset", "-q", "--hard", "main"], path);
	// The round stopped inside a conflict: the cherry-pick stays open, then a git cut short leaves its lock.
	expect(Bun.spawnSync(["git", "cherry-pick", "feat/c"], { cwd: path }).exitCode).not.toBe(0);
	writeFileSync(run(["rev-parse", "--path-format=absolute", "--git-path", "index.lock"], path), "");
	expect(build(repo, path, ["feat/b"])).toMatchObject({ applied: ["feat/b"], conflicts: [] });
}, 60_000);
