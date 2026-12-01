// Copied from Sonar's tools/lib/fs-atomic.ts.
// Files the tools share with a reader that may look at any moment (the machine view, another agent's `bun run queue`).

import { readFileSync, renameSync, writeFileSync } from "node:fs";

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
