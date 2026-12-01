// Copied from Sonar's packages/processes/src/kept-windows.ts.
// Windows: the processes that ended and that the system still keeps. An ended process stays an object of the kernel as
// long as another process holds a handle to it; a program that never closes them (a service that watches every process)
// keeps tens of thousands. Read from the system itself, with no handle and no right: the objects of each type, then
// every handle of the system (16 MB for 390 000 handles). The whole takes 80 to 135 ms (measured on 09/10/2026): see
// ./read-table.ts to wait for it without holding the caller.

import { ptr } from "bun:ffi";
import { listed, systemInformation, windowsApi } from "./windows-table";

const OBJECT_TYPES = 3;
// 10 KB for 70 types.
const OBJECT_TYPES_BYTES = 1 << 16;
const SYSTEM_HANDLES = 64;
const SYSTEM_HANDLES_BYTES = 1 << 25;
const utf16 = new TextDecoder("utf-16le");

// `count`: the ended processes still kept; `holder`: the process with the most handles to processes, ended or not.
export type KeptProcesses = { readonly count: number; readonly holder: { readonly pid: number; readonly name: string; readonly handles: number } | null };

// The type "Process": its number in the handles, and how many objects of it exist. OBJECT_TYPES_INFORMATION on 64 bits:
// the number of types at 0, the first at 8. Each one is 104 bytes (the length of its name at 0, the room kept for it at
// 2, its objects at 16, its number at 90), then its name, rounded up to 8 bytes.
function processType(): { index: number; objects: number } | null {
	const buffer = new Uint8Array(OBJECT_TYPES_BYTES);
	if (windowsApi().ntdll.NtQueryObject(null, OBJECT_TYPES, ptr(buffer), OBJECT_TYPES_BYTES, null) !== 0) return null;
	const view = new DataView(buffer.buffer);
	for (let at = 8, left = view.getUint32(0, true); left > 0; left--) {
		const name = utf16.decode(buffer.subarray(at + 104, at + 104 + view.getUint16(at, true)));
		if (name === "Process") return { index: view.getUint8(at + 90), objects: view.getUint32(at + 16, true) };
		at += 104 + ((view.getUint16(at + 2, true) + 7) & ~7);
	}
	return null;
}

// Null out of Windows, or when the system does not answer.
export function keptProcesses(): KeptProcesses | null {
	if (process.platform !== "win32") return null;
	const type = processType();
	const buffer = type && systemInformation(SYSTEM_HANDLES, SYSTEM_HANDLES_BYTES);
	if (!type || !buffer) return null;
	// SYSTEM_HANDLE_INFORMATION_EX on 64 bits: the number of handles at 0, the first at 16. Each one is 40 bytes: the
	// process that holds it at 8, the type of its object at 30.
	const view = new DataView(buffer.buffer);
	const held = new Map<number, number>();
	for (let at = 16, left = Number(view.getBigUint64(0, true)); left > 0; left--, at += 40) {
		if (view.getUint16(at + 30, true) !== type.index) continue;
		const pid = Number(view.getBigUint64(at + 8, true));
		held.set(pid, (held.get(pid) ?? 0) + 1);
	}
	const running = listed();
	const [pid, handles] = [...held].reduce((most, each) => (each[1] > most[1] ? each : most), [0, 0]);
	const holder = handles ? { pid, name: running.find((each) => each.pid === pid)?.name ?? "", handles } : null;
	return { count: Math.max(0, type.objects - running.length), holder };
}
