// main moves forward to a commit of the queue's worktree, a fast-forward in the main folder, where the main session
// works: a landing (./round.ts) or a withdrawal (./withdraw.ts). Only when the main folder is on main and main follows its
// remote branch; then main goes to its remote branch (./upstream.ts).

import { baseBranch } from "../lib/tools/git";
import { git, mainFolder } from "./git";
import { followRemote } from "./upstream";

// `stop`: why main did not move. `notSent`: main moved, but did not reach its remote branch.
export function forward(repo: string, head: string): { stop: string; notSent: string } {
	const folder = mainFolder(repo);
	const main = baseBranch(folder);
	if (git(folder, ["branch", "--show-current"]).out !== main) return { stop: `The main folder ${folder} is not on ${main}.`, notSent: "" };
	// A pull request merged on GitHub meanwhile moves main, which the commit then no longer follows.
	const remote = followRemote(folder).stop;
	if (remote) return { stop: remote, notSent: "" };
	// main moved meanwhile, or the main folder's own changes stand in the way.
	const moved = git(folder, ["merge", "--ff-only", head]);
	if (!moved.ok) return { stop: `main did not move forward: ${moved.out}`, notSent: "" };
	const sent = followRemote(folder);
	return { stop: "", notSent: sent.stop || sent.warning };
}
