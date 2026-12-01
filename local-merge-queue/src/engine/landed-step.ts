// The step after a landing: once main moved, a command of the repository hears what landed (SONAR_QUEUE_LANDED, a JSON
// Landing) and does what it wants with it; the runner's log keeps the last line it printed, or why it failed, and nothing
// else follows. It runs once main moved, so it can neither keep a branch out nor make a round red; it runs in the queue's
// worktree, whose packages the round installed, apart in a process of its own, stopped past its time; a repository
// without the command's file skips it. The command is the setting `landed` (./settings.ts); without it, nothing runs.

import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { stopTree } from "../lib/processes/tree";
import { queueDir } from "./entries";

// repo: the repository's main folder; base and head: main before and after; landed: each branch, in order, with the
// candidate's commit after it (./candidate.ts) and the session that put it in the queue.
type Landing = { repo: string; base: string; head: string; landed: readonly { branch: string; head: string; by?: string }[] };
// run: the command, in the worktree; needs: the worktree's file without which it is skipped (none: it always runs);
// stopAfterMs: its time.
export type AfterLanding = { run: readonly string[]; needs?: string | undefined; stopAfterMs: number };

const log = (line: string) => appendFileSync(join(queueDir(), "runner.log"), `${new Date().toLocaleString()} ${line}\n`);

// The command's last line, or why it failed.
async function ran(path: string, command: AfterLanding, landing: Landing): Promise<{ last: string } | string> {
	const child = Bun.spawn([...command.run], {
		cwd: path,
		env: { ...process.env, SONAR_QUEUE_LANDED: JSON.stringify(landing) },
		stdout: "pipe",
		stderr: "pipe",
	});
	let late = false;
	const timer = setTimeout(() => {
		late = true;
		void stopTree(child.pid);
	}, command.stopAfterMs);
	const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	clearTimeout(timer);
	if (late) return `stopped after ${command.stopAfterMs / 1000} s`;
	if (code !== 0) return `exit ${code}: ${(err || out).trim().slice(-400)}`;
	return { last: out.trim().split("\n").at(-1) ?? "" };
}

export async function afterLanding(path: string, command: AfterLanding, landing: Landing): Promise<void> {
	if (command.needs && !existsSync(join(path, command.needs))) return;
	const started = performance.now();
	const done = await ran(path, command, landing).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
	const seconds = Math.round((performance.now() - started) / 100) / 10;
	const name = command.run.join(" ");
	log(
		typeof done === "string"
			? `After the landing, ${name} failed (${done}), ${seconds} s. Nothing else follows.`
			: `After the landing, ${name}: ${done.last}, ${seconds} s.`,
	);
}
