// Copied from Sonar's packages/processes/src/detach.ts.
// Starts a bun process that outlives its caller, its output in log files. On Linux and macOS, a new session is enough.
// On Windows the system starts it apart (see apart-windows.ts): a console of its own, hidden, that its children share;
// none of the caller's handles; and out of an agent's job. cmd writes the logs.

import { spawn } from "node:child_process";
import { openSync } from "node:fs";
import { noted } from "./sync-runs";
import { startApart } from "./apart-windows";

// Asked of cmd itself: it wants to be a log's only writer, so it refuses a log another process writes even when Bun
// would open it (a host started by PowerShell's redirection lets others write, measured). A few tens of milliseconds.
const cmdOpens = (path: string) => {
	const command = ["cmd", "/d", "/s", "/c", `"type nul >> "${path}""`];
	return noted(command, process.cwd(), () => Bun.spawnSync(command, { windowsVerbatimArguments: true })).exitCode === 0;
};

// On Windows, a log another process writes (the running host's, measured) does not open for cmd: cmd would then stop
// without starting anything, and without a trace, its log being the file refused. So the first pair cmd opens:
// <log>.log and .err, else <log>-2, <log>-3…
function freeLogs(log: string): { out: string; err: string } {
	if (process.platform !== "win32") return { out: `${log}.log`, err: `${log}.err` };
	for (let n = 1; ; n++) {
		const base = n === 1 ? log : `${log}-${n}`;
		const output = { out: `${base}.log`, err: `${base}.err` };
		if (cmdOpens(output.out) && cmdOpens(output.err)) return output;
	}
}

type Logs = { readonly out: string; readonly err: string };

// A command line run apart from its caller, in the system's shell, its output in `logs`: cmd on Windows, which writes
// the logs; sh in a new session elsewhere. `env`: the whole environment.
export function detachShell(command: string, cwd: string, logs: Logs, env: Record<string, string | undefined>): void {
	if (process.platform === "win32") {
		// cmd /s runs what its outer quotes hold as it is.
		startApart(`cmd.exe /d /s /c "${command} > "${logs.out}" 2> "${logs.err}""`, cwd, env);
		return;
	}
	spawn("sh", ["-c", command], { cwd, detached: true, stdio: ["ignore", openSync(logs.out, "w"), openSync(logs.err, "w")], env }).unref();
}

// `log`: the logs' path without extension. Answers the logs written. `cwd`: on Windows a process's folder cannot be
// deleted while it runs.
export function detach(args: readonly string[], log: string, cwd: string, env: Record<string, string> = {}): { out: string; err: string } {
	const output = freeLogs(log);
	const environment = { ...process.env, ...env };
	if (process.platform === "win32") {
		detachShell([process.execPath, ...args].map((arg) => `"${arg}"`).join(" "), cwd, output, environment);
		return output;
	}
	spawn(process.execPath, args, { cwd, detached: true, stdio: ["ignore", openSync(output.out, "w"), openSync(output.err, "w")], env: environment }).unref();
	return output;
}
