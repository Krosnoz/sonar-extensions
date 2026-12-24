// The agents' tool: the queue's own command (./command.ts), run from the calling session's folder, with its
// conversation's id. It answers what the command says, a refusal too.

import type { AgentTool, ServerApi } from "@sonar/extension";
import { queueCommand } from "./command";
import { savedSettings } from "./settings";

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
			const cwd = session?.folder || (await savedSettings(api.dataDir)).repo || api.dataDir;
			return (await queueCommand(script, api.dataDir, { cwd, sessionId: caller.sessionId, branch })).said;
		},
	};
}
