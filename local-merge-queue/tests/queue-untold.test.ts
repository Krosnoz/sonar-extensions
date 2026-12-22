// What the queue could not tell, Sonar restarting at that moment, is told once Sonar answers again (src/engine/untold.ts).
// On 20/12/2026 at 23:31, a branch landed while Sonar was down: its session was never told, and its page still said "in
// the queue" two days later.

import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { messages } from "../src/engine/i18n-messages";
import { reteller, teller } from "../src/engine/notify";
import { queueDir } from "../src/engine/entries";
import { untold } from "../src/engine/untold";
import { queueTemplate } from "./template";

type News = { branch: string; text: string; by?: string };
let told: News[] = [];
// Sonar's server: null, it is down; else the status it answers (502: the host answers, its server starts).
let answers: number | null = 200;
const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
const port = free.port!;
await free.stop(true);
let server: ReturnType<typeof Bun.serve> | null = null;
async function sonar(status: number | null): Promise<void> {
	answers = status;
	await server?.stop(true);
	server = null;
	if (status === null) return;
	server = Bun.serve({
		port,
		hostname: "127.0.0.1",
		fetch: async (request) => {
			if (answers !== 200) return new Response("starting", { status: answers ?? 502 });
			const { branch, text, by } = (await request.json()) as News;
			told.push({ branch, text, ...(by ? { by } : {}) });
			return Response.json({ told: [by ?? "s-1"] });
		},
	});
}

const before = process.env["SONAR_PORT"];
process.env["SONAR_PORT"] = String(port);
afterAll(async () => {
	await sonar(null);
	if (before === undefined) delete process.env["SONAR_PORT"];
	else process.env["SONAR_PORT"] = before;
});
const untoldFile = () => join(queueDir(), "untold.json");
beforeEach(() => {
	told = [];
	mkdirSync(queueDir(), { recursive: true });
	writeFileSync(untoldFile(), "[]");
});

const quiet = () => {};

for (const [when, status] of [
	["down", null],
	["starting (502)", 502],
] as const) {
	test(`Sonar ${when} when a branch lands: its session is told once Sonar answers, once`, async () => {
		await sonar(status);
		await teller("repo", quiet)("feat/t", "landed", "s-2");
		await reteller("repo", quiet)();
		expect(told).toEqual([]);

		await sonar(200);
		const lines: string[] = [];
		await reteller("repo", (line) => lines.push(line))();
		await reteller("repo", (line) => lines.push(line))();
		expect(told).toEqual([{ branch: "feat/t", text: "landed", by: "s-2" }]);
		expect(lines).toEqual(["Told feat/t (s-2): 200"]);
	});
}

test("several news are told in their order, before a newer one of the same branch", async () => {
	await sonar(null);
	const tell = teller("repo", quiet);
	await tell("feat/t", "set aside");
	await tell("main", "main moved");
	await sonar(200);
	await tell("feat/t", "landed");
	await reteller("repo", quiet)();
	expect(told.filter((each) => each.branch === "feat/t").map((each) => each.text)).toEqual(["set aside", "landed"]);
	expect(told.filter((each) => each.branch === "main").map((each) => each.text)).toEqual(["main moved"]);
});

test("a waiting line is not kept: told late, it would say a landed branch still waits", async () => {
	await sonar(null);
	await teller("repo", quiet)("feat/t", messages.stillUnknown("feat/t", messages.waiting("feat/t", 1, 1, null)));
	expect(untold()).toEqual([]);
});

test("a news older than a day is dropped", () => {
	writeFileSync(untoldFile(), JSON.stringify([{ branch: "feat/t", text: "landed", at: Date.now() - 25 * 3600_000 }]));
	expect(untold()).toEqual([]);
});

test("Sonar starts with a news to tell, no branch waiting and no landing to cover: a runner tells it, then stops", async () => {
	await sonar(502);
	const repo = queueTemplate("merge-queue-untold-", { "a.txt": "one\n" })();
	const dataDir = mkdtempSync(join(tmpdir(), "merge-queue-untold-"));
	const folder = join(dataDir, "queue");
	mkdirSync(folder, { recursive: true });
	const check = ["bun", "-e", "0"];
	writeFileSync(join(dataDir, "settings.json"), JSON.stringify({ repo, folder, port, gate: check, full: check, again: check }));
	writeFileSync(join(folder, "untold.json"), JSON.stringify([{ branch: "feat/t", text: "landed", by: "s-2", at: Date.now() }]));
	const script = join(import.meta.dir, "..", "src", "queue.ts");
	await Bun.spawn([process.execPath, script, "--data", dataDir, "--resume"], { env: { ...process.env, SONAR_QUEUE_WATCH_MS: "100" } }).exited;
	const log = () => (existsSync(join(folder, "runner.log")) ? readFileSync(join(folder, "runner.log"), "utf8") : "");
	const until = async (said: string) => {
		const end = Date.now() + 15_000;
		while (!log().includes(said) && Date.now() < end) await Bun.sleep(50);
		expect(log()).toContain(said);
	};
	await until("waits for Sonar");
	expect(told).toEqual([]);
	await sonar(200);
	await until("the runner stops");
	expect(told).toEqual([{ branch: "feat/t", text: "landed", by: "s-2" }]);
}, 40_000);
