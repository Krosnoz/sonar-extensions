// Copied from Sonar's packages/processes/src/lock.ts, but lockHolderApart.
// A lock file's holder: the process written on its first line, while it runs and still touches the file. A holder that
// has not touched it for 2 minutes is gone (Windows reuses process numbers: a live number alone proves nothing). The
// next lines, when the lock has them: when the holder started, and its folder.

import { readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { isAlive } from "./alive";

const STALE_MS = 120_000;

type Holder = { readonly pid: number; readonly since: string; readonly folder: string };
const fresh = (mtimeMs: number): boolean => Date.now() - mtimeMs < STALE_MS;
function holderIn(text: string): Holder | null {
	const [pid = "", since = "", folder = ""] = text.split("\n");
	const number = Number(pid);
	return Number.isInteger(number) && number > 0 && isAlive(number) ? { pid: number, since: since.trim(), folder: folder.trim() } : null;
}

export function lockHolder(file: string): Holder | null {
	try {
		return fresh(statSync(file).mtimeMs) ? holderIn(readFileSync(file, "utf8")) : null;
	} catch {
		// No lock file, or one removed while it was read: nobody holds it.
		return null;
	}
}

// The same without holding the caller (../tools/fs-atomic.ts, readOrEmptyApart).
export async function lockHolderApart(file: string): Promise<Holder | null> {
	try {
		return fresh((await stat(file)).mtimeMs) ? holderIn(await readFile(file, "utf8")) : null;
	} catch {
		return null;
	}
}
