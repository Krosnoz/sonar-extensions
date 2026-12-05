// A project whose merges run on a linked computer (`merge.machine`, src/engine/elsewhere.ts): `bun queue.js <branch>`
// refuses its branch on this PC, and says to announce it again after the user's yes. On 16/11/2026 a branch put in the
// queue by hand started this PC's queue again, after the project's queue had moved to another computer.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { machineOf } from "../src/engine/elsewhere";
import { refusal } from "../src/engine/refusal";

const home = mkdtempSync(join(tmpdir(), "sonar-elsewhere-")).replaceAll("\\", "/");
const repo = `${home}/shop`;
const settings = (merge: object) => {
	mkdirSync(`${home}/.sonar/projects`, { recursive: true });
	writeFileSync(`${home}/.sonar/projects.json`, JSON.stringify([{ name: "shop", folder: repo }]));
	writeFileSync(`${home}/.sonar/projects/shop.json`, JSON.stringify({ language: "fr", merge }));
};

// Sonar's home, whose project files Sonar writes.
const sonar = `${home}/.sonar`;

test("the computer a project's merges run on is read from its settings; none, or another repository, is here", () => {
	expect(machineOf(repo, sonar)).toBe("");
	settings({ command: ["{bun}", "run", "queue", "{branch}"] });
	expect(machineOf(repo, sonar)).toBe("");
	settings({ command: ["{bun}", "run", "queue", "{branch}"], machine: "Workshop" });
	expect(machineOf(repo, sonar)).toBe("Workshop");
	expect(machineOf(`${home}/other`, sonar)).toBe("");
});

test("the queue's command refuses a branch of a project whose merges run on a linked computer, and says how to send it", () => {
	settings({ command: ["{bun}", "run", "queue", "{branch}"], machine: "Workshop" });
	const why = refusal(repo, "feat/x", sonar);
	expect(why).toContain("run on Workshop");
	expect(why).toContain("announce_merge");
});
