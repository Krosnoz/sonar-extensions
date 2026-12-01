// The rest of a red batch lands without its culprit only when the debt, measured again without it, does not rise
// (tools/queue/round.ts): the gate measured the debt with the culprit in. The failed checks run for real
// (tools/queue/checks.ts#partialCheck), with the repository's own debt command (the setting `debt`) and again command.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueWorktree } from "../src/engine/candidate";
import { partialCheck, type Verdict } from "../src/engine/checks";
import { enqueue, leave, queueDir, waiting } from "../src/engine/entries";
import { type Checks, round } from "../src/engine/round";
import { saveUncovered } from "../src/engine/uncovered";
import { restoreSettings, writeSettings } from "./settings";

const report = (warnings: number) => `## Totals\n\n| Measure | Value |\n| --- | --- |\n| Type errors | 0 |\n| Lint warnings | ${warnings} |\n`;
// The repository's debt command: 10 warnings, one more with the file "raise", one less with the file "lower".
const debtScript = `import { existsSync, writeFileSync } from "node:fs";
const warnings = 10 + (existsSync("raise") ? 1 : 0) - (existsSync("lower") ? 1 : 0);
writeFileSync("docs/debt.md", ${JSON.stringify(report(0).replace("| Lint warnings | 0 |\n", ""))} + "| Lint warnings | " + warnings + " |\\n");
`;

afterEach(restoreSettings);

let repo = "";
const run = (args: string[], cwd = repo) => {
	const done = Bun.spawnSync(["git", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};
function branch(name: string, files: Record<string, string>): void {
	run(["checkout", "-q", "-b", name, "main"]);
	for (const [file, content] of Object.entries(files)) writeFileSync(join(repo, file), content);
	run(["add", "-A"]);
	run(["commit", "-q", "-m", `${name}: ${Object.keys(files).join(", ")}`]);
	run(["checkout", "-q", "main"]);
	enqueue(name);
}

beforeEach(() => {
	for (const entry of waiting()) leave(entry);
	saveUncovered({ landings: [], halted: null });
	rmSync(join(queueDir(), "passes.json"), { force: true });
	repo = mkdtempSync(join(tmpdir(), "sonar-queue-debt-"));
	run(["init", "-q", "-b", "main"]);
	run(["config", "user.email", "queue@test"]);
	run(["config", "user.name", "Queue"]);
	for (const folder of ["docs", "tests", "tools"]) mkdirSync(join(repo, folder));
	writeFileSync(join(repo, "tests", "x.test.ts"), "");
	writeFileSync(join(repo, "docs", "README.md"), "");
	writeFileSync(join(repo, "tools", "debt.ts"), debtScript);
	writeFileSync(join(repo, ".gitignore"), "docs/debt.md\n");
	run(["add", "-A"]);
	run(["commit", "-q", "-m", "start"]);
	// The again command fails while the candidate holds the file "broken".
	const again = join(mkdtempSync(join(tmpdir(), "sonar-queue-debt-again-")), "again.ts");
	writeFileSync(again, 'import { existsSync } from "node:fs";\nprocess.exit(existsSync("broken") ? 1 : 0);\n');
	writeSettings({
		repo,
		install: ["bun", "-e", "0"],
		again: ["bun", again, "{files}"],
		debtReport: "docs/debt.md",
		debt: ["bun", "{main}/tools/debt.ts", "--root", "."],
	});
});

test("a culprit that lowered the debt another branch raised: the rest, measured again without it, does not land", async () => {
	branch("feat/raise", { raise: "x\n" });
	branch("feat/broken", { broken: "x\n", lower: "x\n" });
	const red: Verdict = { green: false, red: ["tests/x.test.ts"], quick: false, debt: [], output: "red: tests/x.test.ts" };
	// The gate: x.test.ts red, the debt as main's (10 warnings), the culprit's drop hiding the other's rise.
	const checks: Checks = {
		gate: async (path) => (writeFileSync(join(path, "docs", "debt.md"), report(10)), red),
		full: () => Promise.reject(new Error("a round runs its gate, never every test")),
		again: (path, failed) => partialCheck(path, failed, report(10)),
	};
	const outcome = await round(repo, queueWorktree(repo), waiting(), checks, async () => {});
	expect(outcome).toEqual({ landed: [], setAside: ["feat/broken"], unsettled: "" });
	expect(run(["log", "--format=%s", "-1", "main"])).toBe("start");
	expect(readFileSync(join(queueWorktree(repo), "docs", "debt.md"), "utf8")).toContain("| Lint warnings | 11 |");
}, 60_000);
