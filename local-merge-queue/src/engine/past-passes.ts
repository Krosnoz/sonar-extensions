// The tests the queue's last full passes on main found red, or red once and green alone, in ~/.sonar/queue/passes.json,
// each pass with main's head it ran on. A test that already failed in a pass before the landings a pass covers did not
// come from them: it accuses none of their branches (./behind.ts). On 27-28/10/2026, tests red under a loaded machine,
// and red in the passes before, had the queue withdraw or accuse four branches that did not touch them. Written aside
// then renamed.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Option, Schema } from "effect";
import { readOrEmpty, writeAside } from "../lib/tools/fs-atomic";
import { queueDir } from "./entries";
import { git } from "./git";

// About a night of passes. A test main truly broke stays known that long: its failures still reach the main session at
// each pass.
const KEPT_PASSES = 5;

// `minutes`: how long the pass lasted, for the time a branch may land (./eta.ts); missing in a pass noted before.
const Passes = Schema.Array(
	Schema.Struct({ head: Schema.String, at: Schema.String, failed: Schema.Array(Schema.String), minutes: Schema.optionalKey(Schema.Number) }),
);
const json = Schema.fromJsonString(Passes);
const decode = Schema.decodeUnknownOption(json);
const encode = Schema.encodeSync(json);
const file = () => join(queueDir(), "passes.json");

const passes = () => Option.getOrElse(decode(readOrEmpty(file())), () => []);

export function notePass(head: string, failed: readonly string[], minutes?: number): void {
	mkdirSync(queueDir(), { recursive: true });
	const pass = { head, at: new Date().toISOString(), failed: [...new Set(failed)], ...(minutes === undefined ? {} : { minutes }) };
	writeAside(file(), encode([...passes(), pass].slice(-KEPT_PASSES)));
}

// The median length of the kept passes, null before one was timed.
export function passMinutes(): number | null {
	const lasted = passes()
		.flatMap((pass) => (pass.minutes === undefined ? [] : [pass.minutes]))
		.toSorted((a, b) => a - b);
	return lasted[Math.floor(lasted.length / 2)] ?? null;
}

// The tests that failed in a kept pass on `base` or on one of its ancestors.
export const failedBefore = (repo: string, base: string): Set<string> =>
	new Set(passes().flatMap((pass) => (pass.head === base || git(repo, ["merge-base", "--is-ancestor", pass.head, base]).ok ? pass.failed : [])));
