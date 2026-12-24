// The agents' tool `queue` (src/server/tool.ts) and the port's `enqueue` (src/server/port.ts), by which Sonar gives a
// branch: the queue's command run from the session's folder, with its conversation's id. A runner already at work (a
// lock this test holds) keeps the command from starting another. A fake Sonar answers the two routes the command asks
// to name the session (src/engine/notify.ts#caller).

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json } from "@sonar/extension";
import { fakeServer } from "@sonar/extension/testing";
import { queueMark } from "../src/lib/queue-message";
import { startQueue } from "../src/server";
import { entriesOf } from "../src/server/files";
import { queueTemplate } from "./template";

const card = JSON.parse(readFileSync(new URL("../extension.json", import.meta.url), "utf8"));
const script = join(import.meta.dir, "..", "src", "queue.ts");
const CALLER = { handle: "s-1", sessionId: "conversation-1", project: "shop" };

const repo = queueTemplate("merge-queue-tool-", { "a.txt": "one\n" })();
const git = (...args: string[]) => {
	const done = Bun.spawnSync(["git", ...args], { cwd: repo });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
};
const read = (...args: string[]) => {
	const env = { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com" };
	return Bun.spawnSync(["git", ...args], { cwd: repo, env }).stdout.toString().trim();
};
git("checkout", "-q", "-b", "feat/t");
writeFileSync(join(repo, "t.txt"), "t\n");
git("add", "-A");
git("commit", "-q", "-m", "feat/t: t.txt");
git("checkout", "-q", "main");

const sonar = Bun.serve({
	port: 0,
	fetch: (request) => {
		const { pathname } = new URL(request.url);
		if (pathname === "/api/sessions") return Response.json([{ handle: "s-1", worktree: repo, branch: "main" }]);
		if (pathname === "/api/session-info") return Response.json({ sessionId: "conversation-1" });
		return new Response("", { status: 404 });
	},
});
afterAll(() => sonar.stop(true));
const port = sonar.port ?? 0;

// The bench, its session s-1 in the repository, and the queue's folder with a runner at work.
async function started(settings: Json) {
	const dataDir = mkdtempSync(join(tmpdir(), "merge-queue-tool-"));
	const folder = join(dataDir, "queue");
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "runner.lock"), String(process.pid));
	const bench = fakeServer({ card, settings, dataDir });
	bench.sessions.push({ handle: "s-1", sessionId: "conversation-1", name: "Tool", project: "shop", folder: repo, working: true });
	await bench.start((api) => startQueue(api, script));
	return { bench, folder };
}

const COMMANDS = { gate: ["bun", "-e", "0"], full: ["bun", "-e", "0"], again: ["bun", "-e", "0"] };

test("a branch put in the queue: its entry, by the calling session, and the waiting line to say", async () => {
	const { bench, folder } = await started({ repo, ...COMMANDS, port });
	const answer = await bench.call("local-merge-queue_queue", { branch: "feat/t" }, CALLER);
	expect(answer.isError).toBe(false);
	expect(answer.text).toContain("feat/t waits in the merge queue.");
	expect(answer.text).toContain("Session s-1 will be told when it lands, is set aside, or the queue stops.");
	expect(answer.text).toContain(`${queueMark("waiting")} In the merge queue: feat/t, place 1 of 1`);
	expect(await entriesOf(folder)).toEqual([{ branch: "feat/t", at: expect.any(String) }]);
	// The session is named by the conversation's id the tool gave the command.
	const [name = ""] = readdirSync(join(folder, "entries"));
	expect(JSON.parse(readFileSync(join(folder, "entries", name), "utf8")).by).toBe("s-1");
	// Without a branch: the branches waiting.
	const list = await bench.call("local-merge-queue_queue", {}, CALLER);
	expect(list.text).toStartWith("1. feat/t (since ");
	expect(list.text).toContain("The runner is at work.");
}, 30_000);

test("a branch the queue refuses: its refusal, as the command says it", async () => {
	const { bench, folder } = await started({ repo, ...COMMANDS, port });
	expect(await bench.call("local-merge-queue_queue", { branch: "feat/none" }, CALLER)).toEqual({ text: "No branch feat/none.", isError: false });
	expect(await entriesOf(folder)).toEqual([]);
}, 30_000);

test("a branch Sonar gives (a project's merge method \"queue\"): taken at the commit announced, for the session of its conversation; refused, the queue's reason", async () => {
	const { bench, folder } = await started({ repo, ...COMMANDS, port });
	const queue = bench.mergeQueue();
	// A commit comes on the branch after Sonar verified it: the queue is handed the one announced.
	const announced = read("rev-parse", "feat/t");
	git("branch", "-f", "feat/t", read("commit-tree", "feat/t^{tree}", "-p", "feat/t", "-m", "feat/t: later"));
	expect(await queue?.enqueue?.({ branch: "feat/t", folder: repo, sessionId: "conversation-1", head: announced })).toBe("");
	expect(await entriesOf(folder)).toEqual([{ branch: "feat/t", at: expect.any(String) }]);
	const [name = ""] = readdirSync(join(folder, "entries"));
	expect(JSON.parse(readFileSync(join(folder, "entries", name), "utf8"))).toMatchObject({ by: "s-1", head: announced });
	expect(await queue?.enqueue?.({ branch: "feat/none", folder: repo, sessionId: null, head: announced })).toBe("No branch feat/none.");
	expect(await entriesOf(folder)).toHaveLength(1);
}, 30_000);

test("without settings: the queue's refusal says where to set the repository", async () => {
	const { bench } = await started(null);
	expect(await bench.call("local-merge-queue_queue", { branch: "feat/t" }, CALLER)).toEqual({
		text: `No repository set for the merge queue: write "repo" in the extension's settings (extensions.local-merge-queue of Sonar's config.json), taken at Sonar's next start.`,
		isError: false,
	});
}, 30_000);
