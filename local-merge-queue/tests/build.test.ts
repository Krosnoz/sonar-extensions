// The extension built as it is published (scripts/build.ts), in a temporary folder: its files, its archive's SHA-256,
// the built server's tool running the built queue.js, and the queue.js's table of processes read by the Worker built
// beside it. A real round of the built runner ends with a command after the landing past its time: stopping it reads
// the table (src/lib/processes/tree.ts), and a table not read is said on the runner's error output.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeServer } from "@sonar/extension/testing";
import { build } from "../scripts/build";
import { queueTemplate } from "./template";

const root = join(import.meta.dir, "..");
const out = mkdtempSync(join(tmpdir(), "merge-queue-build-"));
const dist = join(out, "dist");
await build(root, out);
const card = JSON.parse(readFileSync(join(root, "extension.json"), "utf8"));

test("dist/ holds the card, the icon, server.js, queue.js and the table's worker; release/ the card with the archive's SHA-256", () => {
	expect(readdirSync(dist).toSorted()).toEqual(["extension.json", "icon.svg", "queue.js", "server.js", "table-worker.ts"]);
	expect(readFileSync(join(dist, "queue.js"), "utf8")).toContain('new URL("./table-worker.ts", import.meta.url)');
	const archive = readFileSync(join(out, "release", "extension.tar.gz"));
	const sha256 = new Bun.CryptoHasher("sha256").update(archive).digest("hex");
	expect(JSON.parse(readFileSync(join(out, "release", "extension.json"), "utf8"))).toEqual({ ...card, sha256 });
});

test("without settings, the built queue.js refuses cleanly, and so does the built server's tool", async () => {
	const empty = mkdtempSync(join(tmpdir(), "merge-queue-empty-"));
	const refused = Bun.spawnSync([process.execPath, join(dist, "queue.js"), "--data", empty, "feat/x"], { stdout: "pipe", stderr: "pipe" });
	expect(refused.exitCode).toBe(1);
	expect(refused.stderr.toString()).toStartWith("No repository set for the merge queue");
	const { start } = await import(join(dist, "server.js"));
	const bench = fakeServer({ card, dataDir: empty });
	await bench.start(start);
	expect((await bench.call("local-merge-queue_queue", { branch: "feat/x" })).text).toStartWith("No repository set for the merge queue");
}, 30_000);

const repo = queueTemplate("merge-queue-built-", { "a.txt": "one\n" });

// A real round of the built runner on a new repository with one branch waiting, until the command after the landing is
// stopped; then the runner, which waits for the night's full pass, is stopped. Its log and its error output.
async function builtRound(): Promise<{ log: string; errors: string }> {
	const path = repo();
	const git = (...args: string[]) => expect(Bun.spawnSync(["git", ...args], { cwd: path }).exitCode).toBe(0);
	git("checkout", "-q", "-b", "feat/w");
	writeFileSync(join(path, "w.txt"), "w\n");
	git("add", "-A");
	git("commit", "-q", "-m", "feat/w: w.txt");
	git("checkout", "-q", "main");
	const data = mkdtempSync(join(tmpdir(), "merge-queue-built-data-"));
	const nothing = [process.execPath, "-e", "0"];
	// A port nothing listens on: no session is told.
	const closed = Bun.serve({ port: 0, fetch: () => new Response("") });
	closed.stop(true);
	writeFileSync(
		join(data, "settings.json"),
		JSON.stringify({
			repo: path,
			install: nothing,
			gate: nothing,
			full: nothing,
			again: nothing,
			port: closed.port,
			language: "en",
			landed: { run: [process.execPath, "-e", "setInterval(() => {}, 1000)"], stopAfterMs: 200 },
		}),
	);
	mkdirSync(join(data, "queue", "entries"), { recursive: true });
	writeFileSync(join(data, "queue", "entries", "1-1.json"), JSON.stringify({ branch: "feat/w", at: new Date().toISOString() }));
	const runner = Bun.spawn([process.execPath, join(dist, "queue.js"), "--data", data, "--run"], { cwd: path, stdout: "pipe", stderr: "pipe" });
	const errors = new Response(runner.stderr).text();
	const log = join(data, "queue", "runner.log");
	const landed = async (): Promise<string> => {
		const text = existsSync(log) ? readFileSync(log, "utf8") : "";
		// The runner writes "Landed:" right after the landing's command: both lines are awaited.
		if (text.includes("After the landing") && text.includes("Landed: ")) return text;
		await Bun.sleep(50);
		return landed();
	};
	const text = await landed();
	runner.kill();
	return { log: text, errors: await errors };
}

test("the built runner lands a branch, and stops a command past its time through the table its built Worker reads", async () => {
	const { log, errors } = await builtRound();
	expect(log).toContain("Landed: feat/w. Set aside: none.");
	expect(log).toMatch(/After the landing, .* failed \(stopped after 0\.2 s\)/);
	expect(errors).not.toContain("Processes: table not read");
}, 60_000);

test("without the built Worker, the same round says the table is not read: the test above tells one from the other", async () => {
	rmSync(join(dist, "table-worker.ts"));
	const { log, errors } = await builtRound();
	expect(log).toMatch(/After the landing, .* failed \(stopped after 0\.2 s\)/);
	expect(errors).toContain("Processes: table not read");
}, 60_000);
