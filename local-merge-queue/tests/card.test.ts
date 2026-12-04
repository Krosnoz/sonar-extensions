// The card (extension.json) as Sonar reads it: accepted by the contract, with what it asks for, its words in English
// and in French. And the server entry as Sonar starts it: it fills the port, and gives the agents its one tool.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { localized, readManifest, SUMMARY_MOST } from "@sonar/extension";
import { fakeServer } from "@sonar/extension/testing";
import { start } from "../src/server";

const card = JSON.parse(readFileSync(new URL("../extension.json", import.meta.url), "utf8"));

const manifest = () => {
	const reading = readManifest(card);
	if ("refusal" in reading) throw new Error(JSON.stringify(reading.refusal));
	return reading.manifest;
};

test("the card is accepted: the port mergeQueue, no key, no address called, nothing read, paid nor measured", () => {
	const { id, name, version, contract, server, icon, keys, calls, provides, paid, reads, page } = manifest();
	expect({ id, name, version, contract, server, icon, keys, calls, provides, paid, reads, page }).toEqual({
		id: "local-merge-queue",
		name: "Merge queue",
		version: "0.1.2",
		contract: 1,
		server: "server.js",
		icon: "icon.svg",
		keys: undefined,
		calls: undefined,
		provides: ["mergeQueue"],
		paid: undefined,
		reads: undefined,
		page: undefined,
	});
});

test("in both languages: its own words, a summary of 200 characters at most", () => {
	for (const language of ["en", "fr"]) expect(localized(manifest(), language).summary?.length).toBeLessThanOrEqual(SUMMARY_MOST);
	const { name, summary, description } = localized(manifest(), "fr");
	expect(name).toBe("File de fusion");
	expect(summary).toBe("Fusionne ensemble les branches de tes agents, vérifiées sur main");
	expect(description).toStartWith("Une file de fusion sur ce PC, pour un dépôt");
});

test("started as Sonar starts it: the port is filled under its name, and the agents get the tool queue", async () => {
	const bench = fakeServer({ card });
	await bench.start(start);
	expect(bench.mergeQueue()?.name).toBe("Merge queue");
	expect(bench.tools()).toEqual([{ name: "local-merge-queue_queue", readOnly: false }]);
});
