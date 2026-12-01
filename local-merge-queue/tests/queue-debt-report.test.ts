// The debt of a merge queue's check without a debt report (tools/queue/checks.ts), absent when git does not track it: tests cut
// before their end name no debt, so the round sees a failure that names nothing and lands nothing; tests that ended
// without writing it get it measured again; neither throws.

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullCheck } from "../src/engine/checks";
import { restoreSettings, writeSettings } from "./settings";

afterEach(restoreSettings);

// A check whose tests run `script` and write no debt report.
async function checkWith(script: string) {
	const path = mkdtempSync(join(tmpdir(), "sonar-queue-debt-report-"));
	const full = ["bun", "-e", script];
	writeSettings({ repo: path, install: ["bun", "-e", "0"], full, debtReport: "docs/debt.md" });
	return fullCheck(path, "");
}

test("tests cut before their end: red, naming nothing, not even the debt", async () => {
	const verdict = await checkWith("process.exit(1)");
	expect(verdict).toMatchObject({ green: false, red: [], quick: false, debt: [] });
}, 30_000);

test("tests ended red or green without a report: the debt is measured again", async () => {
	const red = await checkWith("console.log('  red: tests/a.test.ts'); process.exit(1)");
	expect(red).toMatchObject({ green: false, red: ["tests/a.test.ts"], debt: ["no debt report"] });
	const green = await checkWith("0");
	expect(green).toMatchObject({ green: false, debt: ["no debt report"] });
}, 30_000);
