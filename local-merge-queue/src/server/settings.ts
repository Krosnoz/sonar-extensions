// The extension's settings (extensions.local-merge-queue of Sonar's config.json), copied when Sonar starts to
// settings.json of its data folder: the queue's program runs apart from Sonar, without its API, and reads that file at
// each use (../engine/settings.ts). Settings the queue refuses leave the former file in place, and the log says why.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ServerApi } from "@sonar/extension";
import { Option, Schema } from "effect";
import { QueueSettings } from "../engine/settings";
import { readOrEmptyApart, writeAside } from "../lib/tools/fs-atomic";

const settingsFile = (dataDir: string) => join(dataDir, "settings.json");
const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(QueueSettings));

// What the queue reads now: the file written last, none when it is missing or unreadable.
export const savedSettings = async (dataDir: string): Promise<QueueSettings> =>
	Option.getOrElse(decodeFile(await readOrEmptyApart(settingsFile(dataDir))), () => ({}));

// A setting the queue does not know is refused too: a name mistyped would otherwise be dropped without a word.
export async function writeQueueSettings(api: ServerApi): Promise<void> {
	const given = (await api.settings.read()) ?? {};
	let settings: QueueSettings;
	try {
		settings = Schema.decodeUnknownSync(QueueSettings)(given, { onExcessProperty: "error", errors: "all" });
	} catch (error) {
		api.log(`Settings refused, the queue keeps the former ones: ${error instanceof Error ? error.message : String(error)}`);
		return;
	}
	mkdirSync(api.dataDir, { recursive: true });
	writeAside(settingsFile(api.dataDir), JSON.stringify({ language: api.language(), ...settings }, null, "\t"));
}
