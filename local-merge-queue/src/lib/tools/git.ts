// Copied from Sonar's tools/lib/git.ts.
// Git for the tools: what the merge queue and `verify --changed` share.

import { git } from "../git/run";

// The branch the queue lands on and `verify --changed` compares with, in the repository of `folder`: the one the
// repository's main folder stays on, the remote's default (origin/HEAD), else "main" for a repository without one. Read
// at each call, from the repository given, not from the folder the tool started in. The queue also names the main
// folder's session by it (see ../queue/notify.ts).
export const baseBranch = (folder: string): string =>
	git(folder, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
		.out.trim()
		.replace(/^origin\//, "") || "main";
