// Copied from Sonar's packages/processes/src/row.ts.
// A process of the table of processes (./table.ts), in a file of its own: the table imports the reader of each system,
// and each reader returns rows.

export type ProcessRow = {
	readonly pid: number;
	readonly ppid: number;
	// When it started, in ms; 0 when unknown.
	readonly started: number;
	readonly name: string;
	// Each of these is empty when unknown: its program's path, its command line, its current folder.
	readonly path: string;
	readonly command: string;
	readonly folder: string;
	// In bytes (Linux: its own memory and its swap; macOS: its resident memory); 0 when unknown.
	readonly committed: number;
	// It runs at the lowest priority, the agents' (Windows: the idle class; Linux, macOS: nice 19). False when unknown.
	readonly low: boolean;
};
