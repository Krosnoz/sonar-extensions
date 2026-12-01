// A branch still waits past the time its session said: the queue tells that session the new time by itself, so the user
// never has to ask "where are we?". On 17/11/2026, "around 07:38" passed by 1 h 20 and nothing said so. The first time
// is the one `bun run queue` said (the entry's `expected`); then the one the runner said last, kept in the entry's file.

import type { QueueState } from "../lib/machine-files";
import { type Entry, keepSaid, type Said } from "./entries";
import { clock, expectedEnd, type PassAhead, passFirst } from "./eta";
import { messages } from "./i18n-messages";

// An unknown end is said again after this long.
const UNKNOWN_AGAIN_MS = 30 * 60_000;

export type Late = { branch: string; by?: string; text: string };

// What the session heard last: from the runner, else the time `bun run queue` said. Null when queued with an unknown end.
function lastSaid(entry: Entry): Said | null {
	if (entry.said) return entry.said;
	const expected = Date.parse(entry.expected ?? "");
	return Number.isNaN(expected) ? null : { at: expected };
}

// `graceMs`: how long past the time said a branch waits before its session hears.
export function lateNews(entries: readonly Entry[], state: QueueState, pass: PassAhead, now: number, graceMs: number): Late[] {
	const branches = entries.map((entry) => entry.branch);
	return entries.flatMap((entry) => {
		const last = lastSaid(entry);
		const time = last && "at" in last ? last.at : null;
		if (time !== null && now < time + graceMs) return [];
		const end = expectedEnd(state, branches, entry.branch, now, pass);
		// No time said: the known end goes out as soon as it is known. On 18/11/2026, one waited 3 h 38 without a time, the
		// pass's length known after 1 h 42. An end said unknown is said again every 30 minutes, without a time.
		if (!end && time === null && !(last && "again" in last && now >= last.again)) return [];
		keepSaid(entry, end ? { at: end.at.getTime() } : { again: now + UNKNOWN_AGAIN_MS });
		const line = messages.waiting(entry.branch, branches.indexOf(entry.branch) + 1, branches.length, end ? clock(end.at) : null, passFirst(state, pass));
		const text =
			time !== null
				? messages.late(entry.branch, clock(new Date(time)), line)
				: end
					? messages.known(entry.branch, line)
					: messages.stillUnknown(entry.branch, line);
		return [{ branch: entry.branch, ...(entry.by ? { by: entry.by } : {}), text }];
	});
}

// The queue stopped, and its sessions heard it: no time said holds. Started again, the runner tells the end it knows as
// news; on 22/11/2026, a session told "around 22:04" heard after a halt that "around 17:54" had passed.
export function endsUnknown(entries: readonly Entry[], now: number): void {
	for (const entry of entries) keepSaid(entry, { again: now + UNKNOWN_AGAIN_MS });
}
