// Copied from Sonar's tools/lib/lock.ts.
// A lock file one process at a time holds (the merge queue's runner, a full check).

import { linkSync, rmSync, writeFileSync } from "node:fs";

// Written aside, then linked under the lock's name: the link fails if the lock exists, and a lock is never seen half
// written. False when another process holds it.
export function linkLock(file: string, content: string): boolean {
	const aside = `${file}.${process.pid}`;
	writeFileSync(aside, content);
	try {
		linkSync(aside, file);
		return true;
	} catch {
		return false;
	} finally {
		rmSync(aside, { force: true });
	}
}
