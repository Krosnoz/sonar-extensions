// Copied from Sonar's packages/processes/src/lock.ts.
// A lock file's holder: the process written on its first line, while it runs and still touches the file. A holder that
// has not touched it for 2 minutes is gone (Windows reuses process numbers: a live number alone proves nothing). The
// next lines, when the lock has them: when the holder started, and its folder.

import { readFileSync, statSync } from "node:fs";
import { isAlive } from "./alive";

const STALE_MS = 120_000;

export function lockHolder(file: string): { readonly pid: number; readonly since: string; readonly folder: string } | null {
	try {
		if (Date.now() - statSync(file).mtimeMs >= STALE_MS) return null;
		const [pid = "", since = "", folder = ""] = readFileSync(file, "utf8").split("\n");
		const number = Number(pid);
		return Number.isInteger(number) && number > 0 && isAlive(number) ? { pid: number, since: since.trim(), folder: folder.trim() } : null;
	} catch {
		// No lock file, or one removed while it was read: nobody holds it.
		return null;
	}
}
