// A merge queue's check at work when the user puts the PC to sleep (src/engine/checks.ts#limited). Sonar's sleep
// suspends the descendants of the queue's runner and of the full check, never the runner itself: its silence timer goes
// on. A check silent while the PC sleeps is not stuck: the wake resumes it, and it must not be stopped meanwhile. This
// test plays the runner: `limited` runs the check, then the sleep (its file written in Sonar's home, and a worker that
// stands still while that file is there, as a suspended one does), with a silence limit of 1 s, as
// ./queue-silence.test.ts. The PC sleeps 4 s, then wakes.

import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { limited } from "../src/engine/checks";
import { queueSettings } from "../src/engine/settings";
import { sonarPaths } from "../src/lib/sonar-home";

const asleep = sonarPaths(queueSettings().home).asleep;
const sleep = () => {
	mkdirSync(dirname(asleep), { recursive: true });
	writeFileSync(asleep, JSON.stringify({ since: Date.now(), turns: 0, suspended: [] }));
};
const wake = () => rmSync(asleep, { force: true });

const ended = (name: string) => `console.log("✓ ${name} · 1.0 s");`;
// The worker stands still while the PC sleeps.
const still = `while (require("node:fs").existsSync(${JSON.stringify(asleep)})) await Bun.sleep(50);`;
// The full check: a worker that ends a file every 200 ms, 15 times, its output the check's own.
const worker = `for (let i = 0; i < 15; i++) { await Bun.sleep(200); ${still} ${ended("tests/a.test.ts")} }`;
const verify = `const w = Bun.spawn(["bun", "-e", ${JSON.stringify(worker)}], { stdout: "inherit", stderr: "inherit" }); process.exit(await w.exited);`;

test("a merge check suspended by the PC's sleep longer than the silence limit is not stopped: the wake resumes it", async () => {
	sleep();
	const child = Bun.spawn(["bun", "-e", verify], { stdout: "pipe", stderr: "pipe" });
	const run = limited(child, { total: 120_000, silence: 1000 });
	// Asleep 4.5 s, more than four times the silence limit: the time asleep does not count, and the worker ends a file
	// every 200 ms once awake, well inside the limit.
	const stoppedAsleep = await Promise.race([run.then(() => true), Bun.sleep(4500).then(() => false)]);
	wake();
	const result = await run;
	expect({ stoppedAsleep, ok: result.ok }).toEqual({ stoppedAsleep: false, ok: true });
}, 60_000);

// Asleep, then awake: a check stuck after the wake is still stopped by its silence, the sleep only held the limit off.
test("a check silent after the wake is stopped by its silence", async () => {
	sleep();
	const stuck = Bun.spawn(["bun", "-e", "await Bun.sleep(60_000)"], { stdout: "pipe", stderr: "pipe" });
	const run = limited(stuck, { total: 120_000, silence: 1000 });
	const stoppedAsleep = await Promise.race([run.then(() => true), Bun.sleep(2500).then(() => false)]);
	wake();
	expect({ stoppedAsleep, ok: (await run).ok }).toEqual({ stoppedAsleep: false, ok: false });
}, 60_000);

// The wake comes 7.5 s into a silence limit of 4 s: a timer armed again at 4 s, while the PC slept, would fall 0.5 s
// after the wake. The check gets its whole silence awake, less one reading of the sleep file (250 ms). Stopping the
// check takes up to a second more, which the wait counts too: the two cases are 3 s apart.
test("a check woken late in a silence delay still gets a whole silence awake", async () => {
	sleep();
	const stuck = Bun.spawn(["bun", "-e", "await Bun.sleep(60_000)"], { stdout: "pipe", stderr: "pipe" });
	const run = limited(stuck, { total: 120_000, silence: 4000 });
	// The sleep's length is the case itself, so a fixed time.
	await Bun.sleep(7500);
	wake();
	const woken = Date.now();
	expect((await run).ok).toBe(false);
	expect(Date.now() - woken).toBeGreaterThanOrEqual(3000);
}, 60_000);
