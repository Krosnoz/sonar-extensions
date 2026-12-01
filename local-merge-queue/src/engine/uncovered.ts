// The landings no full run has covered yet, in ~/.sonar/queue/uncovered.json: a round lands after its short gate, and
// every test runs later on main (./behind.ts). Each landing keeps main before and after it, and its branches in order,
// each with the head it brought main to (its own commits go from the head before it, or from `base`) and the session
// that put it in the queue, to be told if it is withdrawn. The landing's head also holds its debt report. `halted`:
// main's head when the queue could not withdraw what made it red; nothing lands until main moves from there, or until
// `failed`, the checks still red then, pass again on it (./runner.ts). Written aside then renamed.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Option, Schema } from "effect";
import { readOrEmpty, writeAside } from "../lib/tools/fs-atomic";
import { queueDir } from "./entries";

const Landing = Schema.Struct({
	base: Schema.String,
	head: Schema.String,
	at: Schema.String,
	branches: Schema.Array(Schema.Struct({ branch: Schema.String, head: Schema.String, by: Schema.optionalKey(Schema.String) })),
});
export type Landing = typeof Landing.Type;

// A branch of a landing, its commits from `from` to `head`; `landing`: its landing's place in the list, `place` its own in
// its landing.
export type Landed = { branch: string; by?: string; from: string; head: string; landing: number; place: number };

// The checks a halt keeps: those of ./checks.ts#Verdict that run again.
const Failed = Schema.Struct({ red: Schema.Array(Schema.String), quick: Schema.Boolean, debt: Schema.Array(Schema.String) });
export type Failed = typeof Failed.Type;

const Uncovered = Schema.Struct({
	landings: Schema.Array(Landing),
	halted: Schema.NullOr(Schema.Struct({ at: Schema.String, why: Schema.String, failed: Schema.optionalKey(Failed) })),
});
export type Uncovered = typeof Uncovered.Type;

const json = Schema.fromJsonString(Uncovered);
const decode = Schema.decodeUnknownOption(json);
const encode = Schema.encodeSync(json);
const file = () => join(queueDir(), "uncovered.json");

export const uncovered = (): Uncovered => Option.getOrElse(decode(readOrEmpty(file())), () => ({ landings: [], halted: null }));

export function saveUncovered(value: Uncovered): void {
	mkdirSync(queueDir(), { recursive: true });
	writeAside(file(), encode(value));
}

export const noteLanding = (landing: Landing): void => {
	const now = uncovered();
	saveUncovered({ ...now, landings: [...now.landings, landing] });
};

export const branchesOf = (landings: readonly Landing[]): string[] => landings.flatMap((landing) => landing.branches.map((each) => each.branch));

// Every branch of the landings, in the order they came to main.
export const landedOf = (landings: readonly Landing[]): Landed[] =>
	landings.flatMap((landing, at) =>
		landing.branches.map((each, place) => ({
			branch: each.branch,
			...(each.by ? { by: each.by } : {}),
			from: landing.branches[place - 1]?.head ?? landing.base,
			head: each.head,
			landing: at,
			place,
		})),
	);

// The landings that came after a branch: the rest of its own landing, then the next ones, as they landed.
export function landingsAfter(landings: readonly Landing[], branch: Landed): Landing[] {
	const own = landings[branch.landing];
	const rest = own?.branches.slice(branch.place + 1) ?? [];
	return [...(own && rest.length ? [{ ...own, base: branch.head, branches: rest }] : []), ...landings.slice(branch.landing + 1)];
}

// The landings without the branches withdrawn: a landing splits where one went, the next branch's commits starting from
// its head, not from the one before it.
export function landingsWithout(landings: readonly Landing[], gone: ReadonlySet<string>): Landing[] {
	return landings.flatMap((landing) => {
		const parts: Landing[] = [];
		let base = landing.base;
		let kept: Landing["branches"][number][] = [];
		for (const each of landing.branches) {
			if (!gone.has(each.branch)) kept.push(each);
			else {
				if (kept.length) parts.push({ ...landing, base, branches: kept });
				[base, kept] = [each.head, []];
			}
		}
		return kept.length ? [...parts, { ...landing, base, branches: kept }] : parts;
	});
}
