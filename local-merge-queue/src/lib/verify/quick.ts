// Copied from Sonar's tools/verify/quick.ts: failedFiles and redQuickFiles.
// The files that start no process run in one `bun test`, the quick job (in the merge queue's gate, in a few: see
// GATE_QUICK_PROCESSES). When it fails, only the files that failed in it
// run again alone: a few seconds, where the whole job again took 3 to 4 minutes under load (merge queue, 18/10/2026).
// Bun heads the output of each file with its path, and marks a failed test "(fail)" and an error out of a test
// "# Unhandled error". No file named so: the whole job runs again.

import { QUICK_JOB } from "./said";

// The files of `files` (without it, of any file) whose part of `output` holds a failure. Bun's summary (" 2 pass") ends
// the last file's part: the failures it lists again belong to no file.
export function failedFiles(output: string, files?: readonly string[]): string[] {
	const failed = new Set<string>();
	let current: string | undefined;
	for (const line of output.split("\n")) {
		const header = /^(\S+\.test\.ts):\s*$/.exec(line)?.[1]?.replaceAll("\\", "/").replace(/^\.\//, "");
		if (header !== undefined) current = !files || files.includes(header) ? header : undefined;
		else if (/^\s*\d+ pass\s*$/.test(line)) current = undefined;
		else if (current && /^\(fail\) |^# Unhandled error/.test(line)) failed.add(current);
	}
	return [...failed];
}

// The quick files still red in a run's output, read in what the quick job's run alone printed (./pool.ts), up to the next
// job's line or the summary: the merge queue runs only them again (../queue/checks.ts), where the whole job, about 285
// files in one process under load, failed on other files' time limits and accused a branch that did not touch them
// (03/11/2026). None when that run did not end, the run cut before.
export function redQuickFiles(output: string): string[] {
	const red = new RegExp(`^✗ \\d+ ${QUICK_JOB} · [\\d.]+ s\\r?$`, "m").exec(output);
	if (!red) return [];
	const rest = output.slice(red.index + red[0].length);
	const end = rest.search(/^(?:[✗~] .+ · [\d.]+ s|\d+\/\d+ green, )/m);
	return failedFiles(end < 0 ? rest : rest.slice(0, end));
}
