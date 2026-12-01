// Copied from Sonar's packages/processes/src/tree.ts.
// Stopping a process with everything it started (a dev server, a watcher): stopped alone, they would go on running,
// orphaned, and on Windows keep their folder locked. Each descendant in the table of processes (./table.ts) is stopped.

import { logged } from "../failures";
import { gitBashDescendants, gitFolder, readGitBashTable } from "./git-bash-windows";
import { readProcessTable } from "./read-table";
import type { ProcessRow } from "./row";
import { descendants } from "./table";

const slashed = (path: string) => path.replaceAll("\\", "/").toLowerCase();

// Windows: what Git Bash started is lost from Windows' table (see ./git-bash-windows.ts). Once one of the tree's
// processes is a program of Git, Git Bash's table adds what it started, then Windows' table what those started, until
// neither adds any.
async function withGitBash(rows: readonly ProcessRow[], ids: readonly number[], started: (pid: number) => number): Promise<number[]> {
	const git = `${slashed(gitFolder())}/`;
	const paths = new Map(rows.map((row) => [row.pid, slashed(row.path)]));
	if (!ids.some((id) => paths.get(id)?.startsWith(git))) return [...ids];
	const table = await readGitBashTable();
	if (!table) return [...ids];
	const all = new Set(ids);
	for (let size = 0; size !== all.size;) {
		size = all.size;
		for (const id of gitBashDescendants(table, [...all])) all.add(id);
		for (const id of descendants(rows, [...all], started)) all.add(id);
	}
	return [...all];
}

export async function stopTree(pid: number): Promise<void> {
	const rows = await readProcessTable().catch(logged("Processes: table not read, the tree is stopped without it", []));
	const started = new Map(rows.map((each) => [each.pid, each.started]));
	const startOf = (id: number) => started.get(id) ?? 0;
	const tree = [pid, ...descendants(rows, [pid], startOf)];
	if (process.platform === "win32") {
		const ids = await withGitBash(rows, tree, startOf);
		// `taskkill /T` follows the reused numbers (measured: a session closed stopped the browser program, started apart
		// long before); without the table, it is what is left.
		const args = rows.length ? ids.flatMap((id) => ["/PID", String(id)]) : ["/T", "/PID", String(pid)];
		await Bun.spawn(["taskkill", "/F", ...args], { stdout: "ignore", stderr: "ignore" }).exited;
		return;
	}
	for (const id of tree) {
		try {
			process.kill(id, "SIGKILL");
		} catch {
			// Already gone.
		}
	}
}
