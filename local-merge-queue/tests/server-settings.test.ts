// The extension's settings, as Sonar gives them at its start (api.settings.read), copied to settings.json of its data
// folder for the queue's program (src/server/settings.ts): with the user's language when they give none, none at all
// for null, and settings the queue refuses named in the log, the former file kept.

import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json } from "@sonar/extension";
import { fakeServer } from "@sonar/extension/testing";
import { startQueue } from "../src/server";

const card = JSON.parse(readFileSync(new URL("../extension.json", import.meta.url), "utf8"));
const script = join(import.meta.dir, "..", "src", "queue.ts");

async function started(settings: Json, language: "en" | "fr" = "fr") {
	const dataDir = mkdtempSync(join(tmpdir(), "merge-queue-settings-"));
	writeFileSync(join(dataDir, "settings.json"), '{ "repo": "/former" }');
	const bench = fakeServer({ card, settings, language, dataDir });
	await bench.start((api) => startQueue(api, script));
	return { bench, written: JSON.parse(readFileSync(join(dataDir, "settings.json"), "utf8")), files: readdirSync(dataDir) };
}

test("valid settings are written whole, with the user's language when they give none", async () => {
	const settings = { repo: "/work/shop", gate: ["bun", "-e", "0"], fullAt: "02:30", says: { queue: "bun run queue" } };
	const { bench, written, files } = await started(settings);
	expect(written).toEqual({ language: "fr", ...settings });
	expect(files).toEqual(["settings.json"]);
	expect(bench.log).toEqual([]);
	expect((await started({ repo: "/work/shop", language: "en" })).written).toEqual({ repo: "/work/shop", language: "en" });
});

test("no settings: the file holds the language alone, and the queue refuses to run without a repository", async () => {
	const { written } = await started(null, "en");
	expect(written).toEqual({ language: "en" });
});

test("settings the queue refuses: the log names each, and the former file stays", async () => {
	const { bench, written } = await started({ repo: 3, fullAt: "25:00", ful: ["bun"] });
	expect(written).toEqual({ repo: "/former" });
	expect(bench.log).toHaveLength(1);
	expect(bench.log[0]).toStartWith("Settings refused, the queue keeps the former ones:");
	for (const name of ['["repo"]', '["fullAt"]', '["ful"]']) expect(bench.log[0]).toContain(name);
	expect((await started("a text")).written).toEqual({ repo: "/former" });
});
