// A test that failed in a past pass on main (./past-passes.ts) is known red only while it still fails alone on `base`,
// main before the landings a pass covers or before a round's branches. Green there, a branch broke it: it accuses as
// any other. On 04/11/2026, a page test red in an old pass for another reason was then broken by a branch: excused as
// known, the breakage landed with no branch accused.

import { resetTo } from "./candidate";
import type { Verdict } from "./checks";
import { git } from "./git";
import { failedBefore } from "./past-passes";

// `again`: the checks' run of what failed alone; `running`: called before it, for the machine view. The worktree goes
// back to the commit it was on.
export async function knownRed(
	repo: string,
	path: string,
	again: (path: string, failed: Verdict) => Promise<Verdict>,
	verdict: Verdict,
	base: string,
	running: () => void = () => {},
): Promise<Set<string>> {
	const before = failedBefore(repo, base);
	const known = verdict.red.filter((file) => before.has(file));
	if (!known.length) return new Set();
	const at = git(path, ["rev-parse", "HEAD"]).out;
	running();
	resetTo(path, base);
	const onBase = await again(path, { ...verdict, red: known, quick: false, debt: [] });
	resetTo(path, at);
	return new Set(onBase.green ? [] : onBase.red.filter((file) => known.includes(file)));
}
