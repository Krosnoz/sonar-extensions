// Copied from Sonar's tools/verify/said.ts: what the merge queue reads back, and the lines its tests write.
// What `bun run verify` says that another tool reads back: the merge queue reads the red jobs in its output
// (../queue/checks.ts), and the machine view follows the quick job under one name (./progress.ts). Each text is written
// and read here, so that the two sides cannot drift. The merge queue in service reads the output of the branch it
// checks: a text changed here is a change of protocol. What a check says while it waits for another one is in ./lock.ts.

// The files that start no process run as one job, named after their number.
export const QUICK_JOB = "files that start no process";
export const quickJob = (count: number): string => `${count} ${QUICK_JOB}`;
const QUICK = new RegExp(`^\\d+ ${QUICK_JOB}$`);
export const isQuickJob = (name: string): boolean => QUICK.test(name);

// A job that failed, said as soon as it ends (./pool.ts): it runs again alone once every job has run.
export const FAILED_ONCE = " · failed, run again alone at the end";
// Said once every job has run once, before the failed ones run again alone.
export const ALL_RAN = "Every file ran once; the failed ones run again alone.";
// A job failed then green alone (./pool.ts).
export const UNSTABLE_AGAIN = " · unstable: green once alone, it failed with:";

const namesOf = (output: string, pattern: RegExp): string[] => [...output.matchAll(pattern)].map((match) => match[1]?.trim() ?? "");
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The run's summary, once every job has run.
export const summaryLine = (green: number, total: number, unstable: number, red: number, seconds: string, jobs: number): string =>
	`${green}/${total} green, ${unstable} unstable, ${red} red · ${seconds} s, ${jobs} at a time.`;
const SUMMARY = /^\d+\/\d+ green, \d+ unstable, \d+ red · /gm;

// One line per red job, after the summary.
export const redLine = (name: string): string => `  red: ${name}`;
// The red jobs of the summary. Without one, the run was stopped: once every job had run once, the jobs that failed and
// did not pass alone yet are red (the merge queue runs only them again); before, some never ran, and none is named.
// Read after the last summary: a job's output above it may hold a run of its own (a test of this tool), whose job "red"
// is no file (30/10/2026: checked again alone, red each time, it had the merge queue set aside a branch per round).
export const redJobs = (output: string): string[] => {
	const summary = [...output.matchAll(SUMMARY)].at(-1);
	const said = namesOf(summary ? output.slice(summary.index) : output, /^ {2}red: (.+)$/gm);
	if (summary || said.length || !output.includes(ALL_RAN)) return said;
	const green = new Set(namesOf(output, new RegExp(`^~ (.+) · [\\d.]+ s${escaped(UNSTABLE_AGAIN)}$`, "gm")));
	// The jobs that failed once are said before the first ALL_RAN; the outputs printed after it may hold a run of their
	// own (31/10/2026: a pass cut at 90 minutes read the job "red" again, and the queue accused a commit for it).
	const firstRun = output.slice(0, output.indexOf(ALL_RAN));
	return namesOf(firstRun, new RegExp(`^… (.+) · [\\d.]+ s${escaped(FAILED_ONCE)}$`, "gm")).filter((name) => !green.has(name));
};
// One line per job red once and green alone: the queue notes them in its log.
export const unstableLine = (name: string): string => `  unstable: ${name}`;
export const unstableJobs = (output: string): string[] => [...output.matchAll(/^ {2}unstable: (.+)$/gm)].map((match) => match[1]?.trim() ?? "");
