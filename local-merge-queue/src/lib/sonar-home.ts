// The paths of Sonar's home the merge queue reads (from Sonar's packages/home/src/sonar-home.ts and manifest.ts, the
// rule of SONAR_HOME and these few entries alone): the extension runs beside Sonar, which writes these files. The
// queue's own files are in its data folder (../engine/settings.ts).

import { homedir } from "node:os";

// Sonar's folder: SONAR_HOME when set, else ~/.sonar.
export const sonarHomeDir = (): string => process.env["SONAR_HOME"] || `${homedir()}/.sonar`;

// asleep: Sonar's server writes it while the PC sleeps (the runner waits for the wake). projects: the projects Sonar
// knows, by name and folder. projectSettings: a folder of one settings file per project (`merge.machine`).
// sessionTemp: each session's temporary folder, emptied when it closes (../engine/own-temp.ts). localToken: the token
// Sonar's server asks of a program of this PC, which Sonar writes for the user alone (../engine/notify.ts sends it).
export const sonarPaths = (home: string) => ({
	asleep: `${home}/asleep.json`,
	localToken: `${home}/local-token`,
	projects: `${home}/projects.json`,
	projectSettings: `${home}/projects`,
	sessionTemp: `${home}/tmp`,
});

// The public routes of Sonar's server the queue calls (../engine/notify.ts), on this PC at `port`.
export const sonarRoutes = (port: number) => {
	const base = `http://127.0.0.1:${port}`;
	return { sessions: `${base}/api/sessions`, sessionInfo: `${base}/api/session-info`, branchNews: `${base}/api/branch-news` };
};
