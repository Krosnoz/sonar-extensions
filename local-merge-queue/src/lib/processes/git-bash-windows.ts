// Copied from Sonar's packages/processes/src/git-bash-windows.ts.
// Windows: what Git Bash started under some processes. Git Bash (MSYS2, a Cygwin) starts each program it runs as a new
// Windows process and ends the one that started it: Windows' table then names a dead parent, and an agent's command
// (`sleep`, a test run) is no descendant of the agent there (measured on 18/11/2026: a session stopped, its `sleep` ran
// on). Git Bash keeps its own table of its processes with their parents and their Windows numbers (`ps -W`), read in
// about 0.5 s with 500 processes.

import { existsSync } from "node:fs";
import { win32 } from "node:path";
import { bashBinary } from "./bash";
import { runCommand } from "./run";

// A row of `ps -W`: PID PPID PGID WINPID, then what the descent does not need.
const ROW = /^\s*(\d+)\s+(\d+)\s+\d+\s+(\d+)\s/;

// The Windows numbers of all Git Bash started under `windowsPids`, as deep as its table goes, those given left out. Pure.
export function gitBashDescendants(table: string, windowsPids: readonly number[]): number[] {
	const rows = table.split("\n").flatMap((line) => {
		const found = ROW.exec(line);
		return found ? [{ pid: Number(found[1]), parent: Number(found[2]), windows: Number(found[3]) }] : [];
	});
	const given = new Set(windowsPids);
	const seen = new Set(rows.filter((row) => given.has(row.windows)).map((row) => row.pid));
	const found: number[] = [];
	for (let parents = seen; parents.size > 0;) {
		const children = rows.filter((row) => parents.has(row.parent) && !seen.has(row.pid));
		for (const child of children) {
			seen.add(child.pid);
			if (!given.has(child.windows)) found.push(child.windows);
		}
		parents = new Set(children.map((child) => child.pid));
	}
	return found;
}

// Git's folder, where its programs live: <Git>/bin/bash.exe.
export const gitFolder = (): string => win32.dirname(win32.dirname(bashBinary()));

// Git Bash's table; null where Git Bash's `ps` is not or does not answer.
export async function readGitBashTable(): Promise<string | null> {
	const ps = win32.join(gitFolder(), "usr", "bin", "ps.exe");
	if (!existsSync(ps)) return null;
	const read = await runCommand([ps, "-W"], { timeoutMs: 10_000 }).catch(() => null);
	return read && read.code === 0 && !read.timedOut ? read.stdout : null;
}
