// Copied from Sonar's packages/git/src/run.ts.
import { noted } from "../processes/sync-runs";

type Run = { readonly ok: boolean; readonly out: string; readonly err: string };

// SONAR_TEST_GIT: git's command line, as a JSON array (a test's slow git); none: `git` on the PATH.
function givenCommand(): string[] {
	const given: unknown = JSON.parse(process.env["SONAR_TEST_GIT"] ?? "null");
	return Array.isArray(given) && given.length && given.every((part): part is string => typeof part === "string") ? given : ["git"];
}

// The command with its program's full path, looked for once in the PATH: a start by the bare name looks for it in each
// folder of the PATH (about 54 openings per start on Windows). A program not found is looked for again at the next start.
const found = new Map<string, string[]>();
function gitCommand(): string[] {
	const key = process.env["SONAR_TEST_GIT"] ?? "";
	const known = found.get(key);
	if (known) return known;
	const [program = "git", ...rest] = givenCommand();
	const path = Bun.which(program);
	if (!path) return [program, ...rest];
	const command = [path, ...rest];
	found.set(key, command);
	return command;
}

// git run in a folder to its end (`git -C`): what it wrote, and whether it succeeded. A folder that does not exist is a
// failure, as git answers it, not an exception. `input`: what git reads (`--stdin`). `ms`: git stopped past it, a
// failure; only for a caller that reads a failure as "nothing known", never one that writes (a stopped write leaves a
// lock or half a worktree). The run is noted (@sonar/processes' sync-runs.ts): the server's journal names it when it held a stall.
export function git(cwd: string, args: readonly string[], input?: string, ms?: number): Run {
	const run = noted(["git", ...args], cwd, () =>
		Bun.spawnSync([...gitCommand(), "-C", cwd, ...args], {
			stdout: "pipe",
			stderr: "pipe",
			...(input === undefined ? {} : { stdin: Buffer.from(input) }),
			...(ms ? { timeout: ms } : {}),
		}),
	);
	return { ok: run.exitCode === 0, out: run.stdout.toString(), err: run.stderr.toString() };
}

// A synchronous read of git holds the whole server while it runs: past this, its caller is told it failed.
export const GIT_READ_MS = 15_000;

// Bun.spawn holds the loop while the system makes the process: 3 to 13 ms on Windows. Calls made together started in
// the same turn: the levels of trust of every project started 8 or more at once, which held the server 100 to 150 ms
// (08/11/2026). Each start waits for a turn of its own, after the one before.
let lastStart: Promise<void> = Promise.resolve();
function ownTurn(): Promise<void> {
	const turn = lastStart.then(() => new Promise<void>((resolve) => setImmediate(resolve)));
	lastStart = turn;
	return turn;
}

// The same, awaited: a request or a round of the server must not hold the server while git works. `env`: added to the
// server's environment (an index of its own, `GIT_INDEX_FILE`). `ms`: git stopped past it, a remote that does not answer.
export async function gitAsync(cwd: string, args: readonly string[], input?: string, env?: Record<string, string>, ms?: number): Promise<Run> {
	await ownTurn();
	const run = Bun.spawn([...gitCommand(), "-C", cwd, ...args], {
		stdout: "pipe",
		stderr: "pipe",
		...(input === undefined ? {} : { stdin: Buffer.from(input) }),
		...(env ? { env: { ...process.env, ...env } } : {}),
		...(ms ? { timeout: ms } : {}),
	});
	const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
	return { ok: code === 0, out, err };
}
