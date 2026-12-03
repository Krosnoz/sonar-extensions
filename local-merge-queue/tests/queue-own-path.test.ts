// The runner puts Git's bash and its programs first on its PATH on Windows, whatever PATH started it.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { takeGitBash } from "../src/engine/own-path";

// A Git folder of the test's own: the machine's Git plays no part.
const git = mkdtempSync(join(tmpdir(), "git-"));
mkdirSync(join(git, "bin"));
mkdirSync(join(git, "usr", "bin"), { recursive: true });
const bash = join(git, "bin", "bash.exe");
writeFileSync(bash, "");
const bin = win32.join(win32.normalize(git), "bin");
const usrBin = win32.join(win32.normalize(git), "usr", "bin");

afterAll(() => rmSync(git, { recursive: true, force: true }));

test("started with Windows' PATH, the runner finds Git's bash and its programs first", () => {
	const env: Record<string, string | undefined> = { PATH: "C:\\Windows\\System32" };
	takeGitBash(env, "win32", bash);
	expect(env["PATH"]?.split(";")).toEqual([bin, usrBin, "C:\\Windows\\System32"]);
});

test("Git's folders already on the PATH are not added again", () => {
	const env: Record<string, string | undefined> = { PATH: `C:\\Windows\\System32;${usrBin};${bin}` };
	takeGitBash(env, "win32", bash);
	expect(env).toEqual({ PATH: `C:\\Windows\\System32;${usrBin};${bin}` });
});

test("the PATH's key as Windows writes it, Path, is the one changed", () => {
	const env: Record<string, string | undefined> = { Path: "C:\\Windows\\System32" };
	takeGitBash(env, "win32", bash);
	expect(env).toEqual({ Path: `${bin};${usrBin};C:\\Windows\\System32` });
});

test("a bash that does not exist adds nothing", () => {
	const env: Record<string, string | undefined> = { PATH: "C:\\Windows\\System32" };
	takeGitBash(env, "win32", join(git, "none", "bin", "bash.exe"));
	expect(env).toEqual({ PATH: "C:\\Windows\\System32" });
});

test("on Linux and macOS, the PATH stays as it is", () => {
	const env: Record<string, string | undefined> = { PATH: "/usr/bin" };
	takeGitBash(env, "linux", bash);
	expect(env).toEqual({ PATH: "/usr/bin" });
});
