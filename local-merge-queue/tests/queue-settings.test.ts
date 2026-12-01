// The merge queue's settings (src/engine/settings.ts): settings.json in the extension's data folder. Without it, no
// repository and no check, <data>/queue, bun's install and the full pass at 03:00; with it, the folder, the repository
// and the commands given. The runner writes the repository it lands on in its state (src/engine/state.ts).

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GUARD_DEFAULTS } from "../src/lib/config/user-merge-queue";
import { queueDir } from "../src/engine/entries";
import { queueData, queueSettings } from "../src/engine/settings";
import { queueState } from "../src/engine/state";
import { restoreSettings, writeSettings } from "./settings";

afterEach(restoreSettings);

test("without settings: no repository nor check, <data>/queue, bun's install and the full pass at 03:00", () => {
	rmSync(join(queueData(), "settings.json"), { force: true });
	expect(queueSettings()).toEqual({
		repo: "",
		folder: `${queueData()}/queue`,
		install: ["bun", "install", "--frozen-lockfile"],
		gate: [],
		full: [],
		fullAt: "03:00",
		again: [],
		guard: { tests: GUARD_DEFAULTS.tests, guarded: GUARD_DEFAULTS.guarded },
		debtReport: undefined,
		debtCommit: false,
		landed: undefined,
		missed: `${queueData()}/queue/missed.json`,
		debt: undefined,
		debtMeasures: undefined,
		quickAgain: undefined,
		env: {},
		checkLock: undefined,
		checkProgress: undefined,
		port: 4848,
		// The tests' Sonar home (./preload.ts).
		home: process.env["SONAR_HOME"] ?? "",
	});
});

test("with settings: the folder, the repository and the commands given, the others as before; no debt report unless set", () => {
	const folder = join(mkdtempSync(join(tmpdir(), "merge-queue-elsewhere-")), "queue");
	writeSettings({ repo: "D:/other", folder, gate: ["npm", "test", "--", "{base}"] });
	expect(queueSettings()).toMatchObject({ repo: "D:/other", folder, gate: ["npm", "test", "--", "{base}"], full: [] });
	expect(queueSettings().debtReport).toBeUndefined();
	expect(queueSettings().debtCommit).toBe(false);
	expect(queueDir()).toBe(folder);
	queueState().started("D:/other");
	expect(JSON.parse(readFileSync(join(folder, "state.json"), "utf8"))).toMatchObject({ repo: "D:/other", phase: "idle" });
	writeSettings({ repo: "D:/other", debtReport: "quality/debt.md" });
	expect(queueSettings()).toMatchObject({ debtReport: "quality/debt.md", debtCommit: false });
});
