// Copied from Sonar's packages/processes/src/priority.ts: lowerPriority alone.
// An agent's commands (tests, builds, a loop that never ends) must not take the machine from its user: measured on
// 01/10/2026, 24 busy loops started by an agent left the PC unusable until it was restarted. A session, once started,
// runs at the lowest priority (idle), and so does all it starts: on Windows held by a job (see job-windows.ts), on Unix by its nice
// value, which only a privilege can undo. The merge queue's checks run below normal: above the agents, below the user's
// applications (measured on 26/10/2026: at the agents' level, a full check took twice as long). The system still gives
// both every idle core: it only serves the desktop and Sonar first when the cores are full.

import { constants, setPriority } from "node:os";
import { holdLow, type Low } from "./job-windows";

// Gone meanwhile, or not allowed: the process keeps its priority.
export function lowerPriority(pid: number, low: Low = "below"): void {
	if (process.platform === "win32" && holdLow(pid, low)) return;
	try {
		setPriority(pid, low === "idle" ? constants.priority.PRIORITY_LOW : constants.priority.PRIORITY_BELOW_NORMAL);
	} catch {}
}
