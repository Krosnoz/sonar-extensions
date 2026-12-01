// The quick files a red check names (tools/queue/checks.ts, tools/verify/quick.ts): the queue runs only them again while
// halving. On 03/11/2026, only tests/identity.test.ts was red, but every quick test ran again in each half: about 13 of
// them missed their time limits on the loaded machine, twice, and the queue set aside a branch that did not touch them.

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullCheck, partialCheck } from "../src/engine/checks";
import { ALL_RAN, FAILED_ONCE, quickJob, redLine, summaryLine } from "../src/lib/verify/said";
import { restoreSettings, writeSettings } from "./settings";

afterEach(restoreSettings);

// What verify says when the quick job and a file that starts a process stay red; Bun heads each file with its path, with
// backslashes on Windows.
const said = (slash: string) => [
	`… ${quickJob(3)} · 9.0 s${FAILED_ONCE}`,
	`… tests/server-x.test.ts · 4.0 s${FAILED_ONCE}`,
	ALL_RAN,
	`✗ ${quickJob(3)} · 2.0 s`,
	"bun test v1.3.0",
	"",
	`tests${slash}identity.test.ts:`,
	"(fail) no private word in a tracked file [12.00ms]",
	"",
	" 0 pass",
	" 1 fail",
	"✗ tests/server-x.test.ts · 3.0 s",
	`tests${slash}server-x.test.ts:`,
	"(fail) the server answers [5000.00ms]",
	summaryLine(2, 4, 0, 2, "20.0", 2),
	redLine("tests/server-x.test.ts"),
	redLine(quickJob(3)),
];

// A repository whose full check says `lines` and fails, and whose again command says what it got.
function repository(lines: readonly string[]) {
	const path = mkdtempSync(join(tmpdir(), "sonar-queue-quick-files-"));
	writeFileSync(join(path, "said.txt"), `${lines.join("\n")}\n`);
	writeFileSync(join(path, "say.ts"), "console.log('again ' + process.argv.slice(2).join(' '));\n");
	mkdirSync(join(path, "tests"));
	for (const file of ["identity.test.ts", "server-x.test.ts"]) writeFileSync(join(path, "tests", file), "");
	const full = ["bun", "-e", `process.stdout.write(require("fs").readFileSync(${JSON.stringify(join(path, "said.txt"))}, "utf8")); process.exit(1)`];
	writeSettings({ repo: path, install: ["bun", "-e", "0"], full, again: ["bun", join(path, "say.ts"), "{files}"], quickAgain: ["--fast"] });
	return path;
}

for (const slash of ["\\", "/"])
	test(`the quick files red in the output run again alone, not every quick test (paths with ${slash})`, async () => {
		const path = repository(said(slash));
		const verdict = await fullCheck(path, "");
		expect(verdict).toMatchObject({ green: false, red: ["tests/server-x.test.ts", "tests/identity.test.ts"], quick: false });
		const again = await partialCheck(path, verdict, "");
		expect(again.output).toContain("again tests/server-x.test.ts tests/identity.test.ts");
		expect(again.output).not.toContain("--fast");
	}, 30_000);

// Still red, the files accuse no withdrawn branch (tools/queue/withdraw.ts): read without its quick files, the rerun had a
// quick test red on main pass for green, and withdrew a branch for it.
test("run again, a slow file and a quick file still red are both red, the quick one read in the quick job", async () => {
	const path = repository(said("\\"));
	const verdict = await fullCheck(path, "");
	writeFileSync(
		join(path, "say.ts"),
		`process.stdout.write(require("fs").readFileSync(${JSON.stringify(join(path, "said.txt"))}, "utf8")); process.exit(1);\n`,
	);
	const again = await partialCheck(path, verdict, "");
	expect(again).toMatchObject({ green: false, red: ["tests/server-x.test.ts", "tests/identity.test.ts"], quick: false });
}, 30_000);

// The file came with a later branch of the batch: the half under check lacks it, and it cannot fail there.
test("a red quick file absent from the half under check is not run there", async () => {
	const path = repository(said("\\"));
	const verdict = await fullCheck(path, "");
	rmSync(join(path, "tests", "identity.test.ts"));
	const again = await partialCheck(path, verdict, "");
	expect(again.output).toContain("again tests/server-x.test.ts");
	expect(again.output).not.toContain("identity");
	expect(again.output).not.toContain("--fast");
}, 30_000);
