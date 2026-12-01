// A branch still waiting past the time its session said (tools/queue/late.ts): the queue tells that session the new time
// by itself, once per time said. On 17/11/2026, verify/maj-1117 was said "around 07:38"; the full pass on main ran until
// 08:51, the branch landed at 09:00, and the user had to ask "where are we?" at 08:59.

import { beforeEach, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { QueueState } from "../src/lib/machine-files";
import { saysQueueWaiting } from "./sonar";
import type { Verdict } from "../src/engine/checks";
import { enqueue, leave, queueDir, waiting } from "../src/engine/entries";
import { clock } from "../src/engine/eta";
import { lateNews } from "../src/engine/late";
import type { Checks } from "../src/engine/round";
import { run as runQueue } from "../src/engine/runner";
import { saveUncovered } from "../src/engine/uncovered";
import { queueTemplate } from "./template";

const MINUTE = 60_000;
const at = (time: string) => Date.parse(`2026-11-17T${time}.000Z`);
const since = "2026-11-17T07:21:51.000Z";
const round = (minutes: number) => ({ round: 1, at: since, minutes, landed: [], setAside: [], unsettled: "" });
const passing: QueueState = {
	updatedAt: "",
	runner: null,
	phase: "behind",
	batch: { round: 9, since, phaseSince: since, branches: ["feat/github"], testing: [] },
	waiting: [],
	recent: [round(5.6), round(3.5), round(5.8)],
};
// The branch's file in the queue, named so that the branches keep the order they are written in.
const entry = (branch: string, expected?: string): void =>
	writeFileSync(
		join(queueDir(), "entries", `${waiting().length}.json`),
		JSON.stringify({ branch, at: since, by: "s-8c1a810b", ...(expected ? { expected } : {}) }),
	);
// What the runner said last of a branch, read back from its file.
const saidOf = (branch: string) => waiting().find((each) => each.branch === branch)?.said;

test("past the time said, the session hears the new one once, and again only once that one passes", () => {
	entry("feat/devices-file", "2026-11-17T09:00:00.000Z");
	entry("verify/maj-1117", "2026-11-17T07:38:00.000Z");
	const pass = { minutes: 90, due: true };
	// Within the grace after 07:38: nothing yet.
	expect(lateNews(waiting(), passing, pass, at("07:40:00"), 5 * MINUTE)).toEqual([]);
	const news = lateNews(waiting(), passing, pass, at("07:44:00"), 5 * MINUTE);
	expect(news.map(({ branch, by }) => ({ branch, by }))).toEqual([{ branch: "verify/maj-1117", by: "s-8c1a810b" }]);
	expect(news[0]?.text).toContain("verify/maj-1117 attend encore : l'heure dite (vers ");
	// The instruction points at the line below it: "say this line" before it, an agent said the first sentence instead
	// (17/11/2026, replayed on the running Sonar).
	expect(news[0]?.text).toMatch(/la ligne suivante, telle quelle et entière, puis finis ton tour :\n\[Sonar · queue · waiting\] /);
	const line = news[0]?.text.split("\n").at(-1) ?? "";
	expect(saysQueueWaiting(line)).toBe(true);
	expect(line).toContain("place 2 sur 2, la passe complète de main (tous les tests) passe d'abord, fin prévue vers ");
	// Said once: the next watches are quiet until the new time passes.
	expect(lateNews(waiting(), passing, pass, at("07:45:00"), 5 * MINUTE)).toEqual([]);
	expect(saidOf("verify/maj-1117")).toEqual({ at: at("08:51:51") + 5.6 * MINUTE });
});

// On 18/11/2026, fix/cloud-create-eperm was queued at 03:14 during the first timed pass: "fin prévue inconnue", no time
// kept. The pass's length was known from 04:56, and the branch landed at 06:52 without its session hearing a time.
test("a branch queued with an unknown end hears its first time as soon as the queue knows it, then once per time said", () => {
	entry("fix/cloud-create-eperm");
	// No pass timed yet: still unknown, nothing new to say.
	expect(lateNews(waiting(), passing, { minutes: null, due: true }, at("07:30:00"), 5 * MINUTE)).toEqual([]);
	const pass = { minutes: 116.8, due: true };
	const news = lateNews(waiting(), passing, pass, at("07:31:00"), 5 * MINUTE);
	expect(news.map(({ branch, by }) => ({ branch, by }))).toEqual([{ branch: "fix/cloud-create-eperm", by: "s-8c1a810b" }]);
	expect(news[0]?.text).toContain("fix/cloud-create-eperm attend encore, et sa fin n'était pas connue.");
	expect(news[0]?.text).toMatch(/la ligne suivante, telle quelle et entière, puis finis ton tour :\n\[Sonar · queue · waiting\] /);
	const line = news[0]?.text.split("\n").at(-1) ?? "";
	expect(saysQueueWaiting(line)).toBe(true);
	expect(line).toMatch(/fin prévue vers \d{2}:\d{2}\.$/);
	// The time said is kept: quiet until it passes.
	expect(lateNews(waiting(), passing, pass, at("07:40:00"), 5 * MINUTE)).toEqual([]);
	expect(saidOf("fix/cloud-create-eperm")).toEqual({ at: Date.parse(since) + 116.8 * MINUTE + 5.6 * MINUTE });
});

// On 19/11/2026, round 1256 lasted 94 min (rounds take about 6). feat/extensions-contract, said "around 00:46", heard at
// 00:51 that its end was unknown; then at 01:26 and 02:01 that "the time said (around 01:21)" had passed, a time never
// said: the next reminder was kept as a time said. Its end was known from 02:15, when the full pass began; its session
// heard it at 02:36.
const night = (time: string) => Date.parse(`2026-11-19T${time}.000Z`);
test("an end said unknown is said again without a time, and the known one goes out at the first watch that knows it", () => {
	entry("feat/extensions-contract", "2026-11-19T00:46:00.000Z");
	const rounds = { ...passing, recent: [round(5.6), round(6.1), round(5.9)] };
	const long: QueueState = {
		...rounds,
		phase: "verify",
		batch: { round: 1256, since: "2026-11-19T00:25:00.000Z", phaseSince: "", branches: ["feat/other"], testing: [] },
	};
	const pass: QueueState = {
		...rounds,
		phase: "behind",
		batch: { round: 1257, since: "2026-11-19T02:15:00.000Z", phaseSince: "", branches: ["feat/other"], testing: [] },
	};
	const ahead = { minutes: 93, due: false };
	const told: { at: number; text: string }[] = [];
	const spoken = new Set([clock(new Date(night("00:46:00")))]);
	// The runner watches every 5 minutes; the first watch after the pass began is 02:16.
	for (let watch = night("00:46:00"); watch <= night("02:16:00"); watch += 5 * MINUTE) {
		for (const news of lateNews(waiting(), watch < night("02:15:00") ? long : pass, ahead, watch, 5 * MINUTE)) {
			const cited = news.text.match(/l'heure dite \(vers (\d{2}:\d{2})\)/)?.[1];
			if (cited) expect(spoken).toContain(cited);
			for (const time of news.text.match(/fin prévue vers (\d{2}:\d{2})/g) ?? []) spoken.add(time.slice(-5));
			told.push({ at: watch, text: news.text });
		}
	}
	expect(told.map((each) => each.at)).toEqual([night("00:51:00"), night("01:21:00"), night("01:51:00"), night("02:16:00")]);
	expect(told[0]?.text).toContain(`l'heure dite (vers ${clock(new Date(night("00:46:00")))}) est passée`);
	for (const reminder of told.slice(1, 3)) {
		expect(reminder.text).toContain("feat/extensions-contract attend encore, et sa fin reste inconnue.");
		expect(reminder.text).not.toMatch(/\d{2}:\d{2}/);
	}
	expect(told[3]?.text).toContain("feat/extensions-contract attend encore, et sa fin n'était pas connue.");
	expect(told[3]?.text).toMatch(/fin prévue vers \d{2}:\d{2}\.$/);
});

let repo = "";
const fresh = queueTemplate("sonar-late-", { "a.txt": "one\n", "docs/debt.md": "| Lint warnings | 0 |\n" });
const git = (args: string[]) => {
	const done = Bun.spawnSync(["git", ...args], { cwd: repo });
	if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
	return done.stdout.toString().trim();
};

beforeEach(() => {
	for (const each of waiting()) leave(each);
	rmSync(join(queueDir(), "passes.json"), { force: true });
	// The test files share one process and one data folder (bun test): the rounds another file timed would give the
	// branch a known end, said again at each watch.
	rmSync(join(queueDir(), "state.json"), { force: true });
	repo = fresh();
});

// The runner itself: a full pass under way, longer than the time said to the branch waiting behind it.
test("during a full pass longer than the time said, the runner tells the branch's session before it lands", async () => {
	const head = git(["rev-parse", "main"]);
	saveUncovered({ landings: [{ base: head, head, at: new Date().toISOString(), branches: [{ branch: "feat/github", head }] }], halted: null });
	git(["checkout", "-q", "-b", "verify/maj-1117", "main"]);
	writeFileSync(join(repo, "b.txt"), "b\n");
	git(["add", "-A"]);
	git(["commit", "-q", "-m", "verify/maj-1117: b.txt"]);
	git(["checkout", "-q", "main"]);
	enqueue("verify/maj-1117", "s-8c1a810b", new Date(Date.now() - MINUTE).toISOString());
	const told: { branch: string; text: string; by?: string }[] = [];
	const tell = async (branch: string, text: string, by?: string) => void told.push({ branch, text, ...(by ? { by } : {}) });
	const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };
	let passes = 0;
	const checks: Checks = {
		gate: async () => green,
		// The first pass lasts until the session heard, 5 s at most.
		full: async () => {
			const until = Date.now() + 5000;
			const first = passes++ === 0;
			while (first && !told.length && Date.now() < until) await Bun.sleep(20);
			return green;
		},
		again: async () => green,
	};
	process.env["SONAR_QUEUE_WATCH_MS"] = "50";
	try {
		// Two days ahead: the night's pass is due, and goes before the branch.
		await runQueue(repo, { checks, tell, now: () => new Date(Date.now() + 2 * 86_400_000), lateMs: 0 });
	} finally {
		delete process.env["SONAR_QUEUE_WATCH_MS"];
	}
	const late = told.filter((each) => each.text.includes("attend encore"));
	expect(late.map(({ branch, by }) => ({ branch, by }))).toEqual([{ branch: "verify/maj-1117", by: "s-8c1a810b" }]);
	expect(late[0]?.text).toContain("la passe complète de main (tous les tests) passe d'abord");
	// Heard before the landing.
	expect(told.findIndex((each) => each.text.includes("attend encore"))).toBeLessThan(told.findIndex((each) => each.text.includes("a fusionné")));
}, 60_000);

// On 22/11/2026, perf/lighter-page-start was queued "around 17:54"; at 20:30 the runner said "around 22:04". The queue
// halted at 21:45, every session heard it stop, and `bun run queue` started a new runner at 21:52. At 21:53 its session
// heard "the time said (around 17:54) passed", a time said hours before, not the last one it heard.
const day = (hours: number, minutes: number) => new Date(2026, 10, 22, hours, minutes).getTime();
const idle: QueueState = { ...passing, phase: "idle", batch: null, recent: [round(5), round(5), round(5)] };
const queued = () => enqueue("perf/lighter-page-start", "s-8c1a810b", new Date(day(17, 54)).toISOString());
// The first runner: past 17:54, with a full pass of 89 minutes ahead, it says "around 22:04".
function firstRunner(): void {
	const news = lateNews(waiting(), idle, { minutes: 89, due: true }, day(20, 30), 5 * MINUTE);
	expect(news[0]?.text).toContain(`l'heure dite (vers ${clock(new Date(day(17, 54)))}) est passée`);
	expect(news[0]?.text).toContain(`fin prévue vers ${clock(new Date(day(22, 4)))}.`);
}
const green: Verdict = { green: true, red: [], quick: false, debt: [], output: "" };
const greenChecks: Checks = { gate: async () => green, full: async () => green, again: async () => green };

test("after a halt, a new runner tells the end it knows as news, never a time said before the halt", async () => {
	queued();
	firstRunner();
	// The halt: main as it is, the runner stops at once.
	saveUncovered({ landings: [], halted: { at: git(["rev-parse", "main"]), why: "red on main" } });
	await runQueue(repo, { checks: greenChecks, tell: async () => {}, now: () => new Date(day(21, 45)) });
	saveUncovered({ landings: [], halted: null });
	// A new runner at 21:53, reading the branch's file again, the end known: around 21:58.
	const news = lateNews(waiting(), idle, { minutes: 89, due: false }, day(21, 53), 5 * MINUTE);
	expect(news).toHaveLength(1);
	expect(news[0]?.text).not.toContain(clock(new Date(day(17, 54))));
	expect(news[0]?.text).toContain("perf/lighter-page-start attend encore, et sa fin n'était pas connue.");
	expect(news[0]?.text).toContain(`fin prévue vers ${clock(new Date(day(21, 58)))}.`);
}, 30_000);

test("a new runner without a halt keeps the time said last: quiet until it passes", () => {
	queued();
	firstRunner();
	expect(lateNews(waiting(), idle, { minutes: 89, due: false }, day(21, 53), 5 * MINUTE)).toEqual([]);
});
