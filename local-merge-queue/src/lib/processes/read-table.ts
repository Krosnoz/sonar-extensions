// Copied from Sonar's packages/processes/src/read-table.ts.
// The table of processes without holding the caller: it takes 0.2 to 1 s for 900 processes on Windows (measured on
// 08/10/2026), which a server cannot spend at once. It is read in a thread of its own, one reading at a time; the thread
// closes after a minute without a question, and does not keep its process alive meanwhile. The ended processes Windows
// keeps (./kept-windows.ts, 80 to 135 ms) are read in the same thread.

import { Worker } from "node:worker_threads";
import type { KeptProcesses } from "./kept-windows";
import type { ProcessRow } from "./row";

const IDLE_MS = 60_000;

let worker: Worker | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;
// One reading at a time: a second question waits for the answer to the first.
let queue: Promise<unknown> = Promise.resolve();

function close(): void {
	void worker?.terminate();
	worker = null;
}

function ask<T>(what: "table" | "kept"): Promise<T> {
	if (idle) clearTimeout(idle);
	worker ??= new Worker(new URL("./table-worker.ts", import.meta.url));
	const current = worker;
	// Held while it reads: the caller may have nothing else keeping its process alive.
	current.ref();
	return new Promise<T>((resolve, reject) => {
		current.once("message", resolve);
		// A thread that failed is not asked again: the next reading starts another.
		const failed = (error: Error) => {
			if (worker === current) close();
			reject(error);
		};
		current.once("error", failed);
		current.once("exit", () => failed(new Error("The table's thread stopped")));
		current.postMessage(what, []);
	}).finally(() => {
		for (const name of ["message", "error", "exit"]) current.removeAllListeners(name);
		current.unref();
		idle = setTimeout(close, IDLE_MS);
		idle.unref();
	});
}

function read<T>(what: "table" | "kept"): Promise<T> {
	const next = queue.then(
		() => ask<T>(what),
		() => ask<T>(what),
	);
	// The queue only puts the reads one after the other: the caller gets the failure of its own read, through `next`.
	queue = next.catch(() => undefined);
	return next;
}

export const readProcessTable = (): Promise<ProcessRow[]> => read("table");

// Null out of Windows, or when the system does not answer.
export const readKeptProcesses = (): Promise<KeptProcesses | null> => read("kept");
