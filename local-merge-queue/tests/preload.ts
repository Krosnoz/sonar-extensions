// Loaded before the test files (../bunfig.toml): the queue's data folder and Sonar's home are temporary folders of
// their own, so that no test reads nor writes the machine's. French messages, as Sonar's own tests have them.

import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restoreSettings } from "./settings";

// The temporary folder under the name the disk gives it, as git lists a repository made there: Windows may hand it
// under a short name (RUNNER~1) and macOS through a link (/var for /private/var), and a test that compares its own
// path with git's then finds two folders.
const real = realpathSync.native(tmpdir());
for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = real;

const folder = (prefix: string) => mkdtempSync(join(tmpdir(), prefix)).replaceAll("\\", "/");

// The git the queue starts reads the tests' repositories alone: a rule of the machine's own git settings (a hook, a
// signature) would change what it does. Git takes "/dev/null" on Windows too.
Object.assign(process.env, {
	SONAR_QUEUE_DATA: folder("merge-queue-data-"),
	SONAR_HOME: folder("merge-queue-sonar-"),
	SONAR_LANGUAGE: "fr",
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_CONFIG_NOSYSTEM: "1",
});
for (const name of ["SONAR_PORT", "SONAR_QUEUE_WATCH_MS", "SONAR_QUEUE_LANDED"]) delete process.env[name];

restoreSettings();
