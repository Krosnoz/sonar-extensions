// Copied from Sonar's packages/processes/src/bash.ts: bashBinary and what it needs.
import { existsSync } from "node:fs";
import { win32 } from "node:path";
import { noted } from "./sync-runs";

// Windows' paths, whatever system reads them (the tests).
const { dirname, join } = win32;

// Windows has another `bash` on its PATH (WSL's launcher, in System32 or WindowsApps), which does not run commands in
// the folders of the PC: Git for Windows' bash is looked for instead, never the PATH's.
const GIT_BASH = "C:/Program Files/Git/bin/bash.exe";

// Where Git for Windows' bash may be: the installer's folders (for every user, or the user's own: winget, Scoop), then
// next to the `git` of the PATH (<Git>/cmd/git.exe, <Git>/bin/git.exe or <Git>/mingw64/bin/git.exe), then next to
// git's own programs (`git --exec-path`: <Git>/mingw64/libexec/git-core). Pure: the variables and git's paths come in.
export function gitBashCandidates(env: Record<string, string | undefined>, git: string | null, execPath: string | null): string[] {
	const home = env["USERPROFILE"];
	const roots = [
		env["ProgramFiles"] && join(env["ProgramFiles"], "Git"),
		env["ProgramW6432"] && join(env["ProgramW6432"], "Git"),
		env["ProgramFiles(x86)"] && join(env["ProgramFiles(x86)"], "Git"),
		env["LOCALAPPDATA"] && join(env["LOCALAPPDATA"], "Programs", "Git"),
		home && join(home, "scoop", "apps", "git", "current"),
		git && dirname(dirname(git)),
		git && dirname(dirname(dirname(git))),
		execPath && dirname(dirname(dirname(execPath))),
	];
	const found = [GIT_BASH, ...roots.filter((root): root is string => Boolean(root)).map((root) => join(root, "bin", "bash.exe").replaceAll("\\", "/"))];
	return [...new Set(found)];
}

const execPathOfGit = (): string | null => {
	try {
		const command = ["git", "--exec-path"];
		const run = noted(command, process.cwd(), () => Bun.spawnSync(command, { stdout: "pipe", stderr: "ignore" }));
		return run.success ? run.stdout.toString().trim() || null : null;
	} catch {
		return null;
	}
};

let found: string | null = null;
const at = (paths: string[]) => paths.find((path) => existsSync(path));

function gitBash(): string {
	if (found && existsSync(found)) return found;
	// git is only run when no folder holds it: a spawn costs more than a few file checks.
	found = at(gitBashCandidates(process.env, Bun.which("git"), null)) ?? at(gitBashCandidates({}, null, execPathOfGit())) ?? null;
	// None: the usual path, so that the error names the bash it looked for (set `bashBinary` for another).
	return found ?? GIT_BASH;
}

// The bash that runs a command line. `configured`: the user's own (`bashBinary` of their settings), for a Git installed
// elsewhere or another shell. Without it: Git's on Windows, like Claude Code's own Bash tool; the PATH's anywhere else.
export const bashBinary = (configured?: string): string => configured || (process.platform === "win32" ? gitBash() : "bash");
