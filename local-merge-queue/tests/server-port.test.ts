// Sonar's merge queue port (src/server/port.ts), read as Sonar reads it, through the kit (each answer out of the
// contract's bounds fails the call): on the files the queue's own runner writes in a real round, in a throwaway
// repository, so that Sonar sees what the queue does; then on an empty folder, without a repository, and with a full
// check under way.

import { afterEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json, MergeQueueProvider, QueueNow } from "@sonar/extension";
import { fakeServer } from "@sonar/extension/testing";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, queueDir, waiting } from "../src/engine/entries";
import { logFile, run } from "../src/engine/runner";
import { queueData } from "../src/engine/settings";
import { saveUncovered } from "../src/engine/uncovered";
import { startQueue } from "../src/server";
import { restoreSettings } from "./settings";
import { nightOnceIdle, queueTemplate } from "./template";

const card = JSON.parse(readFileSync(new URL("../extension.json", import.meta.url), "utf8"));
const script = join(import.meta.dir, "..", "src", "queue.ts");

afterEach(restoreSettings);

// The port the extension filled, on `dataDir` with these settings.
async function portOf(settings: Json, dataDir = mkdtempSync(join(tmpdir(), "merge-queue-port-"))): Promise<MergeQueueProvider> {
	const bench = fakeServer({ card, settings, dataDir });
	await bench.start((api) => startQueue(api, script));
	const queue = bench.mergeQueue();
	if (!queue) throw new Error("The extension filled no merge queue.");
	return queue;
}

const fresh = queueTemplate("merge-queue-port-", { "a.txt": "one\n" });
const git = (args: string[], cwd: string) => {
	const done = Bun.spawnSync(["git", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
};
const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };

test("a real round of the queue, read by the port: under way, then ended, its rounds with the log's older ones", async () => {
	// The test files share one data folder: the state and the log other files' runners left there are not this round's.
	for (const entry of waiting()) leave(entry);
	for (const file of ["state.json", "runner.log"]) rmSync(join(queueDir(), file), { force: true });
	saveUncovered({ landings: [], halted: null });
	const repo = fresh();
	git(["checkout", "-q", "-b", "feat/b"], repo);
	writeFileSync(join(repo, "b.txt"), "b\n");
	git(["add", "-A"], repo);
	git(["commit", "-q", "-m", "feat/b: b.txt"], repo);
	git(["checkout", "-q", "main"], repo);
	enqueue("feat/b");
	// The extension's data folder is the queue's: its settings.json is the one the runner reads.
	const queue = await portOf({ repo }, queueData());
	let during: QueueNow | null = null;
	await run(repo, {
		checks: { gate: async () => ((during = await queue.now()), green), full: async () => green, again: async () => green },
		tell: async () => {},
		now: nightOnceIdle,
	});
	expect(during).toMatchObject({
		repo,
		phase: "verify",
		batch: { round: 1, branches: ["feat/b"], testing: [] },
		waiting: [{ branch: "feat/b" }],
		recent: [],
		runner: { pid: process.pid },
		check: null,
		worktree: `${queueDir()}/worktree`,
	});
	const ended = await queue.now();
	expect(ended).toMatchObject({ repo, phase: "stopped", batch: null, waiting: [], runner: null, check: null });
	expect(ended.recent).toEqual([expect.objectContaining({ round: 1, landed: ["feat/b"], setAside: [], unsettled: "" })]);
	// The runner's log names the same round, a second later at most: counted once.
	expect(readFileSync(logFile(), "utf8")).toContain("Landed: feat/b. Set aside: none.");
	expect((await queue.rounds())?.rounds).toEqual([{ at: Date.parse(ended.recent[0]?.at ?? ""), landed: ["feat/b"], setAside: [] }]);
	appendFileSync(logFile(), "01/10/2026 10:00:00 Landed: feat/old. Set aside: feat/bad, feat/worse.\n");
	expect(await queue.rounds()).toEqual({
		repo,
		rounds: [
			{ at: new Date(2026, 9, 1, 10).getTime(), landed: ["feat/old"], setAside: ["feat/bad", "feat/worse"] },
			{ at: Date.parse(ended.recent[0]?.at ?? ""), landed: ["feat/b"], setAside: [] },
		],
	});
}, 60_000);

test("the queue read by Sonar's server never holds its thread on a file", async () => {
	const folder = mkdtempSync(join(tmpdir(), "merge-queue-apart-"));
	const [lock, progress] = [join(folder, "verify.lock"), join(folder, "progress.json")];
	mkdirSync(join(folder, "queue", "entries"), { recursive: true });
	writeFileSync(join(folder, "queue", "entries", "1-1.json"), JSON.stringify({ branch: "feat/a", at: "2026-12-01T10:00:00.000Z" }));
	writeFileSync(join(folder, "queue", "runner.log"), "01/10/2026 10:00:00 Landed: feat/old. Set aside: none.\n");
	for (const file of [lock, join(folder, "queue", "runner.lock")]) writeFileSync(file, `${process.pid}\n`);
	writeFileSync(progress, "{}");
	const queue = await portOf({ repo: "/work/shop", folder: join(folder, "queue"), checkLock: lock, checkProgress: progress });
	const held = (["readFileSync", "readdirSync", "statSync", "existsSync"] as const).map((name) => spyOn(fs, name));
	try {
		expect(await queue.now()).toMatchObject({ waiting: [{ branch: "feat/a" }], runner: { pid: process.pid }, check: { pid: process.pid } });
		expect((await queue.rounds())?.rounds).toHaveLength(1);
		// Not /proc: Linux answers it from memory, never from a disk (../src/lib/processes/alive.ts).
		const read = held.flatMap((each) => each.mock.calls.map(([path]) => String(path)));
		expect(read.filter((path) => !path.startsWith("/proc/"))).toEqual([]);
	} finally {
		for (const each of held) each.mockRestore();
	}
});

test("without a repository set, the queue is empty and at rest, and has no rounds", async () => {
	const queue = await portOf(null);
	expect(await queue.now()).toEqual({ phase: "idle", batch: null, waiting: [], recent: [], runner: null, check: null, worktree: "" });
	expect(await queue.rounds()).toBeNull();
});

test("a repository set and a queue that never ran: at rest, no branch, no round", async () => {
	const dataDir = mkdtempSync(join(tmpdir(), "merge-queue-port-"));
	const queue = await portOf({ repo: "/work/shop" }, dataDir);
	expect(await queue.now()).toEqual({
		repo: "/work/shop",
		phase: "idle",
		batch: null,
		waiting: [],
		recent: [],
		runner: null,
		check: null,
		worktree: `${dataDir}/queue/worktree`,
	});
	expect(await queue.rounds()).toEqual({ repo: "/work/shop", rounds: [] });
});

test("a full check that holds its lock: its process, folder and progress; another check's progress, or one out of bounds, is left out", async () => {
	const folder = mkdtempSync(join(tmpdir(), "merge-queue-check-"));
	const lock = join(folder, "verify.lock");
	const progressFile = join(folder, "progress.json");
	const since = "2026-12-01T10:00:00.000Z";
	writeFileSync(lock, `${process.pid}\n${since}\n/work/shop\n`);
	const progress = (pid: number, name = "tests/a.test.ts") => ({
		pid,
		folder: "/work/shop",
		since,
		jobs: 2,
		phase: "tests",
		files: [{ name, state: "green", seconds: 1.5 }],
		expected: { "tests/a.test.ts": 2 },
		endedAt: null,
	});
	writeFileSync(progressFile, JSON.stringify(progress(process.pid)));
	const queue = await portOf({ repo: "/work/shop", folder: join(folder, "queue"), checkLock: lock, checkProgress: progressFile });
	expect((await queue.now()).check).toEqual({
		pid: process.pid,
		since,
		folder: "/work/shop",
		progress: { jobs: 2, phase: "tests", files: [{ name: "tests/a.test.ts", state: "green", seconds: 1.5 }], expected: { "tests/a.test.ts": 2 }, endedAt: null },
	});
	writeFileSync(progressFile, JSON.stringify(progress(process.pid + 1)));
	expect((await queue.now()).check?.progress).toBeNull();
	writeFileSync(progressFile, JSON.stringify(progress(process.pid, "x".repeat(1001))));
	expect((await queue.now()).check).toMatchObject({ pid: process.pid, progress: null });
	// A file of entries unreadable, or a folder of entries missing, is no branch.
	mkdirSync(join(folder, "queue", "entries"), { recursive: true });
	writeFileSync(join(folder, "queue", "entries", "1-1.json"), "{ half");
	expect((await queue.now()).waiting).toEqual([]);
});
