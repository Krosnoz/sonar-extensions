// The queue's own command (`script`, queue.js built beside server.js), run as an agent would run it in its shell: from
// a folder, with the conversation's id of the session the queue tells what becomes of the branch (../engine/notify.ts).
// It answers at once: the round runs in the runner it starts apart.

// Sonar stops hearing a tool after 60 s.
const STOP_AFTER_MS = 50_000;

// `head`: the commit Sonar announced for the branch, the one the queue lands (../engine/entries.ts#enqueue); without it
// (an agent's own call, a Sonar that gives none), the branch's commit as the command reads it.
type Asked = { readonly cwd: string; readonly sessionId: string | null; readonly branch: string; readonly head?: string };

// `ok`: the command took the branch (or listed the queue); `said`: what it wrote, a refusal too.
export async function queueCommand(script: string, dataDir: string, { cwd, sessionId, branch, head }: Asked): Promise<{ ok: boolean; said: string }> {
	const { CLAUDE_CODE_SESSION_ID: _, SONAR_MERGE_BRANCH: __, SONAR_MERGE_HEAD: ___, ...env } = process.env;
	const child = Bun.spawn([process.execPath, script, "--data", dataDir, ...(branch ? [branch] : [])], {
		cwd,
		env: { ...env, ...(sessionId ? { CLAUDE_CODE_SESSION_ID: sessionId } : {}), ...(head ? { SONAR_MERGE_BRANCH: branch, SONAR_MERGE_HEAD: head } : {}) },
		stdout: "pipe",
		stderr: "pipe",
	});
	let late = false;
	const timer = setTimeout(() => {
		late = true;
		child.kill();
	}, STOP_AFTER_MS);
	const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	clearTimeout(timer);
	const said = `${out}${err}`.trim();
	if (late) return { ok: false, said: `${said}\nThe queue's command did not end within ${STOP_AFTER_MS / 1000} s: it was stopped.`.trim() };
	return { ok: code === 0, said };
}
