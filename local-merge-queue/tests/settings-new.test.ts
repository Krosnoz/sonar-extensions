// The settings that took the place of what the queue had written for Sonar's own repository (src/engine/settings.ts):
// each one's default, then its value set. `landed` is in ./queue-landed-step.test.ts, `missed` in
// ./queue-taught.test.ts, `env` in ./queue-verify-report.test.ts, `quickAgain` in ./queue-again.test.ts.

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { fullCheck, partialCheck } from "../src/engine/checks";
import { messages } from "../src/engine/i18n-messages";
import { missingSettings, QueueSettings, queueSettings } from "../src/engine/settings";
import { restoreSettings, writeSettings } from "./settings";

afterEach(restoreSettings);

const report = (types: number, warnings: number) => `| Measure | Value |\n| --- | --- |\n| Type errors | ${types} |\n| Lint warnings | ${warnings} |\n`;
const folder = (prefix: string) => mkdtempSync(join(tmpdir(), prefix)).replaceAll("\\", "/");
const COMMANDS = { gate: ["bun", "-e", "0"], full: ["bun", "-e", "0"], again: ["bun", "-e", "0"] };

// The command itself, as Sonar's server or an agent runs it, on a data folder of its own.
function command(data: string, ...args: string[]) {
	const run = Bun.spawnSync(["bun", join(import.meta.dir, "..", "src", "queue.ts"), "--data", data, ...args], { stdout: "pipe", stderr: "pipe" });
	return { code: run.exitCode, said: `${run.stdout.toString()}${run.stderr.toString()}` };
}

test("without a repository, the command refuses with a clear sentence and starts no runner", () => {
	const data = folder("merge-queue-norepo-");
	writeFileSync(join(data, "settings.json"), JSON.stringify({ ...COMMANDS, folder: `${data}/queue` }));
	const refused = command(data, "feat/x");
	expect(refused.code).toBe(1);
	expect(refused.said).toContain("No repository set for the merge queue");
	expect(existsSync(join(data, "queue", "runner.lock"))).toBe(false);
	expect(existsSync(join(data, "queue", "entries"))).toBe(false);
	expect(command(data, "--run").code).toBe(1);
}, 30_000);

test("without its check commands, the queue refuses and names them", () => {
	writeSettings({ repo: "D:/repo", gate: ["bun", "-e", "0"] });
	expect(missingSettings()).toContain("No full, again command set for the merge queue");
	writeSettings({ repo: "D:/repo", ...COMMANDS });
	expect(missingSettings()).toBe("");
});

test("settings.example.json decodes, without a field the settings refuse", () => {
	const example = readFileSync(join(import.meta.dir, "..", "settings.example.json"), "utf8");
	const decoded = Schema.decodeUnknownSync(Schema.fromJsonString(QueueSettings))(example, { onExcessProperty: "error" });
	expect(Object.keys(decoded).toSorted()).toEqual(Object.keys(JSON.parse(example)).toSorted());
	// What the queue needs to run is there.
	expect([decoded.repo, decoded.gate, decoded.full, decoded.again].every(Boolean)).toBe(true);
});

// A worktree whose debt report has 1 type error and 12 warnings, main's 0 and 10.
function withReport() {
	const path = folder("merge-queue-debt-");
	mkdirSync(join(path, "docs"));
	writeFileSync(join(path, "docs", "debt.md"), report(1, 12));
	return path;
}

test("debt: unset, the report is read again as it is; set, the command measures it again first", async () => {
	const path = withReport();
	const failed = { green: false, red: [], quick: false, debt: ["Lint warnings: 10 → 12"], output: "" };
	writeSettings({ repo: path, install: ["bun", "-e", "0"], debtReport: "docs/debt.md" });
	expect((await partialCheck(path, failed, report(1, 10))).debt).toEqual(["Lint warnings: 10 → 12"]);
	const measure = `require("fs").writeFileSync("docs/debt.md", ${JSON.stringify(report(1, 10))})`;
	writeSettings({ repo: path, install: ["bun", "-e", "0"], debtReport: "docs/debt.md", debt: ["bun", "-e", measure] });
	expect(await partialCheck(path, failed, report(1, 10))).toMatchObject({ green: true, debt: [] });
}, 30_000);

test("debtMeasures: unset, every measure of main's report is compared; set, only those named", async () => {
	const path = withReport();
	writeSettings({ repo: path, install: ["bun", "-e", "0"], full: ["bun", "-e", "0"], debtReport: "docs/debt.md" });
	expect((await fullCheck(path, report(0, 10))).debt).toEqual(["Type errors: 0 → 1", "Lint warnings: 10 → 12"]);
	writeSettings({ repo: path, install: ["bun", "-e", "0"], full: ["bun", "-e", "0"], debtReport: "docs/debt.md", debtMeasures: ["Lint warnings"] });
	expect((await fullCheck(path, report(0, 10))).debt).toEqual(["Lint warnings: 10 → 12"]);
}, 30_000);

test("checkLock and checkProgress: none by default, the paths given otherwise", () => {
	expect(queueSettings()).toMatchObject({ checkLock: undefined, checkProgress: undefined });
	writeSettings({ checkLock: "/path/to/verify.lock", checkProgress: "/path/to/progress.json" });
	expect(queueSettings()).toMatchObject({ checkLock: "/path/to/verify.lock", checkProgress: "/path/to/progress.json" });
});

test("language, port and home: the system's, SONAR_PORT's and SONAR_HOME's by default, the ones given otherwise", () => {
	expect(messages.debtRose("x")).toBe("Dette en hausse : x");
	expect(queueSettings()).toMatchObject({ port: 4848, home: process.env["SONAR_HOME"] });
	writeSettings({ language: "en", port: 4900, home: "/path/to/sonar" });
	expect(messages.debtRose("x")).toBe("Debt up: x");
	expect(queueSettings()).toMatchObject({ port: 4900, home: "/path/to/sonar" });
});
