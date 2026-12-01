// Copied from Sonar's packages/processes/src/apart-windows.ts.
// Windows: starts a command line apart from its caller, so that it outlives it. Its own console, hidden: a process
// without one makes every console program it starts (claude, gh, git) open a visible window, again and again. No handle
// of the caller: inherited, the pipe `bun run restart | tail` reads would never end (measured). And out of the caller's
// job (see job-windows.ts): Sonar restarted by an agent would otherwise stay below normal priority.

import { dlopen, FFIType, ptr } from "bun:ffi";

const CREATE_NEW_CONSOLE = 0x10;
const CREATE_UNICODE_ENVIRONMENT = 0x400;
const CREATE_BREAKAWAY_FROM_JOB = 0x0100_0000;
// Without it, a caller at idle or below normal gives its own class to what it starts, even out of its job.
const NORMAL_PRIORITY_CLASS = 0x20;
// A console program started for an application (cmd's `start`) opens no window.
const CREATE_NO_WINDOW = 0x0800_0000;
const STARTF_USESHOWWINDOW = 0x1;
const SW_HIDE = 0;
// STARTUPINFOW on 64 bits: 104 bytes, its flags at 60 and the window's state at 64. PROCESS_INFORMATION: the process's
// and its thread's handles, then their ids.
const STARTUP_SIZE = 104;
const INFORMATION_SIZE = 24;

const open = () =>
	dlopen("kernel32.dll", {
		CreateProcessW: {
			args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.i32, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
			returns: FFIType.i32,
		},
		CloseHandle: { args: [FFIType.u64], returns: FFIType.i32 },
	});
let kernel32: ReturnType<typeof open> | null = null;

const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");

// NAME=value strings, sorted by name as Windows expects, ended by an empty one.
const environmentBlock = (env: Record<string, string | undefined>) =>
	wide(
		Object.entries(env)
			.filter((entry): entry is [string, string] => entry[1] !== undefined)
			.toSorted(([a], [b]) => a.toUpperCase().localeCompare(b.toUpperCase()))
			.map(([name, value]) => `${name}=${value}\0`)
			.join(""),
	);

// `application`: a desktop application started again for the user, through cmd's `start`
// (../../apps/server/src/machine/slow-restart.ts): at the normal priority whatever the caller's, its windows shown as it
// chooses, and no console window for cmd. Whether it started.
export function startApart(commandLine: string, cwd: string, env: Record<string, string | undefined>, application = false): boolean {
	kernel32 ??= open();
	const { CreateProcessW, CloseHandle } = kernel32.symbols;
	const startup = new DataView(new ArrayBuffer(STARTUP_SIZE));
	startup.setUint32(0, STARTUP_SIZE, true);
	if (!application) {
		startup.setUint32(60, STARTF_USESHOWWINDOW, true);
		startup.setUint16(64, SW_HIDE, true);
	}
	const [line, environment, folder] = [wide(commandLine), environmentBlock(env), wide(cwd.replaceAll("/", "\\"))];
	// A caller in a job that lets nothing leave it: started in that job rather than not at all.
	for (const breakaway of [CREATE_BREAKAWAY_FROM_JOB, 0]) {
		const information = new DataView(new ArrayBuffer(INFORMATION_SIZE));
		const flags = (application ? NORMAL_PRIORITY_CLASS | CREATE_NO_WINDOW : CREATE_NEW_CONSOLE) | CREATE_UNICODE_ENVIRONMENT | breakaway;
		const started = CreateProcessW(null, ptr(line), null, null, 0, flags, ptr(environment), ptr(folder), ptr(startup.buffer), ptr(information.buffer));
		if (!started) continue;
		CloseHandle(information.getBigUint64(0, true));
		CloseHandle(information.getBigUint64(8, true));
		return true;
	}
	return false;
}
