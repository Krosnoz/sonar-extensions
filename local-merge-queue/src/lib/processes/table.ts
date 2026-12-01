// Copied from Sonar's packages/processes/src/table.ts: processTable, mayBeChild and descendants.
// One table of the processes, whichever system Sonar runs on: each process with its parent, its start, its program, its
// command line, its current folder and the memory it committed. Windows reads it from the system itself
// (./windows-table.ts), Linux and macOS from /proc, ps and lsof (./unix-table.ts). The processes of a folder or with an
// argument, a tree to stop, an agent's family and the server's resources all come from it.

import type { ProcessRow } from "./row";
import { linuxTable, macTable } from "./unix-table";
import { windowsTable } from "./windows-table";

// Read at once: 0.2 to 1 s on Windows, the caller held meanwhile (see ./read-table.ts to wait for it instead).
export function processTable(): ProcessRow[] {
	if (process.platform === "win32") return windowsTable();
	return process.platform === "linux" ? linuxTable() : macTable();
}

// Windows reuses process numbers: a process started before the one whose number it names as its parent is no child of
// it (a program started apart keeps its dead parent's number). Unknown starts (0) pass.
export const mayBeChild = (childStarted: number, parentStarted: number): boolean => !(childStarted && parentStarted && childStarted < parentStarted);

// Every descendant of `roots`, the roots left out, the nearest first. `started`: a process's start, in ms (0 unknown).
export function descendants(
	links: readonly { readonly pid: number; readonly ppid: number }[],
	roots: readonly number[],
	started: (pid: number) => number,
): number[] {
	const children = new Map<number, number[]>();
	for (const { pid, ppid } of links) if (pid !== ppid) children.set(ppid, [...(children.get(ppid) ?? []), pid]);
	const seen = new Set(roots);
	const found: number[] = [];
	const queue = [...roots];
	for (const parent of queue) {
		for (const child of children.get(parent) ?? []) {
			if (seen.has(child) || !mayBeChild(started(child), started(parent))) continue;
			seen.add(child);
			found.push(child);
			queue.push(child);
		}
	}
	return found;
}
