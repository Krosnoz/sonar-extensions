// The server entry: Sonar calls start(api) when it starts, with the extension switched on. It copies the extension's
// settings for the queue's program (./server/settings.ts), fills Sonar's merge queue port with what the queue's files
// say (./server/port.ts), and gives the agents the tool that puts a branch in the queue (./server/tool.ts). It imports
// nothing of Sonar when it runs: the contract gives types and its answers' bounds only.

import { join } from "node:path";
import type { ServerApi } from "@sonar/extension";
import { mergeQueue } from "./server/port";
import { writeQueueSettings } from "./server/settings";
import { queueTool } from "./server/tool";

// `script`: the queue's command the tool runs, which the tests give.
export async function startQueue(api: ServerApi, script: string) {
	await writeQueueSettings(api);
	api.provide.mergeQueue(mergeQueue(api.dataDir, script));
	api.tools.add(queueTool(api, script));
}

// Built, queue.js lies beside server.js (../scripts/build.ts).
export function start(api: ServerApi) {
	return startQueue(api, join(import.meta.dir, "queue.js"));
}
