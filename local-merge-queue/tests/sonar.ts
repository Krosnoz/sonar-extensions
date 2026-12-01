// What Sonar's core does with the queue's messages, for the tests alone: how its end-of-turn check knows the waiting line
// (copied from Sonar's packages/domain/src/queue-message.ts and i18n-queue-message.ts), and whom its route
// POST /api/branch-news tells (copied from Sonar's packages/git/src/branch-hearers.ts), which the fake server of
// ./queue-notify.test.ts answers with.

import { sameFolder } from "../src/lib/processes/paths";
import { queueMark } from "../src/lib/queue-message";

// The waiting line also reads without its marker: an agent that says it to its user often leaves the marker out (seen on
// 17/11/2026). The full pass on main may go first; the English line came with the marker, and loses it the same way.
const oldQueueWaitingLine =
	/^(En file de fusion : \S+, place \d+ sur \d+(, la passe complète de main \(tous les tests\) passe d'abord)?, fin prévue (vers \d{2}:\d{2}|inconnue)|In the merge queue: \S+, place \d+ of \d+(, the full pass on main \(every test\) goes first)?, expected end (around \d{2}:\d{2}|unknown))\.$/m;

// The waiting line, at the start of any line of the agent's message.
export const saysQueueWaiting = (text: string): boolean =>
	text.split("\n").some((line) => line.trimStart().startsWith(queueMark("waiting"))) || oldQueueWaitingLine.test(text);

type Listener = { readonly handle: string; readonly worktree: string; readonly branch: string; readonly cloud: boolean };
type Worktree = { readonly path: string; readonly branch: string | null };

// `worktrees`: the repository's, its main folder first. `orphan`: the main folder's session, told in place of nobody.
export function branchHearers(
	sessions: readonly Listener[],
	worktrees: readonly Worktree[],
	branch: string,
	by?: string,
): { handles: string[]; orphan: string | null } {
	const main = worktrees[0];
	const toMain = main?.branch === branch;
	const folder = toMain ? main?.path : worktrees.find((tree) => tree.branch === branch)?.path;
	const inFolder = (where: string | undefined) => (where === undefined ? undefined : sessions.find((each) => !each.cloud && sameFolder(each.worktree, where)));
	const session = inFolder(folder) ?? (toMain ? undefined : sessions.find((each) => each.cloud && each.branch === branch));
	const handles = [...new Set([sessions.find((each) => each.handle === by)?.handle, session?.handle].filter((each) => each !== undefined))];
	if (handles.length || toMain) return { handles, orphan: null };
	return { handles, orphan: inFolder(main?.path)?.handle ?? null };
}
