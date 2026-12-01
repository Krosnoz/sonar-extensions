// The merge queue gives every command it runs the variables of the setting `env` (src/engine/checks.ts): Sonar's sets
// SONAR_VERIFY_REPORT=1, and its full check or gate then writes its lock and its progress in ~/.sonar (Sonar's
// tools/verify/report.ts). Without the setting, no variable is added.

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullCheck } from "../src/engine/checks";
import { restoreSettings, writeSettings } from "./settings";

afterEach(restoreSettings);

test("what the merge queue runs gets SONAR_VERIFY_REPORT=1", async () => {
	const path = mkdtempSync(join(tmpdir(), "sonar-verify-report-"));
	Bun.spawnSync(["git", "init", "-q"], { cwd: path });
	Bun.spawnSync(["git", "-c", "user.name=A", "-c", "user.email=a@report.test", "commit", "-q", "--allow-empty", "-m", "start"], { cwd: path });
	const said = ["bun", "-e", "console.log('report=' + process.env.SONAR_VERIFY_REPORT)"];
	writeSettings({ repo: path, install: ["bun", "-e", "0"], gate: said, full: said, env: { SONAR_VERIFY_REPORT: "1" } });
	expect((await fullCheck(path, "", "HEAD")).output).toContain("report=1");
	expect((await fullCheck(path, "")).output).toContain("report=1");
	writeSettings({ repo: path, install: ["bun", "-e", "0"], gate: said, full: said });
	expect((await fullCheck(path, "", "HEAD")).output).toContain("report=undefined");
}, 30_000);
