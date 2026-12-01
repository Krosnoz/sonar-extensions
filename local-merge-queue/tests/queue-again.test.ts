// What the merge queue runs again after a red check (src/engine/checks.ts): the setting `again`, `{files}` standing for
// the red files, or for the words of `quickAgain` (--fast for Sonar's check) when the quick tests were red.

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { partialCheck, type Verdict } from "../src/engine/checks";
import { restoreSettings, writeSettings } from "./settings";

afterEach(restoreSettings);

test("the again command of the settings, with the red files, then with --fast", async () => {
	const path = mkdtempSync(join(tmpdir(), "sonar-queue-again-"));
	// A script of its own: after `bun -e`, Bun would read --fast as its own option.
	writeFileSync(join(path, "say.ts"), "console.log('again ' + process.argv.slice(2).join(' '));\n");
	const said = ["bun", join(path, "say.ts"), "{files}"];
	writeSettings({ repo: path, install: ["bun", "-e", "0"], again: said, quickAgain: ["--fast"] });
	mkdirSync(join(path, "tests"));
	for (const file of ["tests/a.test.ts", "tests/b.page.ts"]) writeFileSync(join(path, file), "");
	const failed: Verdict = { green: false, red: ["tests/a.test.ts", "tests/b.page.ts"], quick: true, debt: [], output: "" };
	const verdict = await partialCheck(path, failed, "");
	expect(verdict.green).toBe(true);
	expect(verdict.output).toContain("again tests/a.test.ts tests/b.page.ts");
	expect(verdict.output).toContain("again --fast");
}, 30_000);

// Without `quickAgain`, the quick job red without its files named is not run again: it stays red.
test("without quickAgain, the quick job is not run again and stays red; the red files still run again", async () => {
	const path = mkdtempSync(join(tmpdir(), "sonar-queue-again-"));
	writeFileSync(join(path, "say.ts"), "console.log('again ' + process.argv.slice(2).join(' '));\n");
	writeSettings({ repo: path, install: ["bun", "-e", "0"], again: ["bun", join(path, "say.ts"), "{files}"] });
	mkdirSync(join(path, "tests"));
	writeFileSync(join(path, "tests", "a.test.ts"), "");
	const verdict = await partialCheck(path, { green: false, red: ["tests/a.test.ts"], quick: true, debt: [], output: "" }, "");
	expect(verdict).toMatchObject({ green: false, quick: true });
	expect(verdict.output).toContain("again tests/a.test.ts");
	expect(verdict.output).not.toContain("--fast");
}, 30_000);

// On 30/10/2026, tests/page/board-steady.page.ts, red in a round's gate, came with the round's sixth branch: halving, the
// first half did not have it, its run failed there, and the round's first branch was set aside.
test("a red test that a later branch brings, absent from the half under check, is not run again there: it cannot fail", async () => {
	const path = mkdtempSync(join(tmpdir(), "sonar-queue-again-"));
	// Fails as `bun run verify` does on a file that is not there.
	writeFileSync(
		join(path, "run.ts"),
		"import { statSync } from 'node:fs';\nfor (const file of process.argv.slice(2)) statSync(file);\nconsole.log('again ' + process.argv.slice(2).join(' '));\n",
	);
	writeSettings({ repo: path, install: ["bun", "-e", "0"], again: ["bun", join(path, "run.ts"), "{files}"] });
	mkdirSync(join(path, "tests"));
	writeFileSync(join(path, "tests", "a.test.ts"), "");
	const failed: Verdict = { green: false, red: ["tests/a.test.ts", "tests/page/later.page.ts"], quick: false, debt: [], output: "" };
	const verdict = await partialCheck(path, failed, "");
	expect(verdict.green).toBe(true);
	expect(verdict.output).toContain("again tests/a.test.ts");
	expect(verdict.output).not.toContain("later.page.ts");
}, 30_000);

// The tests green again accuse a withdrawn branch, the others another one (tools/queue/behind.ts).
test("run again, the red files are those the run names, not every one run", async () => {
	const path = mkdtempSync(join(tmpdir(), "sonar-queue-again-"));
	writeFileSync(join(path, "run.ts"), "console.log('  red: tests/b.test.ts');\nprocess.exit(1);\n");
	writeSettings({ repo: path, install: ["bun", "-e", "0"], again: ["bun", join(path, "run.ts"), "{files}"] });
	mkdirSync(join(path, "tests"));
	for (const file of ["tests/a.test.ts", "tests/b.test.ts"]) writeFileSync(join(path, file), "");
	const failed: Verdict = { green: false, red: ["tests/a.test.ts", "tests/b.test.ts"], quick: false, debt: [], output: "" };
	const verdict = await partialCheck(path, failed, "");
	expect(verdict.green).toBe(false);
	expect(verdict.red).toEqual(["tests/b.test.ts"]);
}, 30_000);
