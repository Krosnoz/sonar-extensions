// The queue's settings in the tests: settings.json in the data folder the preload made (./preload.ts). Each test file
// that writes its own gives back these, as it found them.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { queueData } from "../src/engine/settings";

// The queue's defaults, with a debt report at docs/debt.md, as Sonar's own repository has it: most tests land with one.
export const BASE = { debtReport: "docs/debt.md" };

export function writeSettings(settings: object): void {
	mkdirSync(queueData(), { recursive: true });
	writeFileSync(join(queueData(), "settings.json"), JSON.stringify(settings));
}

export const restoreSettings = (): void => writeSettings(BASE);
