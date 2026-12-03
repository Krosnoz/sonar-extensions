// The branches waiting in the merge queue, in its folder (~/.sonar/queue by default): one file per branch, named by its arrival so that the
// oldest goes first. Written aside then renamed: a reader never sees one half written. Several agents may add theirs at
// the same moment.

import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Option, Schema } from "effect";
import { readOrEmpty, writeAside } from "../lib/tools/fs-atomic";
import { queueSettings } from "./settings";

// What the runner said last of a branch: a time (`at`), or an unknown end, said again at `again`. Kept apart: on
// 19/11/2026, the next reminder kept as a time said made the session hear "the time said (around 01:21)", never said.
const Said = Schema.Union([Schema.Struct({ at: Schema.Number }), Schema.Struct({ again: Schema.Number })]);
export type Said = typeof Said.Type;

// by: the handle of the session that put the branch there, told what becomes of it (./notify.ts). expected: the time it
// was told the branch may land, told again once past (./late.ts). said: what the runner said last (./late.ts), in the
// file: a runner started after a halt knows it (22/11/2026).
export type Entry = { branch: string; at: string; file: string; by?: string; expected?: string; said?: Said };

const decodeEntry = Schema.decodeUnknownOption(
	Schema.fromJsonString(
		Schema.Struct({
			branch: Schema.String,
			at: Schema.String,
			by: Schema.optionalKey(Schema.String),
			expected: Schema.optionalKey(Schema.String),
			said: Schema.optionalKey(Said),
		}),
	),
);

export const queueDir = (): string => queueSettings().folder;
const entriesDir = () => join(queueDir(), "entries");

export function waiting(): Entry[] {
	mkdirSync(entriesDir(), { recursive: true });
	return readdirSync(entriesDir())
		.filter((name) => name.endsWith(".json"))
		.toSorted()
		.flatMap((name) => {
			const file = join(entriesDir(), name);
			// Gone meanwhile (landed by the runner): skipped.
			return Option.match(decodeEntry(readOrEmpty(file)), { onNone: () => [], onSome: (entry) => [{ ...entry, file }] });
		});
}

// How many branches this process queued: two queued in the same millisecond keep each its file, in their order.
let queued = 0;

// A branch already waiting keeps its place.
export function enqueue(branch: string, by?: string, expected?: string): Entry {
	const known = waiting().find((entry) => entry.branch === branch);
	if (known) return known;
	const entry = { branch, at: new Date().toISOString(), ...(by ? { by } : {}), ...(expected ? { expected } : {}) };
	const file = join(entriesDir(), `${Date.now()}-${process.pid}-${String(queued++).padStart(4, "0")}.json`);
	writeAside(file, JSON.stringify(entry));
	return { ...entry, file };
}

// A branch gone meanwhile (landed) is not written back.
export function keepSaid(entry: Entry, said: Said): void {
	const { file, ...kept } = entry;
	if (existsSync(file)) writeAside(file, JSON.stringify({ ...kept, said }));
}

export function leave(entry: Entry): void {
	rmSync(entry.file, { force: true });
}
