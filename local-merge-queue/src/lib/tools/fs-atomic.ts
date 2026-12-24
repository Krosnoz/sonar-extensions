// Copied from Sonar's tools/lib/fs-atomic.ts, but readOrEmptyApart.
// Files the tools share with a reader that may look at any moment (the machine view, another agent's `bun queue.js`).

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

// Written aside then renamed: a reader never sees half of it.
export function writeAside(file: string, text: string): void {
	writeFileSync(`${file}.tmp`, text);
	renameSync(`${file}.tmp`, file);
}

// A file that is missing or gone meanwhile reads as an empty one: its caller decodes it, and falls back.
export function readOrEmpty(file: string): string {
	try {
		return readFileSync(file, "utf8");
	} catch {
		return "";
	}
}
// The same without holding the caller, for Sonar's server, whose one thread answers every page and every agent: on a
// loaded computer, the system holds such a read for seconds.
export const readOrEmptyApart = (file: string): Promise<string> => readFile(file, "utf8").catch(() => "");
