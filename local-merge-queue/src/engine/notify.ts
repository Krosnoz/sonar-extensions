// Tells a session what the merge queue did, through Sonar's server, which tells the sessions of a branch for any merge
// command (/api/branch-news, branchHearers of @sonar/git): the session that put the branch in the queue,
// and the one working on the branch; when none waits for it any more, the main folder's session, with the queue's
// wording. Its turn starts, or the message waits for the end of the one in progress. Without a server or any such
// session, only the queue's log says it. The queue depends on these public routes of Sonar's server: /api/sessions,
// /api/session-info and /api/branch-news (@sonar/api).

import { readFileSync } from "node:fs";
import { sameFolder } from "../lib/processes/paths";
import { sonarPaths, sonarRoutes } from "../lib/sonar-home";
import { Option, Schema } from "effect";
import { messages } from "./i18n-messages";
import { queueSettings } from "./settings";

const decodeSessions = Schema.decodeUnknownOption(
	Schema.fromJsonString(
		Schema.Array(
			Schema.Struct({ handle: Schema.String, worktree: Schema.String, branch: Schema.String, cloud: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
		),
	),
);
const decodeTold = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ told: Schema.Array(Schema.String) })));
const decodeSheet = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ sessionId: Schema.NullOr(Schema.String) })));

const routes = () => sonarRoutes(queueSettings().port);
// Sonar's server answers a program of this PC that carries its local token, which Sonar writes in its home. Read at
// each call: a Sonar started since may have written another. A Sonar of before writes none: the call carries nothing.
function carried(): Record<string, string> {
	try {
		const token = readFileSync(sonarPaths(queueSettings().home).localToken, "utf8").trim();
		return token ? { authorization: `Bearer ${token}` } : {};
	} catch {
		return {};
	}
}
const open = async () => Option.getOrElse(decodeSessions(await (await fetch(routes().sessions, { headers: carried() })).text()), () => []);
const inCloud = (each: { cloud?: string | null }) => typeof each.cloud === "string";

// The handle of the session of this PC whose Claude Code conversation is `sessionId` (an agent's own, in its
// CLAUDE_CODE_SESSION_ID): the one that runs `bun queue.js`. The sessions of `folder` are asked first.
export async function caller(folder: string, sessionId: string | undefined): Promise<string | undefined> {
	if (!sessionId) return undefined;
	try {
		const local = (await open()).filter((each) => !inCloud(each));
		const among = async (near: boolean) => {
			const asked = local.filter((each) => sameFolder(each.worktree, folder) === near);
			const sheets = await Promise.all(
				asked.map(async ({ handle }) => decodeSheet(await (await fetch(`${routes().sessionInfo}?handle=${encodeURIComponent(handle)}`, { headers: carried() })).text()),
				),
			);
			return asked.find((_, index) => Option.getOrUndefined(sheets[index] ?? Option.none())?.sessionId === sessionId)?.handle;
		};
		return (await among(true)) ?? (await among(false));
	} catch {
		// No server: the branch's folder names its session, as before.
	}
	return undefined;
}

// `by`: the handle of the session that put the branch in the queue.
export function teller(repo: string, log: (line: string) => void): (branch: string, text: string, by?: string) => Promise<void> {
	return async (branch, text, by) => {
		try {
			const sent = await fetch(routes().branchNews, {
				method: "POST",
				headers: { ...carried(), "content-type": "application/json" },
				body: JSON.stringify({ repo, branch, text, ...(by ? { by } : {}), orphan: messages.orphan(branch, text) }),
			});
			const told = Option.getOrUndefined(decodeTold(await sent.text()))?.told;
			if (!told) return log(`Could not tell ${branch}: ${sent.status}\n${text}`);
			log(told.length ? `Told ${branch} (${told.join(", ")}): ${sent.status}` : `No session to tell for ${branch}: ${text}`);
		} catch (error) {
			log(`Could not tell ${branch}: ${String(error)}\n${text}`);
		}
	};
}
