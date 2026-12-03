// The branches waiting in the merge queue, in its folder (~/.sonar/queue by default): one file per branch, named by its arrival so that the
// oldest goes first. Written aside then renamed: a reader never sees one half written. Several agents may add theirs at
// the same moment.

import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Option, Schema } from "effect";
import { readOrEmpty, writeAside } from "../lib/tools/fs-atomic";
import { git } from "./git";
import { queueSettings } from "./settings";

// What the runner said last of a branch: a time (`at`), or an unknown end, said again at `again`. Kept apart: on
// 19/11/2026, the next reminder kept as a time said made the session hear "the time said (around 01:21)", never said.
const Said = Schema.Union([Schema.Struct({ at: Schema.Number }), Schema.Struct({ again: Schema.Number })]);
export type Said = typeof Said.Type;

// by: the handle of the session that put the branch there, told what becomes of it (./notify.ts). expected: the time it
// was told the branch may land, told again once past (./late.ts). said: what the runner said last (./late.ts), in the
// file: a runner started after a halt knows it (22/11/2026). asked: how many times the branch was put there, absent for
// once: a round leaves the entry only as it read it. head: the branch's commit when it was put there, the one a round
// lands; absent when its folder could not read it (the branch's tip then).
export type Entry = { branch: string; at: string; file: string; by?: string; expected?: string; said?: Said; asked?: number; head?: string };

const decodeEntry = Schema.decodeUnknownOption(
	Schema.fromJsonString(
		Schema.Struct({
			branch: Schema.String,
			at: Schema.String,
			by: Schema.optionalKey(Schema.String),
			expected: Schema.optionalKey(Schema.String),
			said: Schema.optionalKey(Said),
			asked: Schema.optionalKey(Schema.Number),
			head: Schema.optionalKey(Schema.String),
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

// The commit handed to the queue: the one Sonar's merge command announced for this branch (SONAR_MERGE_HEAD, verified
// before it), else the branch's commit now, read in the folder that puts it in the queue (a worktree of the repository,
// whose branches it shares). A commit that comes on the branch afterwards was not handed to the queue, and is not landed
// with it: no one checked it.
const headOf = (branch: string): string | undefined => {
	const announced = process.env["SONAR_MERGE_BRANCH"] === branch ? process.env["SONAR_MERGE_HEAD"] : undefined;
	if (announced) return announced;
	const read = git(process.cwd(), ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
	return read.ok && read.out ? read.out : undefined;
};

// A branch already waiting keeps its place. Put there again, its entry says so, with its commit now: a round under way may
// have built it before a new commit, and must not take it out once it landed the commits before.
export function enqueue(branch: string, by?: string, expected?: string): Entry {
	const head = headOf(branch);
	const pinned = head ? { head } : {};
	const known = waiting().find((entry) => entry.branch === branch);
	if (known) {
		const { file, ...kept } = known;
		const again = { ...kept, asked: (known.asked ?? 1) + 1, ...pinned };
		writeAside(file, JSON.stringify(again));
		return { ...again, file };
	}
	const entry = { branch, at: new Date().toISOString(), ...(by ? { by } : {}), ...(expected ? { expected } : {}), ...pinned };
	const file = join(entriesDir(), `${Date.now()}-${process.pid}-${String(queued++).padStart(4, "0")}.json`);
	writeAside(file, JSON.stringify(entry));
	return { ...entry, file };
}

// A branch gone meanwhile (landed) is not written back. Read again: put in the queue again since `entry` was read, it keeps
// saying so.
export function keepSaid(entry: Entry, said: Said): void {
	const now = Option.getOrUndefined(decodeEntry(readOrEmpty(entry.file)));
	if (now && existsSync(entry.file)) writeAside(entry.file, JSON.stringify({ ...now, said }));
}

// Put in the queue again since `entry` was read, the branch waits for the next round: the round landed or set aside what it
// built, maybe not the commit that came after. `same`: the commit handed again (`head` of the entry as read now), else the
// branch, is still the commit the round landed, so nothing new waits; asked after the file is read, it sees the commit
// that came before a queuing read there.
export function leave(entry: Entry, same: (now: { head?: string }) => boolean = () => false): void {
	const now = Option.getOrUndefined(decodeEntry(readOrEmpty(entry.file)));
	if ((now?.asked ?? 1) !== (entry.asked ?? 1) && !same(now ?? {})) return;
	rmSync(entry.file, { force: true });
}
