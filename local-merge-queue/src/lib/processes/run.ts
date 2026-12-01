// Copied from Sonar's packages/processes/src/run.ts.
// A command run to its end, and stopped if it lasts more than `timeoutMs` (none: it may run on): what it wrote, its
// exit code, and whether it was stopped (what it wrote is then only a part). Only the command stops, not what it
// started (stopTree does that).

type Options = {
	readonly cwd?: string | undefined;
	readonly env?: { readonly [key: string]: string | undefined };
	readonly stdin?: Blob;
	// The name the program sees itself called by (Claude Code runs its own ripgrep when called "rg").
	readonly argv0?: string;
	readonly timeoutMs?: number | undefined;
};

export async function runCommand(
	args: readonly string[],
	{ timeoutMs, stdin, env, cwd, argv0 }: Options,
): Promise<{ readonly stdout: string; readonly stderr: string; readonly code: number; readonly timedOut: boolean }> {
	const child = Bun.spawn([...args], {
		...(cwd ? { cwd } : {}),
		...(argv0 ? { argv0 } : {}),
		...(env ? { env: { ...env } } : {}),
		...(stdin ? { stdin } : {}),
		stdout: "pipe",
		stderr: "pipe",
	});
	let timedOut = false;
	const timer = timeoutMs
		? setTimeout(() => {
				timedOut = true;
				child.kill();
			}, timeoutMs)
		: undefined;
	try {
		const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		return { stdout, stderr, code, timedOut };
	} finally {
		clearTimeout(timer);
	}
}
