// A check of the merge queue whose tests were cut by its time limit (tools/queue/checks.ts, tools/verify/said.ts): cut
// once every file had run, the files that failed and did not pass alone yet are red, so the queue runs only them
// again; cut before, some files never ran, and none is named.

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullCheck } from "../src/engine/checks";
import { ALL_RAN, FAILED_ONCE, quickJob, UNSTABLE_AGAIN } from "../src/lib/verify/said";
import { restoreSettings, writeSettings } from "./settings";

afterEach(restoreSettings);

// What verify said before it was stopped: two files and the quick job failed once, one of them passed alone since.
const FAILED = [
	`✓ tests/b.test.ts · 1.0 s`,
	`… tests/a.page.ts · 3.0 s${FAILED_ONCE}`,
	`… tests/c.page.ts · 2.0 s${FAILED_ONCE}`,
	`… ${quickJob(12)} · 9.0 s${FAILED_ONCE}`,
];

// A check whose tests say `lines`, then stop as if cut, without their summary.
async function cutAfter(lines: readonly string[]) {
	const path = mkdtempSync(join(tmpdir(), "sonar-queue-cut-pass-"));
	writeFileSync(join(path, "said.txt"), `${lines.join("\n")}\n`);
	const full = ["bun", "-e", `process.stdout.write(require("fs").readFileSync(${JSON.stringify(join(path, "said.txt"))}, "utf8")); process.exit(1)`];
	writeSettings({ repo: path, install: ["bun", "-e", "0"], full });
	return fullCheck(path, "");
}

test("cut once every file ran: the files failed and not green alone are red, the quick job too", async () => {
	const verdict = await cutAfter([...FAILED, ALL_RAN, `~ tests/c.page.ts · 2.5 s${UNSTABLE_AGAIN}`]);
	expect(verdict).toMatchObject({ green: false, red: ["tests/a.page.ts"], quick: true });
}, 30_000);

test("cut before every file ran: none is named", async () => {
	const verdict = await cutAfter(FAILED);
	expect(verdict).toMatchObject({ green: false, red: [], quick: false });
}, 30_000);
