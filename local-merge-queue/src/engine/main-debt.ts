// main's debt, the reference a batch must not raise (./checks.ts): the report the gate measured on the last batch that
// landed, or the full pass behind on main's head (./behind.ts), kept in the queue's folder. A repository that commits its
// report gives main's committed one until then; Sonar's own does not commit it any more: its changes went into commits
// of their own, which only said "Debt report up to date". The runner's log says each total that changed.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { totals } from "../lib/tools/debt-totals";
import { readOrEmpty, writeAside } from "../lib/tools/fs-atomic";
import { baseBranch } from "../lib/tools/git";
import { queueDir } from "./entries";
import { git, mainFolder } from "./git";
import { queueSettings } from "./settings";

const keptFile = () => join(queueDir(), "main-debt.md");

// main's report; empty without a debt report in the settings, or before any was measured nor committed.
export function mainDebt(repo: string): string {
	const file = queueSettings().debtReport;
	if (!file) return "";
	if (existsSync(keptFile())) return readOrEmpty(keptFile());
	const committed = git(mainFolder(repo), ["show", `${baseBranch(repo)}:${file}`]);
	return committed.ok ? committed.out : "";
}

// Keeps the report of the worktree at `path`, now main's, and gives the totals that changed, worded
// "Debt: <measure> <before> → <after>".
export function keepMainDebt(path: string): string[] {
	const file = queueSettings().debtReport;
	if (!file || !existsSync(join(path, file))) return [];
	const report = readFileSync(join(path, file), "utf8");
	const [was, is] = [totals(readOrEmpty(keptFile())), totals(report)];
	writeAside(keptFile(), report);
	return [...is].flatMap(([measure, count]) => (was.get(measure) === count ? [] : [`Debt: ${measure} ${was.get(measure) ?? "—"} → ${count}`]));
}
