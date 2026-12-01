// Copied from Sonar's packages/git/src/test-guard.ts.
// What a branch does to the tests, against its base: a test file removed, a test skipped or focused (.skip, .only,
// .todo, skipIf…), checks taken out of a test file, a file that sets the tests or judges them changed. An agent that
// cannot make a test pass may weaken it; nothing else would see it. Each such change is allowed once a commit of the
// branch says it, with its reason, on a line "Test-change: <file>: <reason>" (a git trailer, as Chromium's footers):
// the merge queue refuses the others, and the user reads the reasons before the merge.
// Counted file by file: a test moved to another file shows as checks taken out, and is said as such (measured on main's
// last 400 commits, 13 % would have needed a line; by test names, 16 %, mostly names reworded).

import { gitAsync } from "./run";

// The globs, from the repository's root, of its test files, and of the files that set or judge the tests.
export type GuardPatterns = { readonly tests: readonly string[]; readonly guarded: readonly string[] };
export type TestChangeKind = "removed" | "skipped" | "fewer" | "guarded";
// `before` and `after`: the skips or the checks counted in the file; `reason`: what the branch said, null when nothing.
export type TestChange = { file: string; kind: TestChangeKind; before: number; after: number; reason: string | null };

export const TEST_CHANGE = "Test-change";

// A test skipped, focused or left to do, in Bun, Vitest, Jest and node:test.
const SKIPS = /\b(?:test|it|describe)\.(?:skip|only|todo|skipIf|todoIf|failing)\b|\b(?:xit|xtest|xdescribe|fit|fdescribe)\(|\{\s*(?:skip|todo|only)\s*:/g;
// A check: expect(…), assert(…), assert.equal(…).
const CHECKS = /\bexpect\(|\bassert(?:\.\w+)?\s*\(/g;
const said = new RegExp(String.raw`^${TEST_CHANGE}:\s*(\S+?):\s+(.+)$`, "gm");

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
const matches = (patterns: readonly string[], file: string) => patterns.some((pattern) => new Bun.Glob(pattern).match(file));

// The reasons the commits give, by file; the last said wins.
const reasons = (log: string): Map<string, string> => new Map([...log.matchAll(said)].toReversed().map((found) => [found[1] ?? "", (found[2] ?? "").trim()]));

// What one changed file does to the tests; `read` gives a file as it was at a commit.
async function changesOf(row: string, patterns: GuardPatterns, read: (commit: string, file: string) => Promise<string>, from: string, to: string) {
	const [status = "", before = "", after = before] = row.split("\t");
	if (matches(patterns.guarded, before) || matches(patterns.guarded, after)) return [{ file: after, kind: "guarded" as const, before: 0, after: 0 }];
	if (!matches(patterns.tests, before) || status === "A") return [];
	if (status === "D") return [{ file: before, kind: "removed" as const, before: count(await read(from, before), CHECKS), after: 0 }];
	const [old, now] = await Promise.all([read(from, before), read(to, after)]);
	const skips = [count(old, SKIPS), count(now, SKIPS)] as const;
	const checks = [count(old, CHECKS), count(now, CHECKS)] as const;
	return [
		...(skips[1] > skips[0] ? [{ file: after, kind: "skipped" as const, before: skips[0], after: skips[1] }] : []),
		...(checks[1] < checks[0] ? [{ file: after, kind: "fewer" as const, before: checks[0], after: checks[1] }] : []),
	];
}

// The changes to the tests from `from` to `to` in the repository of `cwd`, each with its reason or null. git runs
// without holding the thread: the server reads them at an announce.
export async function testChanges(cwd: string, from: string, to: string, patterns: GuardPatterns): Promise<TestChange[]> {
	const out = async (args: readonly string[]) => (await gitAsync(cwd, args)).out;
	const [rows, log] = await Promise.all([out(["diff", "-M", "--name-status", from, to]), out(["log", "--format=%B", `${from}..${to}`])]);
	const read = (commit: string, file: string) => out(["show", `${commit}:${file}`]);
	const changes = await Promise.all(
		rows
			.split("\n")
			.filter(Boolean)
			.map((row) => changesOf(row, patterns, read, from, to)),
	);
	const given = reasons(log);
	return changes.flat().map((change): TestChange => Object.assign(change, { reason: given.get(change.file) ?? null }));
}
