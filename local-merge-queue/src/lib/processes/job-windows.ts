// Copied from Sonar's packages/processes/src/job-windows.ts: holdLow alone.
// Windows: a job holds the processes put in it, and all they start, at one priority class, which none of them can rise
// above. A priority only inherited is not enough: Chromium's GPU process sets itself above normal (measured on
// 01/10/2026 under a parent below normal), and an agent's page tests start dozens of them.

import { ptr } from "bun:ffi";
import { assignToJob, EXTENDED_LIMIT_INFORMATION, jobApi, type JobHandle, LIMIT_FLAGS_AT, LIMITS_SIZE } from "./job-api-windows";

const JOB_OBJECT_LIMIT_PRIORITY_CLASS = 0x20;
// A process started on purpose outside any job (CREATE_BREAKAWAY_FROM_JOB) leaves it, instead of failing to start.
const JOB_OBJECT_LIMIT_BREAKAWAY_OK = 0x800;
// The priority classes a job holds its processes at: idle for the agents, below normal for the merge queue's checks.
const CLASSES = { idle: 0x40, below: 0x4000 } as const;
export type Low = keyof typeof CLASSES;
// In JOBOBJECT_EXTENDED_LIMIT_INFORMATION (see ./job-api-windows.ts): the priority class at 56.
const PRIORITY_CLASS_AT = 56;

// One job per class for every process this one holds, kept open: a job never kills what it holds when it closes (no
// KILL_ON_JOB_CLOSE), so the agents and their dev servers outlive a restart of the host.
const jobs = new Map<Low, JobHandle | null>();

// Changed while the job holds processes, the class applies to all of them at once, those in the jobs they made too.
function holdAt(job: JobHandle, low: Low): boolean {
	const limits = new DataView(new ArrayBuffer(LIMITS_SIZE));
	limits.setUint32(LIMIT_FLAGS_AT, JOB_OBJECT_LIMIT_PRIORITY_CLASS | JOB_OBJECT_LIMIT_BREAKAWAY_OK, true);
	limits.setUint32(PRIORITY_CLASS_AT, CLASSES[low], true);
	return jobApi().SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, ptr(limits.buffer), LIMITS_SIZE) !== 0;
}

function lowJob(low: Low): JobHandle | null {
	const api = jobApi();
	const created = api.CreateJobObjectW(null, null);
	if (!created) return null;
	if (holdAt(created, low)) return created;
	api.CloseHandle(created);
	return null;
}

// False when the process could not be put in the job (gone, or not ours).
export function holdLow(pid: number, low: Low): boolean {
	if (!jobs.has(low)) jobs.set(low, lowJob(low));
	const job = jobs.get(low) ?? null;
	return job !== null && assignToJob(job, pid);
}
