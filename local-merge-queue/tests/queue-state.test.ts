// What the merge queue's runner says of itself, for the machine view (tools/queue/state.ts): ~/.sonar/queue/state.json,
// written whole, read back by its schema, its rounds kept from one runner to the next.

import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { QueueState } from "../src/lib/machine-files";
import { Schema } from "effect";
import { queueState } from "../src/engine/state";

const read = (file: string) => Schema.decodeUnknownSync(QueueState)(JSON.parse(readFileSync(file, "utf8")));

test("the runner's state is written whole, read back by its schema, and keeps its rounds across restarts", () => {
	const file = join(mkdtempSync(join(tmpdir(), "sonar-state-")), "queue", "state.json");
	const state = queueState(file);
	state.started("D:/sonar");
	state.waiting([{ branch: "feat/b", at: "2026-10-06T08:00:00.000Z", file: "" }]);
	state.step("build", ["feat/a", "feat/b"]);
	state.step("verify", ["feat/b"]);
	state.step("halving", ["feat/b"]);
	expect(read(file)).toMatchObject({ phase: "halving", runner: { pid: process.pid }, batch: { round: 1, branches: ["feat/b"], testing: ["feat/b"] } });
	expect(read(file).waiting).toEqual([{ branch: "feat/b", at: "2026-10-06T08:00:00.000Z" }]);
	state.ended({ landed: [], setAside: ["feat/a", "feat/b"], unsettled: "" }, 1.5);
	expect(read(file)).toMatchObject({ phase: "idle", batch: null });
	expect(read(file).recent).toEqual([
		expect.objectContaining({
			round: 1,
			minutes: 1.5,
			setAside: [
				{ branch: "feat/a", why: "conflict" },
				{ branch: "feat/b", why: "culprit" },
			],
			unsettled: "",
		}),
	]);
	// A runner started again goes on counting.
	const next = queueState(file);
	next.started("D:/sonar");
	next.step("build", ["feat/c"]);
	next.ended({ landed: ["feat/c"], setAside: [], unsettled: "" }, 2);
	next.stopped();
	expect(read(file)).toMatchObject({ phase: "stopped", runner: null });
	expect(read(file).recent.map((each) => each.round)).toEqual([1, 2]);
	expect(readdirSync(dirname(file)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
});

test("only the last 20 rounds are kept, the latest last", () => {
	const file = join(mkdtempSync(join(tmpdir(), "sonar-state-")), "state.json");
	const state = queueState(file);
	for (let count = 0; count < 25; count++) state.ended({ landed: [], setAside: [], unsettled: "main moved" }, 0);
	expect(read(file).recent.map((each) => each.round)).toEqual(Array.from({ length: 20 }, (_, index) => index + 6));
});

test("an unreadable state file is started anew", () => {
	const file = join(mkdtempSync(join(tmpdir(), "sonar-state-")), "state.json");
	writeFileSync(file, "{ half");
	queueState(file).stopped();
	expect(read(file).recent).toEqual([]);
});

// How Sonar's machine view shows these phases (its apps/server/src/machine/merge-lane.ts) is Sonar's own test: here,
// the phases the file holds.
test("the full pass behind the landings is written as its phases", () => {
	const file = join(mkdtempSync(join(tmpdir(), "sonar-state-")), "state.json");
	const state = queueState(file);
	state.started("D:/sonar");
	for (const phase of ["behind", "behind-again", "behind-halving", "withdraw"] as const) {
		state.step(phase, phase === "behind-halving" ? ["feat/a"] : ["feat/a", "feat/b"]);
		expect(read(file).phase).toBe(phase);
		expect(read(file).batch).toMatchObject(phase === "behind-halving" ? { testing: ["feat/a"] } : { branches: ["feat/a", "feat/b"], testing: [] });
	}
	expect(read(file).batch).toMatchObject({ branches: ["feat/a", "feat/b"], testing: [] });
	// It is not a round: the rounds' times stay those of the rounds.
	state.idle();
	expect(read(file)).toMatchObject({ phase: "idle", batch: null, recent: [] });
});
