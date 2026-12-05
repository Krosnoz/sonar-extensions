// The server entry: Sonar calls start(api) when it starts, with the extension switched on. It copies the extension's
// settings for the queue's program (./server/settings.ts), fills Sonar's merge queue port with what the queue's files
// say (./server/port.ts), gives the agents the tool that puts a branch in the queue (./server/tool.ts), and starts the
// queue's runner again when work is left for it. It imports nothing of Sonar when it runs: the contract gives types
// and its answers' bounds only.

import { join } from "node:path";
import type { ServerApi } from "@sonar/extension";
import { mergeQueue } from "./server/port";
import { writeQueueSettings } from "./server/settings";
import { queueTool } from "./server/tool";

// The runner outlives Sonar, not the computer's restart: without this, it stayed gone until a branch was put in the
// queue, and the landings waited uncovered, the night's full pass with them. The queue's command decides whether work
// is left (../queue.ts, `--resume`).
export async function resumeQueue(script: string, dataDir: string): Promise<void> {
	await Bun.spawn([process.execPath, script, "--data", dataDir, "--resume"], { stdout: "ignore", stderr: "ignore" }).exited;
}

// `script`: the queue's command the tool runs, which the tests give.
export async function startQueue(api: ServerApi, script: string) {
	await writeQueueSettings(api);
	api.provide.mergeQueue(mergeQueue(api.dataDir, script));
	api.tools.add(queueTool(api, script));
	// Not waited for: Sonar's start does not wait for the queue's.
	void resumeQueue(script, api.dataDir);
}

// Built, queue.js lies beside server.js (../scripts/build.ts).
export function start(api: ServerApi) {
	return startQueue(api, join(import.meta.dir, "queue.js"));
}
