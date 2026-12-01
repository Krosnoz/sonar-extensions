// The queue stops a round of tests that falls silent, not one that is slow (15/11/2026: two rounds cut at 90 minutes,
// 725 then 817 files of 832 done, and the queue stopped). The durations are in milliseconds here: the limits are settings of `limited`.

import { expect, test } from "bun:test";
import { limited } from "../src/engine/checks";

const check = (body: string) => Bun.spawn(["bun", "-e", body], { stdout: "pipe", stderr: "pipe" });
const ended = (name: string) => `console.log("✓ ${name} · 1.0 s");`;

test("a round that keeps ending files outlives the silence limit and the old total", async () => {
	// Six files, 300 ms apart: 1.8 s in all, with a silence limit of 1 s.
	const steady = `for (let i = 0; i < 6; i++) { await Bun.sleep(300); ${ended("tests/a.test.ts")} }`;
	const result = await limited(check(steady), { total: 60_000, silence: 1000 });
	expect(result.ok).toBe(true);
	expect(result.output.match(/✓/g)?.length).toBe(6);
}, 30_000);

test("a failed file or a file run again counts as progress", async () => {
	const marks = `for (const mark of ["…", "~", "✗"]) { await Bun.sleep(600); console.log(mark + " tests/a.test.ts · 2.0 s"); }`;
	expect((await limited(check(marks), { total: 60_000, silence: 1000 })).ok).toBe(true);
}, 30_000);

test("a round that prints but ends no file is stopped at the silence limit", async () => {
	// Prints often (the page's "bench reset" lines are no file): the silence is read on the files only.
	const chatty = `${ended("tests/a.test.ts")} setInterval(() => console.log("  bench reset 3 ms"), 100);`;
	const started = performance.now();
	const result = await limited(check(chatty), { total: 60_000, silence: 1000 });
	expect(result.ok).toBe(false);
	expect(performance.now() - started).toBeLessThan(30_000);
}, 40_000);

test("a round silent from the start is stopped at the silence limit", async () => {
	expect((await limited(check("setInterval(() => {}, 1000);"), { total: 60_000, silence: 1000 })).ok).toBe(false);
}, 30_000);

test("the total limit stops a round that ends files for ever", async () => {
	const endless = `setInterval(() => { ${ended("tests/a.test.ts")} }, 100);`;
	expect((await limited(check(endless), { total: 1500, silence: 1000 })).ok).toBe(false);
}, 30_000);
