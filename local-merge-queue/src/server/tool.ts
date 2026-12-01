// The agents' tool: the queue's own command (`script`, queue.js built beside server.js), run as an agent would run it
// in its shell: from the calling session's folder, with its conversation's id, by which the queue knows the session to
// tell what becomes of the branch (../engine/notify.ts). It answers what the command says, a refusal too.

import type { AgentTool, ServerApi } from "@sonar/extension";
import { savedSettings } from "./settings";

// The command answers at once: the round runs in the runner it starts apart. Sonar stops hearing a tool after 60 s.
const STOP_AFTER_MS = 50_000;

const branchOf = (input: unknown): string =>
	typeof input === "object" && input !== null && "branch" in input && typeof input.branch === "string" ? input.branch : "";

export function queueTool(api: ServerApi, script: string): AgentTool {
	return {
		name: "queue",
		description:
			"Puts a branch in the merge queue, which checks it with the other waiting branches on top of the base branch, lands it and tells this session what became of it; without a branch, it lists the branches waiting.",
		// A branch never starts with "-": the command would read it as one of its options.
		input: { type: "object", properties: { branch: { type: "string", minLength: 1, pattern: "^[^-]" } }, additionalProperties: false },
		run: async (input, caller) => {
			const branch = branchOf(input);
			const session = (await api.sessions.list()).find((each) => each.handle === caller.handle);
			const cwd = session?.folder || savedSettings(api.dataDir).repo || api.dataDir;
			const { CLAUDE_CODE_SESSION_ID: _, ...env } = process.env;
			const child = Bun.spawn([process.execPath, script, "--data", api.dataDir, ...(branch ? [branch] : [])], {
				cwd,
				env: caller.sessionId ? { ...env, CLAUDE_CODE_SESSION_ID: caller.sessionId } : env,
				stdout: "pipe",
				stderr: "pipe",
			});
			let late = false;
			const timer = setTimeout(() => {
				late = true;
				child.kill();
			}, STOP_AFTER_MS);
			const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
			clearTimeout(timer);
			const said = `${out}${err}`.trim();
			return late ? `${said}\nThe queue's command did not end within ${STOP_AFTER_MS / 1000} s: it was stopped.`.trim() : said;
		},
	};
}
