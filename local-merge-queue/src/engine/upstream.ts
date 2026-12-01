// main's remote branch (GitHub's main, as git knows it for main), kept equal to main: main moves forward to it when a
// pull request was merged there, and goes to it after a landing. Without a remote branch for main, nothing happens.

import { baseBranch } from "../lib/tools/git";
import { git } from "./git";

// `stop`: why main cannot land now. `warning`: the remote could not be read or written (no network, GitHub down, a key
// refused), which holds nothing back: the next round tries again. Both "" once main and its remote branch are equal, or
// without one.
export type Followed = { readonly stop: string; readonly warning: string };

const followed = (stop: string, warning = ""): Followed => ({ stop, warning });

export function followRemote(folder: string): Followed {
	const main = baseBranch(folder);
	const remote = git(folder, ["config", `branch.${main}.remote`]);
	const ref = git(folder, ["config", `branch.${main}.merge`]);
	if (!remote.ok || !ref.ok) return followed("");
	const fetched = git(folder, ["fetch", "--quiet", remote.out, ref.out]);
	if (!fetched.ok) return followed("", `Could not read main's remote branch: ${fetched.out}`);
	const theirs = git(folder, ["rev-parse", "FETCH_HEAD"]).out;
	const ours = git(folder, ["rev-parse", main]).out;
	if (theirs === ours) return followed("");
	if (git(folder, ["merge-base", "--is-ancestor", theirs, ours]).ok) {
		const pushed = git(folder, ["push", "--quiet", remote.out, `${main}:${ref.out}`]);
		return pushed.ok ? followed("") : followed("", `main could not go to its remote branch: ${pushed.out}`);
	}
	if (!git(folder, ["merge-base", "--is-ancestor", ours, theirs]).ok)
		return followed(`main and its remote branch went apart: ${ours.slice(0, 7)} here, ${theirs.slice(0, 7)} there.`);
	// The main folder, where the main session works, moves forward: only when it is on main.
	if (git(folder, ["branch", "--show-current"]).out !== main) return followed(`The main folder ${folder} is not on ${main}.`);
	const forward = git(folder, ["merge", "--ff-only", theirs]);
	return followed(forward.ok ? "" : `main did not move forward to its remote branch: ${forward.out}`);
}
