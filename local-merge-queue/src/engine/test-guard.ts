// The guard of the tests in the merge queue: what a branch does to the tests since it left main (@sonar/git's
// test-guard.ts), with the patterns of the settings (./settings.ts). The queue's door refuses a branch that weakens a test
// without saying it (./refusal.ts); a round sets it aside before its candidate is built, the branch having moved since
// (./round.ts). This code is the main folder's, as the runner's: a branch cannot change what judges it.

import { type TestChange, testChanges } from "../lib/git/test-guard";
import { baseBranch } from "../lib/tools/git";
import { git } from "./git";
import { queueSettings } from "./settings";

export function branchTestChanges(repo: string, branch: string): Promise<TestChange[]> {
	const base = git(repo, ["merge-base", baseBranch(repo), branch]).out;
	return testChanges(repo, base, branch, queueSettings().guard);
}

export const unsaid = (changes: readonly TestChange[]): TestChange[] => changes.filter((change) => change.reason === null);
