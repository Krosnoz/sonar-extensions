// Copied from Sonar's packages/processes/src/alive.ts.
import { readFileSync } from "node:fs";

// Linux keeps a stopped process as a zombie until its parent reaps it, which an init-less container never does: signal
// 0 still reaches it. Its state, after the name in parentheses, is Z.
function zombie(pid: number): boolean {
	if (process.platform !== "linux") return false;
	try {
		return /\)\s+Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
	} catch {
		return false;
	}
}

// Whether a process still runs, on every system: signal 0 tests it without touching it. EPERM: it runs, under another
// user.
export function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return !zombie(pid);
	} catch (error) {
		return error instanceof Error && "code" in error && error.code === "EPERM";
	}
}
