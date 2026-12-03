// The cases of Sonar's own tests that prove a function copied in src/lib and run alone, copied with it: from
// tools/tests/tools-lib.test.ts (a file written aside, a lock, the base branch), packages/git/src/worktrees.test.ts
// (folders compared, the worktrees git lists), tests/language.test.ts (the system's language) and
// tests/bash-binary.test.ts (Git's bash on Windows).

import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { systemLanguage } from "../src/lib/config/language";
import { listedWorktrees } from "../src/lib/git/worktrees";
import { bashBinary } from "../src/lib/processes/bash";
import { folderKey, sameFolder, slashed } from "../src/lib/processes/paths";
import { readOrEmpty, writeAside } from "../src/lib/tools/fs-atomic";
import { baseBranch } from "../src/lib/tools/git";
import { linkLock } from "../src/lib/tools/lock";

const folder = () => mkdtempSync(join(tmpdir(), "sonar-tools-lib-"));
const windows = process.platform === "win32";
const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-C", cwd, ...args], { stderr: "ignore" });
const GIT_BASH = "C:/Program Files/Git/bin/bash.exe";

test("a file is written whole under its name, nothing left aside; a missing one reads empty", () => {
	const dir = folder();
	const file = join(dir, "state.json");
	expect(readOrEmpty(file)).toBe("");
	writeAside(file, "first");
	writeAside(file, "second");
	expect(readOrEmpty(file)).toBe("second");
	expect(readdirSync(dir)).toEqual(["state.json"]);
});

test("a lock is linked once: the second link fails and leaves the first holder's content", () => {
	const dir = folder();
	const file = join(dir, "runner.lock");
	expect(linkLock(file, "first")).toBe(true);
	expect(linkLock(file, "second")).toBe(false);
	expect(readFileSync(file, "utf8")).toBe("first");
	expect(readdirSync(dir)).toEqual(["runner.lock"]);
});

test("the base branch is read from the repository given, at each call: its remote's default, else main", () => {
	const repo = folder();
	const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: repo });
	git("init", "-q", "-b", "trunk");
	git("-c", "user.email=lib@test", "-c", "user.name=Lib", "commit", "-q", "--allow-empty", "-m", "start");
	expect(baseBranch(repo)).toBe("main");
	git("update-ref", "refs/remotes/origin/trunk", "HEAD");
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
	expect(baseBranch(repo)).toBe("trunk");
	expect(baseBranch(join(import.meta.dir, "..", ".."))).not.toBe("trunk");
});

test("one folder, whichever slashes; whichever case on Windows and macOS only", () => {
	const caseless = windows || process.platform === "darwin";
	expect(slashed("C:\\dev\\sonar\\")).toBe("C:/dev/sonar");
	expect(sameFolder("C:\\dev\\sonar", "C:/dev/sonar/")).toBe(true);
	expect(sameFolder("C:/Dev/Sonar", "c:/dev/sonar")).toBe(caseless);
	expect(folderKey("/Home/Me/")).toBe(caseless ? "/home/me" : "/Home/Me");
});

test("the worktrees git lists, the main folder first", () => {
	const root = mkdtempSync(join(tmpdir(), "sonar-worktrees-")).replaceAll("\\", "/");
	const repo = `${root}/repo`;
	git(root, "init", "-q", "-b", "main", repo);
	git(repo, "commit", "-q", "--allow-empty", "-m", "first");
	git(repo, "worktree", "add", "-q", "-b", "feat/one", `${root}/one`);
	git(repo, "worktree", "add", "-q", "--detach", `${root}/detached`);
	git(repo, "worktree", "add", "-q", "-b", "feat/gone", `${root}/gone`);
	rmSync(`${root}/gone`, { recursive: true, force: true });
	const listed = listedWorktrees(repo);
	expect(listed.ok).toBe(true);
	const [main, ...linked] = listed.worktrees.map(({ path, branch, prunable }) => [path.split("/").at(-1) ?? "", branch, prunable] as const);
	expect(main).toEqual(["repo", "main", false]);
	expect(linked.toSorted((a, b) => a[0].localeCompare(b[0]))).toEqual([
		["detached", null, false],
		["gone", "feat/gone", true],
		["one", "feat/one", false],
	]);
	expect(sameFolder(listed.worktrees[0]?.path ?? "", repo)).toBe(true);
	rmSync(root, { recursive: true, force: true });
});

test("outside a repository: git's failure, and no worktree", () => {
	const plain = mkdtempSync(join(tmpdir(), "sonar-plain-"));
	const listed = listedWorktrees(plain);
	expect(listed.ok).toBe(false);
	expect(listed.err).not.toBe("");
	expect(listed.worktrees).toEqual([]);
	rmSync(plain, { recursive: true, force: true });
});

test("the system's language: French when it starts with fr, English otherwise; the variables before the locale", () => {
	expect(systemLanguage({ LANG: "fr_FR.UTF-8" }, "en-US")).toBe("fr");
	expect(systemLanguage({ LANG: "en_US.UTF-8" }, "fr-FR")).toBe("en");
	expect(systemLanguage({ LANG: "C.UTF-8" }, "fr-FR")).toBe("en");
	expect(systemLanguage({ LC_ALL: "fr_CA.UTF-8", LANG: "en_US.UTF-8" }, "en-US")).toBe("fr");
	expect(systemLanguage({ LC_MESSAGES: "fr_BE", LANG: "de_DE" }, "en-US")).toBe("fr");
	expect(systemLanguage({}, "fr-CH")).toBe("fr");
	expect(systemLanguage({}, "de-DE")).toBe("en");
	// Set by the tests, before the machine's.
	expect(systemLanguage({ SONAR_LANGUAGE: "fr", LANG: "en_US.UTF-8" }, "en-US")).toBe("fr");
	expect(systemLanguage({ SONAR_LANGUAGE: "en", LANG: "fr_FR.UTF-8" }, "fr-FR")).toBe("en");
});

test("on Windows, Git's bash, never the PATH's (WSL's launcher); elsewhere the bash of the PATH", () => {
	if (process.platform !== "win32") expect(bashBinary()).toBe("bash");
	else {
		expect(bashBinary()).toEndWith("/bin/bash.exe");
		if (existsSync(GIT_BASH)) expect(bashBinary()).toBe(GIT_BASH);
	}
});
