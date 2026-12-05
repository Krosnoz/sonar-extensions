// At Sonar's start, the extension starts the queue's runner again when work is left for it (src/server.ts#resumeQueue,
// `bun queue.js --resume`): a runner the computer's restart ended used to stay gone until a branch was put in the
// queue, and the landings waited uncovered, the night's full pass with them. Nothing left, a halt, or a runner at work:
// no runner starts.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json } from "@sonar/extension";
import { fakeServer } from "@sonar/extension/testing";
import { resumeQueue, startQueue } from "../src/server";
import { queueTemplate } from "./template";

const card = JSON.parse(readFileSync(new URL("../extension.json", import.meta.url), "utf8"));
const script = join(import.meta.dir, "..", "src", "queue.ts");
const repo = queueTemplate("merge-queue-resume-", { "a.txt": "one\n" })();
const COMMANDS = { gate: ["bun", "-e", "0"], full: ["bun", "-e", "0"], again: ["bun", "-e", "0"] };

// The hour of the full pass, twelve hours from now: a runner with a landing to cover waits for it, and runs no check.
const later = new Date(Date.now() + 12 * 3600_000);
const fullAt = `${String(later.getHours()).padStart(2, "0")}:00`;
// A landing no full pass has covered yet, made now.
const landing = { base: "a".repeat(40), head: "b".repeat(40), at: new Date().toISOString(), branches: [{ branch: "feat/t", head: "b".repeat(40) }] };

const started: number[] = [];
afterAll(() => {
	for (const pid of started) {
		try {
			process.kill(pid);
		} catch {}
	}
});

// The extension's data folder and the queue's, with what the queue kept (`uncovered`) and a lock, if any.
function home(kept: { uncovered?: object; lock?: string }) {
	const dataDir = mkdtempSync(join(tmpdir(), "merge-queue-resume-"));
	const folder = join(dataDir, "queue");
	mkdirSync(folder, { recursive: true });
	if (kept.uncovered) writeFileSync(join(folder, "uncovered.json"), JSON.stringify(kept.uncovered));
	if (kept.lock) writeFileSync(join(folder, "runner.lock"), kept.lock);
	const settings: Json = { repo, ...COMMANDS, fullAt, port: 1 };
	return { dataDir, folder, bench: fakeServer({ card, settings, dataDir }) };
}

// The process of the runner that holds the lock, once it took it.
async function runnerOf(folder: string): Promise<number> {
	const until = Date.now() + 20_000;
	while (Date.now() < until) {
		const [pid = ""] = existsSync(join(folder, "runner.lock")) ? readFileSync(join(folder, "runner.lock"), "utf8").split("\n") : [];
		if (Number(pid) > 0) return Number(pid);
		await Bun.sleep(50);
	}
	throw new Error("no runner took the lock");
}

test("Sonar starts with a landing to cover and no runner: the runner starts again", async () => {
	const { bench, folder } = home({ uncovered: { landings: [landing], halted: null } });
	await bench.start((api) => startQueue(api, script));
	const pid = await runnerOf(folder);
	started.push(pid);
	expect(pid).not.toBe(process.pid);
}, 30_000);

test("nothing waits and no landing is to cover: no runner starts", async () => {
	const { bench, dataDir, folder } = home({});
	await bench.start((api) => startQueue(api, script));
	await resumeQueue(script, dataDir);
	expect(existsSync(join(folder, "runner.lock"))).toBe(false);
}, 30_000);

test("the queue halted: no runner starts, a human decides first", async () => {
	const { bench, dataDir, folder } = home({ uncovered: { landings: [landing], halted: { at: "b".repeat(40), why: "Red." } } });
	await bench.start((api) => startQueue(api, script));
	await resumeQueue(script, dataDir);
	expect(existsSync(join(folder, "runner.lock"))).toBe(false);
}, 30_000);

test("a runner at work: no second one starts", async () => {
	const lock = `${process.pid}\n${new Date().toISOString()} test`;
	const { bench, dataDir, folder } = home({ uncovered: { landings: [landing], halted: null }, lock });
	await bench.start((api) => startQueue(api, script));
	await resumeQueue(script, dataDir);
	expect(readFileSync(join(folder, "runner.lock"), "utf8")).toBe(lock);
}, 30_000);
