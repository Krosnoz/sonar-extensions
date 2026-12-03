// The runner's lock is taken over once its holder has not touched it for 2 minutes (src/engine/runner.ts#run): a PC that
// sleeps during a gate. The new runner lands the branch. The old one wakes: it no longer holds the lock, so it stops
// before it acts on its gate's verdict (`whileHeld`), rather than land the same branch again, tell its session twice and
// note the landing twice for the pass behind. Two orders: it wakes after the new runner ended, or while the new runner
// is still in its own gate.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Verdict } from "../src/engine/checks";
import { enqueue, queueDir } from "../src/engine/entries";
import type { Checks } from "../src/engine/round";
import { run as runQueue } from "../src/engine/runner";
import { saveUncovered, uncovered } from "../src/engine/uncovered";

const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };
// The full pass behind the landings waits for its hour (src/engine/behind.ts#dueBehind): the runners' clock is two days
// ahead, so the pass runs right after the landing, and no branch is told late meanwhile.
const now = () => new Date(Date.now() + 48 * 3_600_000);
const lateMs = 10 * 365 * 24 * 3_600_000;
const lock = () => join(queueDir(), "runner.lock");

// A repository with one branch waiting in the queue.
function repoWith(branch: string): string {
	const repo = mkdtempSync(join(tmpdir(), "sonar-lock-lost-"));
	const git = (args: string[]) => {
		const done = Bun.spawnSync(["git", ...args], { cwd: repo });
		if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	};
	git(["init", "-q", "-b", "main"]);
	git(["config", "user.email", "queue@test"]);
	git(["config", "user.name", "Queue"]);
	mkdirSync(join(repo, "docs"));
	writeFileSync(join(repo, "docs", "debt.md"), "## Totals\n");
	writeFileSync(join(repo, "a.txt"), "a\n");
	git(["add", "-A"]);
	git(["commit", "-q", "-m", "start"]);
	git(["checkout", "-q", "-b", branch]);
	writeFileSync(join(repo, `${branch.replace("feat/", "")}.txt`), "change\n");
	git(["add", "-A"]);
	git(["commit", "-q", "-m", branch]);
	git(["checkout", "-q", "main"]);
	saveUncovered({ landings: [], halted: null });
	enqueue(branch, "agent-1");
	return repo;
}

// A gate that waits for its release, and says when it started.
function heldGate() {
	const released = Promise.withResolvers<void>();
	const inGate = Promise.withResolvers<void>();
	const checks: Checks = {
		gate: async () => {
			inGate.resolve();
			await released.promise;
			return green;
		},
		full: async () => green,
		again: async () => green,
	};
	return { checks, inGate: inGate.promise, release: () => released.resolve() };
}

// The PC slept long enough in the first runner's gate for its lock to go stale.
const staleLock = () => {
	const stale = new Date(Date.now() - 3 * 60_000);
	utimesSync(lock(), stale, stale);
};

test("a runner whose lock was taken over during its gate does not land its batch a second time", async () => {
	const repo = repoWith("feat/menu");
	const told: string[] = [];
	const tell = async (branch: string, text: string) => void told.push(`${branch}: ${text}`);
	const sleepy = heldGate();
	const first = runQueue(repo, { checks: sleepy.checks, tell, now, lateMs });
	await sleepy.inGate;
	staleLock();

	// Meanwhile an agent's `bun run queue` starts a runner: it takes the stale lock over and lands the branch.
	const fast: Checks = { gate: async () => green, full: async () => green, again: async () => green };
	await runQueue(repo, { checks: fast, tell, now, lateMs });
	const landedOnce = told.filter((each) => each.startsWith("feat/menu: ")).length;
	expect(landedOnce).toBe(1);

	// The PC wakes: the first runner ends its gate.
	sleepy.release();
	await first;
	const toldBranch = told.filter((each) => each.startsWith("feat/menu: "));
	expect({ toldBranch: toldBranch.length, landingsNoted: uncovered().landings.length }).toEqual({ toldBranch: 1, landingsNoted: 0 });
}, 60_000);

test("a runner that wakes while the new holder is in its gate leaves it the lock and the landing", async () => {
	const repo = repoWith("feat/footer");
	const told: string[] = [];
	const tell = async (branch: string, text: string) => void told.push(`${branch}: ${text}`);
	const sleepy = heldGate();
	const first = runQueue(repo, { checks: sleepy.checks, tell, now, lateMs });
	await sleepy.inGate;
	staleLock();
	const second = heldGate();
	const taking = runQueue(repo, { checks: second.checks, tell, now, lateMs });
	await second.inGate;
	const holder = readFileSync(lock(), "utf8");

	// The first runner wakes while the second is still in its gate: it stops, and the lock stays the second's.
	sleepy.release();
	await first;
	expect({ told: told.filter((each) => each.startsWith("feat/footer: ")).length, lock: existsSync(lock()) && readFileSync(lock(), "utf8") }).toEqual({
		told: 0,
		lock: holder,
	});
	second.release();
	await taking;
	expect(told.filter((each) => each.startsWith("feat/footer: ")).length).toBe(1);
}, 60_000);
