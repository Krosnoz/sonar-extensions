// The files of the queue and of the full check it runs, as Sonar's server read them before the queue became an
// extension (its apps/server/src/merge-queue/files.ts): the queue's state, its entries, its runner's lock and log, the
// full check's lock and progress. Each read is short and synchronous; a file missing or unreadable reads as nothing.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Option, Schema } from "effect";
import { QueueState } from "../lib/machine-files";
import { readOrEmpty } from "../lib/tools/fs-atomic";

// What the full check says of itself while it runs (Sonar's packages/api/src/machine-files.ts, VerifyProgress).
const CheckFile = Schema.Struct({
	name: Schema.String,
	state: Schema.Literals(["waiting", "running", "green", "failed", "again", "unstable", "red"]),
	seconds: Schema.NullOr(Schema.Number),
});
const CheckProgress = Schema.Struct({
	pid: Schema.Number,
	folder: Schema.String,
	since: Schema.String,
	jobs: Schema.Number,
	phase: Schema.Literals(["tests", "again", "debt", "done"]),
	files: Schema.Array(CheckFile),
	expected: Schema.Record(Schema.String, Schema.Number),
	endedAt: Schema.NullOr(Schema.String),
});
export type CheckProgress = typeof CheckProgress.Type;

const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(QueueState));
const decodeProgress = Schema.decodeUnknownOption(Schema.fromJsonString(CheckProgress));
const decodeEntry = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ branch: Schema.String, at: Schema.String })));

export const stateOf = (file: string): QueueState | null => Option.getOrNull(decodeState(readOrEmpty(file)));
export const progressOf = (file: string): CheckProgress | null => Option.getOrNull(decodeProgress(readOrEmpty(file)));

// The branches in the queue, the oldest first (../engine/entries.ts): the truth even between two rounds, when
// state.json does not list a branch queued since.
export function entriesOf(folder: string): { readonly branch: string; readonly at: string }[] {
	try {
		const names = readdirSync(join(folder, "entries"))
			.filter((name) => name.endsWith(".json"))
			.toSorted();
		return names.flatMap((name) => Option.toArray(decodeEntry(readOrEmpty(join(folder, "entries", name)))));
	} catch {
		// No folder of entries: no branch queued.
		return [];
	}
}

export type Round = { readonly at: number; readonly landed: readonly string[]; readonly setAside: readonly string[] };

// "16/10/2026 14:03:12 Landed: a, b. Set aside: none." as the runner writes it (toLocaleString): day first, or month
// first with a comma and AM/PM (en-US).
const LANDED = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(,?) (\d{1,2}):(\d{2}):(\d{2})(?: ([AP]M))? Landed: (.*)\. Set aside: (.*)\.$/;

const branches = (list: string): string[] => (list === "none" ? [] : list.split(", "));

function roundsOfLog(log: string): Round[] {
	return log.split("\n").flatMap((line) => {
		const found = LANDED.exec(line.trimEnd());
		if (!found) return [];
		const [, first = "", second = "", year, comma, hours = "", minutes, seconds, half, landed = "", setAside = ""] = found;
		const [day, month] = comma ? [second, first] : [first, second];
		const hour = (Number(hours) % (half ? 12 : 24)) + (half === "PM" ? 12 : 0);
		const at = new Date(Number(year), Number(month) - 1, Number(day), hour, Number(minutes), Number(seconds)).getTime();
		return [{ at, landed: branches(landed), setAside: branches(setAside) }];
	});
}

// The runner's log only grows, and the rounds are asked every minute: parsed again only once it changed.
const logs = new Map<string, { size: number; mtimeMs: number; rounds: Round[] }>();
export function logRounds(file: string): Round[] {
	try {
		const { size, mtimeMs } = statSync(file);
		const known = logs.get(file);
		if (known?.size === size && known.mtimeMs === mtimeMs) return known.rounds;
		const rounds = roundsOfLog(readOrEmpty(file));
		logs.set(file, { size, mtimeMs, rounds });
		return rounds;
	} catch {
		// No log yet: no round.
		return [];
	}
}
