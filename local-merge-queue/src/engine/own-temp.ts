// From Sonar's tools/queue/own-temp.ts. The runner outlives the session that starts it. Sonar gives each session a
// temporary folder of its own, under its home, and empties it when the session closes: a runner that kept it would
// write its tests' files there, then lose them under its feet. It takes the system's temporary folder instead.

import { homedir } from "node:os";
import { win32 } from "node:path";
import { insideOf } from "../lib/processes/paths";
import { sonarPaths } from "../lib/sonar-home";

const KEYS = ["TEMP", "TMP", "TMPDIR"] as const;

export function leaveSessionTemp(env: Record<string, string | undefined> = process.env, home = homedir(), platform = process.platform): void {
	const sessions = sonarPaths(env["SONAR_HOME"] || `${home}/.sonar`).sessionTemp;
	if (!KEYS.some((key) => env[key] && insideOf(env[key], sessions))) return;
	for (const key of KEYS) delete env[key];
	// Windows gives each user this folder; elsewhere, without TMPDIR, the system's default (/tmp).
	if (platform === "win32") env["TEMP"] = env["TMP"] = win32.join(env["LOCALAPPDATA"] ?? win32.join(home, "AppData", "Local"), "Temp");
}
