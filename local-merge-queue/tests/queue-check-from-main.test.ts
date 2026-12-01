// The check that judges a branch in the merge queue is main's (tools/queue/settings.ts: `{main}/tools/verify.ts --root .`),
// never the branch's own: in a throwaway repository whose main has a check that fails, a branch that makes its own
// copy of the check pass is still red at the gate, and so are the failed checks run again.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, queueWorktree } from "../src/engine/candidate";
import { fullCheck, partialCheck } from "../src/engine/checks";
import { queueTemplate } from "./template";
import { restoreSettings, writeSettings } from "./settings";

const MAINS = 'console.log("main\'s check"); process.exit(1);\n';
const fresh = queueTemplate("sonar-check-main-", { "tools/verify.ts": MAINS, "tests/x.test.ts": "\n" });
let repo = "";
const run = (args: string[]) => {
	const done = Bun.spawnSync(["git", ...args], { cwd: repo });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};

afterEach(restoreSettings);
beforeEach(() => {
	repo = fresh();
	// The queue's commands as Sonar's own, but on this repository, with nothing to install.
	writeSettings({
		repo,
		folder: mkdtempSync(join(tmpdir(), "sonar-check-main-queue-")),
		install: ["bun", "-e", "0"],
		gate: ["bun", "{main}/tools/verify.ts", "--root", ".", "--gate", "{base}"],
		again: ["bun", "{main}/tools/verify.ts", "--root", ".", "{files}"],
	});
});

test("a branch that makes its own copy of the check pass is judged by main's: red at the gate and run again", async () => {
	run(["checkout", "-q", "-b", "feat/own-check", "main"]);
	writeFileSync(join(repo, "tools", "verify.ts"), 'console.log("the branch\'s check"); process.exit(0);\n');
	run(["commit", "-qam", "feat/own-check"]);
	run(["checkout", "-q", "main"]);
	const path = queueWorktree(repo);
	const built = build(repo, path, ["feat/own-check"]);
	expect(built.applied).toEqual(["feat/own-check"]);
	const gate = await fullCheck(path, "", built.base);
	expect(gate.output).toContain("main's check");
	expect(gate.green).toBe(false);
	const again = await partialCheck(path, { green: false, red: ["tests/x.test.ts"], quick: false, debt: [], output: "" }, "");
	expect(again.output).toContain("main's check");
	expect(again.green).toBe(false);
});
