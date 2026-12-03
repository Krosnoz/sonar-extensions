// What keeps a branch out of the merge queue (tools/queue/refusal.ts), in a throwaway repository: a branch main has
// already, as it is or replayed under other ids, brings nothing; a branch with new work, or withdrawn by a revert then
// put back, goes in.

import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitTooOld, refusal } from "../src/engine/refusal";

test("a git older than 2.45 is refused with the version it needs; a newer one passes, whatever follows its number", () => {
	expect(gitTooOld("git version 2.34.1")).toBe('The merge queue needs git 2.45 or later: this computer has "git version 2.34.1".');
	expect(gitTooOld("git version 2.44.9")).toStartWith("The merge queue needs git 2.45 or later");
	expect(gitTooOld("")).toStartWith("The merge queue needs git 2.45 or later");
	expect(gitTooOld("git version 2.45.0")).toBe("");
	expect(gitTooOld("git version 2.56.1.windows.1")).toBe("");
	expect(gitTooOld("git version 3.0.0")).toBe("");
});

const repo = mkdtempSync(join(tmpdir(), "sonar-refusal-"));
// Its own git, by Bun.spawnSync rather than tests/support/shared/repository.ts: the file then runs on its own, out of the one
// process of the files that start none (tools/verify.ts). Run in that process, its git commands made the usage tests
// miss their time limit.
const git = (...args: string[]) => {
	const done = Bun.spawnSync(["git", "-c", "user.name=Queue", "-c", "user.email=queue@test", ...args], { cwd: repo });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};
// A branch from main with one commit writing this file; its head.
const branch = (name: string, file: string) => {
	git("switch", "-qc", name, "main");
	writeFileSync(join(repo, file), `${name}\n`);
	git("add", "-A");
	git("commit", "-qm", name);
	git("switch", "-q", "main");
	return git("rev-parse", name);
};
// The commit replayed on main under another id, as the queue does. -x: on main's same parent, in the same second, git
// would make the very same commit.
const replay = (head: string) => git("cherry-pick", "-x", head);

// 20/10/2026: feat/false-message, landed at 09:00, was put in the queue again at 09:31 and ran a round for nothing.
test("a branch already in main, replayed under other ids, is refused; new work and a withdrawn branch put back go in", () => {
	git("init", "-q", "-b", "main");
	writeFileSync(join(repo, "a.txt"), "one\n");
	git("add", "-A");
	git("commit", "-qm", "start");

	expect(refusal(repo, "feat/nope")).toBe("No branch feat/nope.");
	git("branch", "feat/same");
	expect(refusal(repo, "feat/same")).toBe("feat/same has no commit that main lacks.");

	const replayed = branch("feat/replayed", "replayed.txt");
	expect(refusal(repo, "feat/replayed")).toBe("");
	replay(replayed);
	expect(refusal(repo, "feat/replayed")).toBe("feat/replayed brings nothing to main: its changes are already there, landed under other commits.");

	branch("feat/new", "new.txt");
	expect(refusal(repo, "feat/new")).toBe("");

	// Withdrawn by a revert: put back as it was, git cherry finds its patch in main, but merging it brings its changes
	// again; so does the branch rebased as the queue tells.
	const withdrawn = branch("feat/withdrawn", "withdrawn.txt");
	replay(withdrawn);
	git("revert", "--no-edit", "HEAD");
	expect(git("cherry", "main", "feat/withdrawn")).toStartWith("-");
	expect(refusal(repo, "feat/withdrawn")).toBe("");
	git("switch", "-q", "feat/withdrawn");
	git("rebase", "-q", "--reapply-cherry-picks", "main");
	git("switch", "-q", "main");
	expect(refusal(repo, "feat/withdrawn")).toBe("");
}, 60_000);
