// Copied from Sonar's packages/processes/src/windows-table.ts: lazyStarts, commandLineOf and processFactsRead left out.
// Windows' processes, read from the system itself: one reading of the system lists each one with its parent, its
// program, its start and the memory it committed, and opens none: a service of another account has its memory too.
// Then each one is opened for its current folder, and, the first time the table sees it, for its start, its program's
// path and its command line. A process's current folder is only kept in its memory (64-bit layout): its PEB, then its
// parameters, then CurrentDirectory. What cannot be read (another user's process, a protected one) stays empty. The
// same through PowerShell took 1.5 to 4 s.

import { dlopen, FFIType, ptr } from "bun:ffi";
import type { ProcessRow } from "./row";

const open = () => ({
	kernel32: dlopen("kernel32.dll", {
		CreateToolhelp32Snapshot: { args: [FFIType.u32, FFIType.u32], returns: FFIType.ptr },
		Process32FirstW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
		Process32NextW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
		OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.ptr },
		GetProcessTimes: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
		QueryFullProcessImageNameW: { args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
		ReadProcessMemory: { args: [FFIType.ptr, FFIType.u64, FFIType.ptr, FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
		SetPriorityClass: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
		CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
	}).symbols,
	ntdll: dlopen("ntdll.dll", {
		NtQueryInformationProcess: { args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
		NtQuerySystemInformation: { args: [FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
		NtQueryObject: { args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
		NtSuspendProcess: { args: [FFIType.ptr], returns: FFIType.i32 },
		NtResumeProcess: { args: [FFIType.ptr], returns: FFIType.i32 },
	}).symbols,
});
let api: ReturnType<typeof open> | null = null;
// Shared with ./family-windows.ts, ./risen-windows.ts and ./kept-windows.ts.
export const windowsApi = () => (api ??= open());
type Handle = NonNullable<ReturnType<ReturnType<typeof open>["kernel32"]["OpenProcess"]>>;

const SNAPSHOT_PROCESSES = 0x2;
// PROCESSENTRY32W on 64 bits: 568 bytes; the process at 8, its parent at 32, the base priority of its threads at 36, its
// program's name at 44 (260 characters).
const ENTRY_SIZE = 568;
const NAME_AT = 44;
const NAME_CHARS = 260;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const PROCESS_VM_READ = 0x0010;
const BASIC_INFORMATION = 0;
const COMMAND_LINE_INFORMATION = 60;
const COMMAND_LINE_BYTES = 65_536;
const SYSTEM_PROCESSES = 5;
// 1.3 MB for 670 processes (measured on 09/10/2026).
const SYSTEM_PROCESSES_BYTES = 1 << 22;
const LENGTH_MISMATCH = 0xc0000004;
// A FILETIME counts 100 ns from 1601.
const FROM_1601_MS = 11_644_473_600_000;
const utf16 = new TextDecoder("utf-16le");

// `base`: the base priority of its threads (6 below normal, 8 normal, 10 above normal).
export type Listed = { readonly pid: number; readonly ppid: number; readonly name: string; readonly base: number };

export function listed(): Listed[] {
	const { kernel32 } = windowsApi();
	const found: Listed[] = [];
	const snapshot = kernel32.CreateToolhelp32Snapshot(SNAPSHOT_PROCESSES, 0);
	const entry = new DataView(new ArrayBuffer(ENTRY_SIZE));
	entry.setUint32(0, ENTRY_SIZE, true);
	for (let more = kernel32.Process32FirstW(snapshot, ptr(entry.buffer)); more; more = kernel32.Process32NextW(snapshot, ptr(entry.buffer))) {
		const name = utf16.decode(new Uint16Array(entry.buffer, NAME_AT, NAME_CHARS)).split("\0")[0] ?? "";
		found.push({ pid: entry.getUint32(8, true), ppid: entry.getUint32(32, true), name, base: entry.getInt32(36, true) });
	}
	kernel32.CloseHandle(snapshot);
	return found;
}

// A process opened with `access`, read, then closed; null when it cannot be opened (gone, or not ours).
export function withProcess<T>(pid: number, access: number, read: (handle: Handle) => T): T | null {
	const { kernel32 } = windowsApi();
	const handle = kernel32.OpenProcess(access, 0, pid);
	if (!handle) return null;
	try {
		return read(handle);
	} finally {
		kernel32.CloseHandle(handle);
	}
}

// In ms; 0 when unknown.
function startOf(handle: Handle): number {
	const times = new BigUint64Array(4);
	if (!windowsApi().kernel32.GetProcessTimes(handle, ptr(times), ptr(times, 8), ptr(times, 16), ptr(times, 24))) return 0;
	return Number((times[0] ?? 0n) / 10_000n) - FROM_1601_MS;
}

function pathOf(handle: Handle): string {
	const text = new Uint16Array(1024);
	const size = new Uint32Array([text.length]);
	return windowsApi().kernel32.QueryFullProcessImageNameW(handle, 0, ptr(text), ptr(size)) ? utf16.decode(text.subarray(0, size[0])) : "";
}

// One buffer for every command line: the table reads hundreds of them in a row.
const commandLine = new Uint8Array(COMMAND_LINE_BYTES);

function commandOf(handle: Handle): string {
	// A UNICODE_STRING (length at 0, address of the text at 8), the text after it in the same buffer.
	if (windowsApi().ntdll.NtQueryInformationProcess(handle, COMMAND_LINE_INFORMATION, ptr(commandLine), COMMAND_LINE_BYTES, null) !== 0) return "";
	const view = new DataView(commandLine.buffer);
	const length = view.getUint16(0, true);
	const at = Number(view.getBigUint64(8, true)) - ptr(commandLine);
	return at < 0 || at + length > COMMAND_LINE_BYTES ? "" : utf16.decode(commandLine.subarray(at, at + length));
}

// `size` bytes of the process's memory at `address`; null when they cannot be read.
export function readAt(handle: Handle, address: bigint, size: number): DataView | null {
	const buffer = new Uint8Array(size);
	return windowsApi().kernel32.ReadProcessMemory(handle, address, ptr(buffer), size, null) ? new DataView(buffer.buffer) : null;
}

function folderOf(handle: Handle): string {
	// PROCESS_BASIC_INFORMATION: the PEB's address at 8.
	const basic = new BigUint64Array(6);
	if (windowsApi().ntdll.NtQueryInformationProcess(handle, BASIC_INFORMATION, ptr(basic), basic.byteLength, null) !== 0) return "";
	const parameters = readAt(handle, (basic[1] ?? 0n) + 0x20n, 8);
	const folder = parameters && readAt(handle, parameters.getBigUint64(0, true) + 0x38n, 16);
	const text = folder?.getUint16(0, true) ? readAt(handle, folder.getBigUint64(8, true), folder.getUint16(0, true)) : null;
	return text ? utf16.decode(text) : "";
}

// One reading of the whole system (NtQuerySystemInformation), which needs no handle and no right: `bytes` to start
// with, more until it fits. Null when it fails.
export function systemInformation(kind: number, bytes: number): Uint8Array | null {
	const needed = new Uint32Array(1);
	for (let size = bytes; ; size = Math.max(size * 2, needed[0] ?? 0)) {
		const buffer = new Uint8Array(size);
		const status = windowsApi().ntdll.NtQuerySystemInformation(kind, ptr(buffer), size, ptr(needed));
		if (status === 0) return buffer;
		if (status >>> 0 !== LENGTH_MISMATCH) return null;
	}
}

// Each process as one reading of the whole system lists it, with the memory it committed. SYSTEM_PROCESS_INFORMATION on
// 64 bits, one per process: the distance to the next one at 0 (0 at the last), its start (a FILETIME) at 32, its
// program's name (a UNICODE_STRING: its length at 56, the address of its text at 64), its base priority at 72, the
// process at 80, its parent at 88, PrivatePageCount (in bytes, despite its name) at 200. Null when it fails.
type Seen = Listed & { readonly created: bigint; readonly committed: number };
function systemProcesses(): Seen[] | null {
	const buffer = systemInformation(SYSTEM_PROCESSES, SYSTEM_PROCESSES_BYTES);
	if (!buffer) return null;
	const view = new DataView(buffer.buffer);
	const address = ptr(buffer);
	const found: Seen[] = [];
	for (let at = 0, next = -1; next !== 0; at += next) {
		next = view.getUint32(at, true);
		const length = view.getUint16(at + 56, true);
		const text = Number(view.getBigUint64(at + 64, true)) - address;
		found.push({
			pid: Number(view.getBigUint64(at + 80, true)),
			ppid: Number(view.getBigUint64(at + 88, true)),
			name: length && text >= 0 && text + length <= buffer.length ? utf16.decode(buffer.subarray(text, text + length)) : "",
			base: view.getInt32(at + 72, true),
			created: view.getBigUint64(at + 32, true),
			committed: Number(view.getBigUint64(at + 200, true)),
		});
	}
	return found;
}

// The idle class's base priority.
const IDLE_BASE = 4;

// What a process keeps for its whole life: its start, its program's path and its command line.
type Facts = Pick<ProcessRow, "started" | "path" | "command">;
const factsOf = (handle: Handle | null): Facts =>
	handle ? { started: startOf(handle), path: pathOf(handle), command: commandOf(handle) } : { started: 0, path: "", command: "" };

// The facts of the processes the last table listed, by number and start (Windows reuses numbers): a table read every
// few seconds while a page looks opened each of 600 processes again for them. Its current folder is read again at
// each table: a process may change it. Kept per thread (./read-table.ts reads in a thread of its own).
let known = new Map<string, Facts>();
// How many processes had their facts read: what a table costs, for the tests.
let factsRead = 0;

// Its memory is read only where Windows lets it; another user's process still tells its start, path and command line.
// A command line read empty (a process that has only just started) is read again at the next table.
function detailed(each: Seen, kept: Map<string, Facts>): ProcessRow {
	const key = each.created ? `${each.pid}:${each.created}` : null;
	const before = key ? known.get(key) : undefined;
	const row = (handle: Handle | null, folder: string): ProcessRow => {
		const facts = before ?? factsOf(handle);
		if (!before) factsRead++;
		if (key && (facts.command || !handle)) kept.set(key, facts);
		return { pid: each.pid, ppid: each.ppid, name: each.name, ...facts, folder, committed: each.committed, low: each.base > 0 && each.base <= IDLE_BASE };
	};
	return (
		withProcess(each.pid, PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, (handle) => row(handle, folderOf(handle))) ??
		(before ? row(null, "") : (withProcess(each.pid, PROCESS_QUERY_LIMITED_INFORMATION, (handle) => row(handle, "")) ?? row(null, "")))
	);
}

export function windowsTable(): ProcessRow[] {
	// When the system's reading fails, the snapshot lists them, without their memory.
	const all = systemProcesses() ?? listed().map(({ pid, ppid, name, base }) => ({ pid, ppid, name, base, created: 0n, committed: 0 }));
	const kept = new Map<string, Facts>();
	const rows = all.map((each) => detailed(each, kept));
	known = kept;
	return rows;
}
