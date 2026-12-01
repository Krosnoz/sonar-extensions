// Copied from Sonar's packages/processes/src/table-worker.ts.
// The thread that reads the table of processes and the ended processes Windows keeps, for ./read-table.ts.

import { parentPort } from "node:worker_threads";
import { keptProcesses } from "./kept-windows";
import { processTable } from "./table";

// Nothing to transfer: the answer is copied.
parentPort?.on("message", (what) => parentPort?.postMessage(what === "kept" ? keptProcesses() : processTable(), []));
