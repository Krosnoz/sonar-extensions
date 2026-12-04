// What the merge queue's full passes taught the gate: the queue notes it (src/engine/missed.ts#noteMissed) in the file of
// the setting `missed`, <the queue's folder>/missed.json by default; Sonar's check reads it with its own schema (its
// tools/verify/taught.ts, whose test holds the two together). Every field is kept.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueDir } from "../src/engine/entries";
import { missed, noteMissed } from "../src/engine/missed";
import { BASE, restoreSettings, writeSettings } from "./settings";

const kept = () => join(queueDir(), "missed.json");

// A repository whose branch changed a file of the code, a test and a document. Its own git, by Bun.spawnSync: the file
// then runs on its own, out of the one process of the files that start none (tools/verify/gate.ts#STARTS_PROCESSES).
function landed() {
	const repo = mkdtempSync(join(tmpdir(), "sonar-queue-taught-"));
	const git = (args: string[]) =>
		Bun.spawnSync(["git", "-c", "user.name=T", "-c", "user.email=t@taught.test", ...args], { cwd: repo })
			.stdout.toString()
			.trim();
	git(["init", "-q", "-b", "main"]);
	git(["commit", "-q", "--allow-empty", "-m", "start"]);
	const from = git(["rev-parse", "HEAD"]);
	for (const file of ["apps/server/src/a.ts", "tests/a.test.ts", "docs/a.md"]) {
		mkdirSync(join(repo, file, ".."), { recursive: true });
		writeFileSync(join(repo, file), "x\n");
	}
	git(["add", "-A"]);
	git(["commit", "-q", "-m", "feat/a"]);
	return { repo, branch: { branch: "feat/a", from, head: git(["rev-parse", "HEAD"]), landing: 0, place: 0 } };
}

const log = () => `${kept()}l`;

beforeEach(() => {
	rmSync(kept(), { force: true });
	rmSync(log(), { force: true });
});
afterEach(restoreSettings);

test("what the queue notes, every field, in the queue's folder by default", () => {
	const { repo, branch } = landed();
	noteMissed(repo, branch, ["tests/page/far.page.ts", "tests/server-far.test.ts"]);
	const noted = missed();
	expect(noted.map(({ test: file, files, branch: name }) => ({ file, files, name }))).toEqual([
		{ file: "tests/page/far.page.ts", files: ["apps/server/src/a.ts"], name: "feat/a" },
		{ file: "tests/server-far.test.ts", files: ["apps/server/src/a.ts"], name: "feat/a" },
	]);
	expect(noted.every((each) => typeof each.at === "string")).toBe(true);
	expect(JSON.parse(readFileSync(kept(), "utf8"))).toEqual(noted);
});

test("every pair noted stays in the log with the branch's commits, past the pairs the gate keeps", () => {
	const { repo, branch } = landed();
	const tests = Array.from({ length: 35 }, (_, index) => `tests/page/far-${index}.page.ts`);
	noteMissed(repo, branch, tests);
	noteMissed(repo, branch, tests);
	expect(missed()).toHaveLength(60);
	const logged = readFileSync(log(), "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
	expect(logged).toHaveLength(70);
	expect(logged[0]).toMatchObject({
		test: "tests/page/far-0.page.ts",
		files: ["apps/server/src/a.ts"],
		branch: "feat/a",
		from: branch.from,
		head: branch.head,
	});
});

test("the setting missed names the file, read and written there; the queue's folder keeps none", () => {
	const file = join(mkdtempSync(join(tmpdir(), "sonar-queue-missed-")), "dev", "verify", "missed.json");
	writeSettings({ ...BASE, missed: file });
	const { repo, branch } = landed();
	noteMissed(repo, branch, ["tests/server-far.test.ts"]);
	expect(existsSync(file)).toBe(true);
	expect(existsSync(kept())).toBe(false);
	expect(missed().map((each) => each.test)).toEqual(["tests/server-far.test.ts"]);
});
