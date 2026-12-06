// Whom the merge queue tells what it did (src/engine/notify.ts), through a server that answers as Sonar's, with its
// choice of sessions for any merge command (branchHearers of @sonar/git): the session
// of this PC in the branch's folder, never a session on Anthropic's cloud listed with its project's folder; a branch of
// the cloud, without a folder of this PC, tells the cloud session working on it.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listedWorktrees } from "../src/lib/git/worktrees";
import { branchHearers } from "./sonar";

const repo = mkdtempSync(join(tmpdir(), "sonar-queue-notify-")).replaceAll("\\", "/");
for (const args of [
	["init", "-b", "main"],
	["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "init"],
]) {
	expect(Bun.spawnSync(["git", ...args], { cwd: repo }).exitCode).toBe(0);
}

// The cloud session comes first, as the fleet may list it: its worktree is its project's folder.
const sessions = [
	{
		handle: "c-1",
		name: "Cloud",
		project: "p",
		topic: "",
		worktree: repo,
		branch: "claude/fix",
		busy: false,
		waiting: false,
		cloud: "https://claude.ai/code/session_01x",
	},
	{ handle: "s-1", name: "Main", project: "p", topic: "", worktree: repo, branch: "main", busy: false, waiting: false, cloud: null },
	// A session that delegated a task: it works in a folder of its own, and puts the task's branch in the queue.
	{ handle: "s-2", name: "Parent", project: "p", topic: "", worktree: `${repo}-parent`, branch: "feat/parent", busy: false, waiting: false, cloud: null },
];
// Each session's Claude Code conversation, as its sheet gives it.
const conversations: Record<string, string> = { "s-1": "claude-1", "s-2": "claude-2" };
let told: { handle: string; text: string }[] = [];
// What each route got as its caller's token, at its last call.
let carried: Record<string, string | null> = {};
const server = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: async (request) => {
		const url = new URL(request.url);
		carried[url.pathname] = request.headers.get("authorization");
		if (url.pathname === "/api/sessions") return Response.json(sessions);
		if (url.pathname === "/api/session-info") return Response.json({ sessionId: conversations[url.searchParams.get("handle") ?? ""] ?? null });
		// As the server's route: its choice of sessions, then a message to each.
		const news = (await request.json()) as { repo: string; branch: string; text: string; by?: string; orphan?: string };
		const listeners = sessions.map((each) => ({ ...each, cloud: each.cloud !== null }));
		const heard = branchHearers(listeners, listedWorktrees(news.repo).worktrees, news.branch, news.by);
		const sent = heard.orphan ? [{ handle: heard.orphan, text: news.orphan ?? news.text }] : heard.handles.map((handle) => ({ handle, text: news.text }));
		told.push(...sent);
		return Response.json({ told: sent.map(({ handle }) => handle) });
	},
});
process.env["SONAR_PORT"] = String(server.port);
// Read once the port is set: the queue reads it when loaded.
const { caller, teller } = await import("../src/engine/notify");
const { messages } = await import("../src/engine/i18n-messages");
const heard = () => told.map(({ handle, text }) => `${handle}: ${text}`);

// The test files share one process (bun test): the next ones read the default port again.
afterAll(() => {
	delete process.env["SONAR_PORT"];
	void server.stop(true);
	rmSync(repo, { recursive: true, force: true });
});

test("main is told to the session of this PC in the main folder; a branch of the cloud to the cloud session on it", async () => {
	const lines: string[] = [];
	const tell = teller(repo, (line) => lines.push(line));
	await tell("main", "main moved");
	await tell("claude/fix", "landed");
	expect(heard()).toEqual(["s-1: main moved", "c-1: landed"]);
	expect(lines).toEqual(["Told main (s-1): 200", "Told claude/fix (c-1): 200"]);
});

test("the session that put a branch in the queue is told, though the branch has no folder nor session any more", async () => {
	told = [];
	// The agent runs `bun queue.js` from its own folder, or from another one: its conversation names it.
	expect(await caller(`${repo}-parent`, "claude-2")).toBe("s-2");
	expect(await caller(repo, "claude-2")).toBe("s-2");
	expect(await caller(repo, "claude-unknown")).toBeUndefined();
	expect(await caller(repo, undefined)).toBeUndefined();
	await teller(repo, () => {})("task/gone", "landed", "s-2");
	expect(heard()).toEqual(["s-2: landed"]);
});

test("a branch nobody waits for any more is told to the main session, never to the log alone", async () => {
	told = [];
	const lines: string[] = [];
	const tell = teller(repo, (line) => lines.push(line));
	await tell("feat/nobody", "landed");
	// Put there by a session closed since.
	await tell("task/gone", "set aside", "s-closed");
	expect(heard()).toEqual([`s-1: ${messages.orphan("feat/nobody", "landed")}`, `s-1: ${messages.orphan("task/gone", "set aside")}`]);
	expect(lines.join("\n")).not.toContain("No session to tell");
});

test("each call to Sonar's server carries the local token Sonar wrote in its home; a Sonar of before wrote none, and none is sent", async () => {
	const home = process.env["SONAR_HOME"] ?? "";
	const everyRoute = async () => {
		carried = {};
		expect(await caller(repo, "claude-1")).toBe("s-1");
		await teller(repo, () => {})("main", "main moved");
		return carried;
	};
	expect(await everyRoute()).toEqual({ "/api/sessions": null, "/api/session-info": null, "/api/branch-news": null });
	mkdirSync(home, { recursive: true });
	writeFileSync(`${home}/local-token`, "token-of-the-test\n");
	try {
		const sent = "Bearer token-of-the-test";
		expect(await everyRoute()).toEqual({ "/api/sessions": sent, "/api/session-info": sent, "/api/branch-news": sent });
	} finally {
		rmSync(`${home}/local-token`, { force: true });
	}
});
