// Copied from Sonar's packages/processes/src/sync-runs.ts: noted alone.
// Programs run to their end while the thread waits (Bun.spawnSync): nothing else of the process runs meanwhile, not even
// its timers. On 08/11/2026 the server's journal showed a stall of 25 s with no processor time spent: the server waited,
// and nothing said on what. Each such run is noted with its length, so that the journal names the one that held a stall.
// Here, at the bottom: @sonar/git runs most of them and takes it from this package, never the other way round.

import { basename } from "node:path";

export type SyncRun = {
	// The program's name, without its folder nor its extension.
	readonly program: string;
	// Its arguments, cut to ARGS_CHARS.
	readonly args: string;
	readonly cwd: string;
	readonly ms: number;
};

type Noted = SyncRun & { readonly startedAt: number };

const ARGS_CHARS = 120;
// The journal's watch reads them at each of its ticks, every half second: a minute is plenty.
const KEPT_MS = 60_000;
const ended: Noted[] = [];

// `run` timed and noted under `command`, whatever its end.
export function noted<T>(command: readonly string[], cwd: string, run: () => T): T {
	const startedAt = performance.now();
	try {
		return run();
	} finally {
		const end = performance.now();
		const [program = "", ...args] = command;
		ended.push({
			program: basename(program).replace(/\.(exe|cmd|bat)$/i, ""),
			args: args.join(" ").slice(0, ARGS_CHARS),
			cwd,
			ms: Math.round(end - startedAt),
			startedAt,
		});
		while (ended[0] && end - ended[0].startedAt - ended[0].ms > KEPT_MS) ended.shift();
	}
}
