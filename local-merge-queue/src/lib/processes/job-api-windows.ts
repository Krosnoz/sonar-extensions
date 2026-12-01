// Copied from Sonar's packages/processes/src/job-api-windows.ts.
// Windows: the system's calls about jobs, for the job that caps memory (./cap-windows.ts) and the one that holds a
// priority (./job-windows.ts). A job holds the processes put in it and all they start, under the limits it was given.

import { dlopen, FFIType } from "bun:ffi";

export const EXTENDED_LIMIT_INFORMATION = 9;
// JOBOBJECT_EXTENDED_LIMIT_INFORMATION on 64 bits: 144 bytes, the limit flags at 16.
export const LIMITS_SIZE = 144;
export const LIMIT_FLAGS_AT = 16;
// What putting a process in a job needs.
const PROCESS_SET_QUOTA = 0x0100;
const PROCESS_TERMINATE = 0x0001;

const open = () =>
	dlopen("kernel32.dll", {
		CreateJobObjectW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
		SetInformationJobObject: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
		QueryInformationJobObject: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
		OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.ptr },
		AssignProcessToJobObject: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
		CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
	});
type Api = ReturnType<typeof open>["symbols"];
export type JobHandle = NonNullable<ReturnType<Api["CreateJobObjectW"]>>;

// Loaded at the first call, once: only Windows has it.
let kernel32: ReturnType<typeof open> | null = null;
export const jobApi = (): Api => (kernel32 ??= open()).symbols;

// False when the process could not be put in the job (gone, or not ours).
export function assignToJob(job: JobHandle, pid: number): boolean {
	const api = jobApi();
	const target = api.OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
	if (!target) return false;
	const assigned = api.AssignProcessToJobObject(job, target) !== 0;
	api.CloseHandle(target);
	return assigned;
}
