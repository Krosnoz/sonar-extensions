// What a merge queue an extension fills may give the core (MergeQueueProvider of ./merge-queue.ts), checked the same way
// by Sonar (apps/server/src/extensions/) and by the kit (./testing.ts): an extension that gives what Sonar refuses fails
// in its own tests as in Sonar. Bounds keep a queue's answer, asked every few seconds, from filling the server's memory
// or the page. A field Sonar does not know is left out. Plain functions: the kit imports nothing of Sonar.

import { fieldOf, listOf, named, text } from "./answer-fields";
import type { MergeQueueProvider, QueueCheck, QueueCheckFile, QueueEntry, QueueNow, QueuePhase, QueueRoundDone, QueueRounds } from "./merge-queue";

const NAME_MOST = 40;
const WAITING_MOST = 200;
const RECENT_MOST = 20;
const BRANCHES_MOST = 50;
const FILES_MOST = 5000;
const ROUNDS_MOST = 10_000;
const BRANCH_MOST = 255;
const PATH_MOST = 1000;
// Why nothing moved in a round: a short text.
const WORD_MOST = 500;
const DATE_MOST = 200;
const PID_MOST = 2 ** 31;

const PHASES: readonly QueuePhase[] = [
	"idle",
	"build",
	"verify",
	"again",
	"halving",
	"land",
	"behind",
	"behind-again",
	"behind-halving",
	"withdraw",
	"stopped",
];
const WHYS: readonly QueueRoundDone["setAside"][number]["why"][] = ["conflict", "culprit", "tests"];
const FILE_STATES: readonly QueueCheckFile["state"][] = ["waiting", "running", "green", "failed", "again", "unstable", "red"];
const CHECK_PHASES: readonly NonNullable<QueueCheck["progress"]>["phase"][] = ["tests", "again", "debt", "done"];

// What Sonar says of an answer it refuses.
export const mergeQueueCannotRead = (call: string): string => `The extension's merge queue answered ${call} with what Sonar cannot read`;

const isOneOf = <A extends string>(words: readonly A[], value: unknown): value is A => words.some((each) => each === value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isPid = (value: unknown): value is number => isCount(value) && value >= 1 && value <= PID_MOST;
const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isDate = (value: unknown): value is string => named(value, DATE_MOST) && Number.isFinite(Date.parse(value));
const isBranch = (value: unknown): value is string => named(value, BRANCH_MOST);
const branchesOf = (answer: unknown): string[] | undefined => listOf(answer, BRANCHES_MOST, (each) => (isBranch(each) ? each : undefined));
const fields = (answer: unknown, keys: readonly string[]): unknown[] => keys.map((key) => fieldOf(answer, key));

function waitingOf(answer: unknown): QueueNow["waiting"][number] | undefined {
	const [branch, at] = fields(answer, ["branch", "at"]);
	return isBranch(branch) && isDate(at) ? { branch, at } : undefined;
}

function setAsideOf(answer: unknown): QueueRoundDone["setAside"][number] | undefined {
	const [branch, why] = fields(answer, ["branch", "why"]);
	return isBranch(branch) && isOneOf(WHYS, why) ? { branch, why } : undefined;
}

function roundDoneOf(answer: unknown): QueueRoundDone | undefined {
	const [round, at, minutes, unsettled] = fields(answer, ["round", "at", "minutes", "unsettled"]);
	const landed = branchesOf(fieldOf(answer, "landed"));
	const setAside = listOf(fieldOf(answer, "setAside"), BRANCHES_MOST, setAsideOf);
	if (!isCount(round) || !isDate(at) || !isAmount(minutes) || !text(unsettled, WORD_MOST)) return undefined;
	return landed && setAside ? { round, at, minutes, landed, setAside, unsettled } : undefined;
}

function batchOf(answer: unknown): QueueNow["batch"] | undefined {
	if (answer === null) return null;
	const [round, since, phaseSince] = fields(answer, ["round", "since", "phaseSince"]);
	const [branches, testing] = ["branches", "testing"].map((key) => branchesOf(fieldOf(answer, key)));
	return isCount(round) && isDate(since) && isDate(phaseSince) && branches && testing ? { round, since, phaseSince, branches, testing } : undefined;
}

function runnerOf(answer: unknown): QueueNow["runner"] | undefined {
	if (answer === null) return null;
	const [pid, since] = fields(answer, ["pid", "since"]);
	return isPid(pid) && isDate(since) ? { pid, since } : undefined;
}

function checkFileOf(answer: unknown): QueueCheckFile | undefined {
	const [name, state, seconds] = fields(answer, ["name", "state", "seconds"]);
	return named(name, PATH_MOST) && isOneOf(FILE_STATES, state) && (seconds === null || isAmount(seconds)) ? { name, state, seconds } : undefined;
}

// The seconds each file took before, by its name.
function expectedOf(answer: unknown): Record<string, number> | undefined {
	if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return undefined;
	const entries = Object.entries(answer);
	if (entries.length > FILES_MOST || !entries.every(([name, seconds]) => named(name, PATH_MOST) && isAmount(seconds))) return undefined;
	return Object.fromEntries(entries);
}

function progressOf(answer: unknown): QueueCheck["progress"] | undefined {
	if (answer === null) return null;
	const [jobs, phase, endedAt] = fields(answer, ["jobs", "phase", "endedAt"]);
	const files = listOf(fieldOf(answer, "files"), FILES_MOST, checkFileOf);
	const expected = expectedOf(fieldOf(answer, "expected"));
	if (!isCount(jobs) || jobs > PID_MOST || !isOneOf(CHECK_PHASES, phase) || !(endedAt === null || isDate(endedAt))) return undefined;
	return files && expected ? { jobs, phase, files, expected, endedAt } : undefined;
}

function checkOf(answer: unknown): QueueCheck | null | undefined {
	if (answer === null) return null;
	const [pid, since, folder] = fields(answer, ["pid", "since", "folder"]);
	const progress = progressOf(fieldOf(answer, "progress"));
	return isPid(pid) && isDate(since) && named(folder, PATH_MOST) && progress !== undefined ? { pid, since, folder, progress } : undefined;
}

// What the queue does now, or undefined for an answer out of bounds.
export function queueNowOf(answer: unknown): QueueNow | undefined {
	const [repo, phase, worktree] = fields(answer, ["repo", "phase", "worktree"]);
	const batch = batchOf(fieldOf(answer, "batch"));
	const waiting = listOf(fieldOf(answer, "waiting"), WAITING_MOST, waitingOf);
	const recent = listOf(fieldOf(answer, "recent"), RECENT_MOST, roundDoneOf);
	const runner = runnerOf(fieldOf(answer, "runner"));
	const check = checkOf(fieldOf(answer, "check"));
	if (!(repo === undefined || named(repo, PATH_MOST)) || !isOneOf(PHASES, phase) || !text(worktree, PATH_MOST)) return undefined;
	if (batch === undefined || !waiting || !recent || runner === undefined || check === undefined) return undefined;
	return { ...(repo === undefined ? {} : { repo }), phase, batch, waiting, recent, runner, check, worktree };
}

function roundOf(answer: unknown): QueueRounds["rounds"][number] | undefined {
	const at = fieldOf(answer, "at");
	const [landed, setAside] = ["landed", "setAside"].map((key) => branchesOf(fieldOf(answer, key)));
	return isCount(at) && landed && setAside ? { at, landed, setAside } : undefined;
}

// The queue's rounds, null while it serves no repository, or undefined for an answer out of bounds.
export function queueRoundsOf(answer: unknown): QueueRounds | null | undefined {
	if (answer === null) return null;
	const repo = fieldOf(answer, "repo");
	const rounds = listOf(fieldOf(answer, "rounds"), ROUNDS_MOST, roundOf);
	return named(repo, PATH_MOST) && rounds ? { repo, rounds } : undefined;
}

// The queue's answer to a branch given: "" once taken, else why it refuses it; undefined for an answer out of bounds.
export const enqueuedOf = (answer: unknown): string | undefined => (text(answer, WORD_MOST) ? answer : undefined);

// What a merge queue provider lacks, by the first field missing or not of its type; null when it has all it needs.
// `enqueue` may be absent: a queue built before it is only read.
export function mergeQueueRefusal(provider: MergeQueueProvider): keyof MergeQueueProvider | null {
	if (!named(provider.name, NAME_MOST)) return "name";
	if (provider.enqueue !== undefined && typeof provider.enqueue !== "function") return "enqueue";
	return (["now", "rounds"] as const).find((call) => typeof provider[call] !== "function") ?? null;
}

// The provider as `provide.mergeQueue` keeps it: its `name` and whether it takes branches read once, so that an object
// changed later, or a getter read again, does not escape the check. Its calls go to the extension's object.
export function keptMergeQueue(provider: MergeQueueProvider): MergeQueueProvider {
	const { enqueue } = provider;
	return {
		name: provider.name,
		now: () => provider.now(),
		rounds: () => provider.rounds(),
		...(typeof enqueue === "function" ? { enqueue: (entry: QueueEntry) => enqueue.call(provider, entry) } : {}),
	};
}

// One answer of the kit's provider, decoded, or the call fails as in Sonar.
async function read<A>(call: string, answer: Promise<unknown>, decode: (answer: unknown) => A | undefined): Promise<A> {
	const decoded = decode(await answer);
	if (decoded === undefined) throw new Error(mergeQueueCannotRead(call));
	return decoded;
}

// The provider as the kit gives it to a test: each answer Sonar refuses fails the call, with Sonar's words. It holds no
// delay over a call: Sonar does.
export function checkedMergeQueue(provider: MergeQueueProvider): MergeQueueProvider {
	const { enqueue } = provider;
	return {
		name: provider.name,
		now: () => read("now", provider.now(), queueNowOf),
		rounds: () => read("rounds", provider.rounds(), queueRoundsOf),
		...(enqueue ? { enqueue: (entry: QueueEntry) => read("enqueue", enqueue(entry), enqueuedOf) } : {}),
	};
}
