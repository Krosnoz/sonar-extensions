// What the full passes taught the gate, in the file of the setting `missed` (<the queue's folder>/missed.json by default;
// Sonar's check reads ~/.sonar/dev/verify/missed.json): each test a pass found red on main after a
// branch its gate had let through, with the files that branch changed. The next gate whose changes touch one of these
// files runs the test (../verify/gate.ts#gateTests, which reads the file by ../verify/taught.ts: the queue keeps its own
// schema, and tools/tests/verify-taught.test.ts holds the two together). On 13/11/2026, 9 tests red after 4 branches
// were found by the full pass alone, among 16 landings: none had a name or an import the gate could read. Noted once the
// queue withdrew the branch and the test passed without it, or at a halt on the branch it could not withdraw, the tests
// red at its head that halving found green right before it (./behind.ts#withdrawEach): on 14/11/2026, a halt noted none
// of the 5 page tests its culprit broke. Written aside then renamed.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Option, Schema } from "effect";
import { readOrEmpty, writeAside } from "../lib/tools/fs-atomic";
import { git, lines } from "./git";
import { queueSettings } from "./settings";
import type { Landed } from "./uncovered";

// A pair stays while newer ones do not push it out: a file that broke a far test once does it again.
const KEPT_MISSED = 60;
// A branch's own tests and documents teach nothing: the gate already runs a changed test, and no test runs a document.
const TAUGHT_BY = /^(?!.*\.(test|page)\.ts$)(?!.*\.md$)/;

const Missed = Schema.Array(Schema.Struct({ test: Schema.String, files: Schema.Array(Schema.String), branch: Schema.String, at: Schema.String }));
const json = Schema.fromJsonString(Missed);
const decode = Schema.decodeUnknownOption(json);
const encode = Schema.encodeSync(json);

const file = (): string => queueSettings().missed;

export const missed = (): typeof Missed.Type => Option.getOrElse(decode(readOrEmpty(file())), () => []);

// `tests`: those red on main with the branch, green without it or right before it.
export function noteMissed(repo: string, branch: Landed, tests: readonly string[]): void {
	const files = lines(git(repo, ["diff", "--name-only", branch.from, branch.head]).out).filter((each) => TAUGHT_BY.test(each));
	if (!tests.length) return;
	const path = file();
	mkdirSync(dirname(path), { recursive: true });
	const at = new Date().toISOString();
	const pairs = tests.map((test) => ({ test, files, branch: branch.branch, at }));
	// Every pair, never cut, with the branch's commits, in a log beside the file (missed.json, then missed.jsonl): a rule
	// that chooses the gate's tests is judged on the tests the gate let through, and the 60 kept for the gate left 24
	// branches of the 43 withdrawn in 7 weeks (03/12/2026), found again by the dates of main's commits.
	appendFileSync(`${path}l`, pairs.map((pair) => `${JSON.stringify({ ...pair, from: branch.from, head: branch.head })}\n`).join(""));
	if (files.length) writeAside(path, encode([...missed(), ...pairs].slice(-KEPT_MISSED)));
}
