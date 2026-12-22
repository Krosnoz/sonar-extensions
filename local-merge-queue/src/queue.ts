// The merge queue (`bun queue.js`): an agent puts its branch there instead of running the full check itself. One
// runner, in the background, checks the waiting branches together on top of main with a short gate, lands them, and
// tells each session what became of its branch (./engine/round.ts); every test then runs on main (./engine/behind.ts).
//   bun queue.js <branch>    puts the branch in the queue, starts the runner if none runs, answers at once
//   bun queue.js             the waiting branches and the end of the runner's log
//   --run                    the runner itself (started detached by the first form)
//   --resume                 starts the runner if none runs and a branch waits, a landing is to cover or a news is to
//                            tell (Sonar's start)
//   --data <folder>          the extension's data folder, its settings.json (./engine/settings.ts); else
//                            SONAR_QUEUE_DATA, else <Sonar's home>/extension-data/local-merge-queue

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isGitAccessVariable } from "./lib/git/access-env";
import { bashBinary } from "./lib/processes/bash";
import { detach } from "./lib/processes/detach";
import { lowerPriority } from "./lib/processes/priority";
import { enqueue, queueDir, waiting } from "./engine/entries";
import { passAhead } from "./engine/behind";
import { clock, expectedEnd, passFirst } from "./engine/eta";
import { takeGitBash } from "./engine/own-path";
import { leaveSessionTemp } from "./engine/own-temp";
import { messages } from "./engine/i18n-messages";
import { caller } from "./engine/notify";
import { refusal, weakenedRefusal } from "./engine/refusal";
import { logFile, run, runnerAlive } from "./engine/runner";
import { missingSettings, queueData, queueSettings } from "./engine/settings";
import { written } from "./engine/state";
import { uncovered } from "./engine/uncovered";
import { untold } from "./engine/untold";

const args = process.argv.slice(2);
const at = args.indexOf("--data");
// The data folder given is the one the settings read, here and in the runner this command starts.
if (at >= 0 && args[at + 1]) process.env["SONAR_QUEUE_DATA"] = args[at + 1];
const [first] = args.filter((_, index) => at < 0 || (index !== at && index !== at + 1));

const missing = missingSettings();
if (missing) {
	console.error(missing);
	process.exit(1);
}
const repo = queueSettings().repo;

function startRunner(): void {
	if (runnerAlive()) return;
	mkdirSync(queueDir(), { recursive: true });
	// Bun's I/O threads, one per processor by default, reserve memory they hardly touch (see tools/verify/pool.ts).
	detach([Bun.main, "--run", "--data", queueData()], join(queueDir(), "runner-output"), queueDir(), { UV_THREADPOOL_SIZE: "4" });
}

// The runner and its full check run below normal, even started by Sonar's server: at normal priority, they shared the
// processor with the user's applications, and with agents' tests left the PC unusable (26/10/2026).
// The runner pushes main and runs git with the machine's own access, never with the code host's access of the session
// that started it (gitEnvOf of @sonar/git): that access may open one repository only, and leaves with that session.
if (first === "--run") {
	for (const key of Object.keys(process.env)) if (isGitAccessVariable(key)) delete process.env[key];
	leaveSessionTemp();
	// Nor the PATH that started it, Windows' alone when Sonar starts from its icon (./engine/own-path.ts).
	takeGitBash(process.env, process.platform, bashBinary());
	lowerPriority(process.pid);
	await run(repo);
} else if (first === "--resume") {
	// Halted, the queue waits for a human: the next branch put in the queue starts the runner, which checks the halt.
	const kept = uncovered();
	if (!kept.halted && (waiting().length > 0 || kept.landings.length > 0 || untold().length > 0)) startRunner();
} else if (first) {
	const why = refusal(repo, first) || (await weakenedRefusal(repo, first));
	if (why) {
		console.error(why);
		process.exit(1);
	}
	const by = await caller(process.cwd(), process.env["CLAUDE_CODE_SESSION_ID"]);
	// A round under way written by a runner that is gone (the PC restarted) is not one to wait for.
	const state = runnerAlive() ? written() : { ...written(), batch: null };
	const queued = waiting().map((each) => each.branch);
	const branches = queued.includes(first) ? queued : [...queued, first];
	const halt = uncovered().halted;
	const pass = passAhead(new Date(), queueSettings().fullAt);
	// Halted, the queue waits for a human: no time holds.
	const end = halt ? null : expectedEnd(state, branches, first, Date.now(), pass);
	const time = end ? clock(end.at) : null;
	// The time said, for the runner to tell the session once it passed (./engine/late.ts).
	const entry = enqueue(first, by, end?.at.toISOString());
	startRunner();
	console.log(
		[
			...(halt ? [`The queue is halted: main (${halt.at.slice(0, 7)}) is red and a human must decide. Nothing lands until main moves. ${halt.why}`] : []),
			`${first} waits in the merge queue. ${end ? `A round takes about ${Math.round(end.minutes)} min; a red round adds one.` : "No round is known yet to say when it may land."}`,
			entry.by
				? `Session ${entry.by} will be told when it lands, is set aside, or the queue stops.`
				: "The session that runs this command is not one of Sonar's: the session in the branch's folder, else the main session, will be told.",
			"Say this line to the user now, as it is, then end your turn. Do not wait in silence:",
			messages.waiting(first, branches.indexOf(first) + 1, branches.length, time, passFirst(state, pass)),
			`Log: ${logFile()}`,
		].join("\n"),
	);
} else {
	const entries = waiting();
	console.log(
		entries.length
			? entries.map((entry, index) => `${index + 1}. ${entry.branch} (since ${new Date(entry.at).toLocaleTimeString()})`).join("\n")
			: "No branch waits.",
	);
	console.log(runnerAlive() ? "The runner is at work." : "No runner.");
	if (existsSync(logFile())) console.log(readFileSync(logFile(), "utf8").split("\n").slice(-12).join("\n"));
}
