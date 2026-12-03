// Copied from Sonar's tools/tests/queue-template.ts.
// The throwaway repository of the merge queue's tests (tests/queue*.test.ts), made once per file and copied for each
// test: a copy of its folder costs no process, where `git init`, two `git config`, `git add` and `git commit` cost five.

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { queueDir, waiting } from "../src/engine/entries";
import { queueSettings } from "../src/engine/settings";

// A runner's clock (tools/queue/runner.ts) two days ahead once no branch waits: its night's pass then runs at once.
export const nightOnceIdle = (): Date => new Date(Date.now() + (waiting().length ? 0 : 2 * 86_400_000));

// What the full passes of another test left, in a repository of the same commits: its failed tests would count as passes
// before these landings, and what it taught as taught here.
export function forgetPasses(): void {
	rmSync(join(queueDir(), "passes.json"), { force: true });
	rmSync(queueSettings().missed, { force: true });
}

function git(args: string[], cwd: string): void {
	const done = Bun.spawnSync(["git", ...args], { cwd });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
}

// `files`: the first commit, "start". Returns a function that gives a new copy of the repository, on main.
export function queueTemplate(prefix: string, files: Record<string, string>): () => string {
	let template = "";
	return () => {
		if (!template) {
			template = mkdtempSync(join(tmpdir(), `${prefix}template-`));
			git(["init", "-q", "-b", "main"], template);
			git(["config", "user.email", "queue@test"], template);
			git(["config", "user.name", "Queue"], template);
			for (const [file, content] of Object.entries(files)) {
				mkdirSync(join(template, dirname(file)), { recursive: true });
				writeFileSync(join(template, file), content);
			}
			git(["add", "-A"], template);
			// Without the maintenance git starts in the background after a commit: the copy below found its lock, then lost it.
			git(["-c", "maintenance.auto=false", "commit", "-q", "-m", "start"], template);
		}
		const copy = mkdtempSync(join(tmpdir(), prefix));
		cpSync(template, copy, { recursive: true });
		return copy;
	};
}
