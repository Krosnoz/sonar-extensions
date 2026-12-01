// Copied from Sonar's packages/processes/src/unix-table.ts.
// Linux's and macOS's processes for the table (./table.ts). Linux: one folder of /proc per process. macOS: ps for the
// processes, lsof for their current folders; ps does not tell when a process started in a form worth reading.

import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { noted } from "./sync-runs";
import type { ProcessRow } from "./row";

// /proc/<pid>/stat: "pid (name) state ppid … starttime …". The name may hold spaces and parentheses: the fields start
// after the last ")". Its start counts clock ticks (100 a second) from the boot; `nice`, from -20 to 19.
export function fromProcStat(text: string): { name: string; ppid: number; ticks: number; nice: number } | null {
	const open = text.indexOf("(");
	const close = text.lastIndexOf(")");
	if (open < 0 || close < open) return null;
	const fields = text.slice(close + 2).split(" ");
	return { name: text.slice(open + 1, close), ppid: Number(fields[1]), ticks: Number(fields[19]), nice: Number(fields[16]) };
}

// The agents run at nice 19, the lowest priority.
const LOWEST_NICE = 19;

// `ps -A -o pid=,nice=`: the processes at the lowest priority. macOS writes "-" for a process it does not tell.
export function lowFromPs(output: string): Set<number> {
	const low = new Set<number>();
	for (const line of output.split("\n")) {
		const [pid, nice] = line.trim().split(/\s+/);
		if (pid && Number(nice) >= LOWEST_NICE) low.add(Number(pid));
	}
	return low;
}

// /proc/<pid>/status, in kB: the memory of its own it holds, and what of it went to swap.
export function committedFromStatus(text: string): number {
	const kb = (name: string) => Number(text.match(new RegExp(`^${name}:\\s+(\\d+)`, "m"))?.[1] ?? 0);
	return (kb("RssAnon") + kb("VmSwap")) * 1024;
}

// Empty when it cannot be read: gone meanwhile, or another user's.
function read(path: string): string {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return "";
	}
}

// Empty for the same reasons.
function link(path: string): string {
	try {
		return readlinkSync(path);
	} catch {
		return "";
	}
}

const TICKS_PER_SECOND = 100;

export function linuxTable(): ProcessRow[] {
	const boot = Number(read("/proc/stat").match(/^btime\s+(\d+)/m)?.[1] ?? 0) * 1000;
	return readdirSync("/proc")
		.filter((entry) => /^\d+$/.test(entry))
		.flatMap((pid) => {
			const stat = fromProcStat(read(`/proc/${pid}/stat`));
			if (!stat) return [];
			return [
				{
					pid: Number(pid),
					ppid: stat.ppid,
					name: stat.name,
					started: boot + (stat.ticks * 1000) / TICKS_PER_SECOND,
					path: link(`/proc/${pid}/exe`),
					command: read(`/proc/${pid}/cmdline`).replaceAll("\0", " ").trim(),
					folder: link(`/proc/${pid}/cwd`),
					committed: committedFromStatus(read(`/proc/${pid}/status`)),
					low: stat.nice >= LOWEST_NICE,
				},
			];
		});
}

// lsof's fields (-F pn), one per line: "p" a process, "n" a path (here, its current folder).
export function fromLsofFields(output: string): Map<number, string> {
	const folders = new Map<number, string>();
	let pid = 0;
	for (const line of output.split("\n")) {
		if (line.startsWith("p")) pid = Number(line.slice(1));
		else if (line.startsWith("n")) folders.set(pid, line.slice(1).trim());
	}
	return folders;
}

// `ps -A -o pid=,ppid=,rss=,args=`: the number, its parent, its resident memory in kB, then its command line; its
// program's name is the last part of the command's first word. `low`: the processes at the lowest priority (lowFromPs).
export function fromPsTable(output: string, folders: ReadonlyMap<number, string>, low: ReadonlySet<number> = new Set()): ProcessRow[] {
	return output.split("\n").flatMap((line) => {
		const [pid, ppid, rss, ...args] = line.trim().split(/\s+/);
		if (!pid || !ppid || !rss) return [];
		const path = args[0] ?? "";
		const command = args.join(" ");
		const name = path.split("/").at(-1) ?? "";
		return [
			{
				pid: Number(pid),
				ppid: Number(ppid),
				started: 0,
				name,
				path,
				command,
				folder: folders.get(Number(pid)) ?? "",
				committed: Number(rss) * 1024,
				low: low.has(Number(pid)),
			},
		];
	});
}

const output = (command: string[]) => noted(command, process.cwd(), () => Bun.spawnSync(command)).stdout.toString();

export function macTable(): ProcessRow[] {
	const folders = fromLsofFields(output(["lsof", "-d", "cwd", "-F", "pn"]));
	const low = lowFromPs(output(["ps", "-A", "-o", "pid=,nice="]));
	return fromPsTable(output(["ps", "-A", "-o", "pid=,ppid=,rss=,args="]), folders, low);
}
