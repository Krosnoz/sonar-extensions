// A merge queue's check with a total limit only (the packages, the debt: 45 min), at work when the user puts the PC to
// sleep (src/engine/checks.ts#limited). Sonar's sleep suspends the descendants of the queue's runner, never the runner
// itself: its total timer goes on. A check that needs less than its total limit awake must not be stopped because the PC
// slept longer than that limit. This test plays the runner: `limited` runs the check, then the sleep (its file written
// in Sonar's home, and a worker that stands still while that file is there), as ./queue-silence-asleep.test.ts. The
// check needs about 1 s awake, its total limit is 3 s, and the PC sleeps 4 s, then wakes.

import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { limited } from "../src/engine/checks";
import { queueSettings } from "../src/engine/settings";
import { sonarPaths } from "../src/lib/sonar-home";

const asleep = sonarPaths(queueSettings().home).asleep;
const ended = (name: string) => `console.log("✓ ${name} · 1.0 s");`;
// The worker stands still while the PC sleeps.
const still = `while (require("node:fs").existsSync(${JSON.stringify(asleep)})) await Bun.sleep(50);`;

test("a check with a total limit only, suspended by the PC's sleep longer than that limit, is not stopped", async () => {
	// A check of about 1 s awake, with a total limit of 3 s: only the sleep (4 s) makes it pass that limit.
	const quick = `for (let i = 0; i < 10; i++) { await Bun.sleep(100); ${still} ${ended("tests/a.test.ts")} }`;
	const parent = `const w = Bun.spawn(["bun", "-e", ${JSON.stringify(quick)}], { stdout: "inherit", stderr: "inherit" }); process.exit(await w.exited);`;
	mkdirSync(dirname(asleep), { recursive: true });
	writeFileSync(asleep, JSON.stringify({ since: Date.now(), turns: 0, suspended: [] }));
	const child = Bun.spawn(["bun", "-e", parent], { stdout: "pipe", stderr: "pipe" });
	const run = limited(child, { total: 3000 });
	// Asleep 4 s: the absence of a stop is all there is to wait for, so the sleep's length is a fixed time.
	const stoppedAsleep = await Promise.race([run.then(() => true), Bun.sleep(4000).then(() => false)]);
	rmSync(asleep, { force: true });
	const result = await run;
	expect({ stoppedAsleep, ok: result.ok }).toEqual({ stoppedAsleep: false, ok: true });
}, 60_000);
