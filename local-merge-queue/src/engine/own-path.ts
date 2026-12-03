// From Sonar's tools/queue/own-path.ts. The runner inherits the PATH of what starts it. Sonar started by its icon has
// Windows' PATH, with Git's `cmd` folder alone: the tests that look for `bash` on the PATH find none, or WSL's
// (System32), and those that run `timeout`, `grep` or `sed` in it fail, and the queue halts on a green base branch. The
// runner puts Git's bash and its programs first, the bash that bashBinary finds (../lib/processes/bash.ts).

import { existsSync } from "node:fs";
import { win32 } from "node:path";
import { sameFolder } from "../lib/processes/paths";

export function takeGitBash(env: Record<string, string | undefined>, platform: NodeJS.Platform, bash: string): void {
	if (platform !== "win32" || !existsSync(bash)) return;
	// Windows reads the variable without case: the key already there is changed, never a second one added.
	const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "Path";
	const path = env[key] ?? "";
	const entries = path.split(";").filter(Boolean);
	// <Git>/bin/bash.exe: <Git>/bin holds bash, <Git>/usr/bin the programs its commands run.
	const git = win32.dirname(win32.dirname(win32.normalize(bash)));
	const missing = [win32.join(git, "bin"), win32.join(git, "usr", "bin")].filter((folder) => !entries.some((entry) => sameFolder(entry, folder)));
	if (missing.length) env[key] = [...missing, ...entries].join(";");
}
