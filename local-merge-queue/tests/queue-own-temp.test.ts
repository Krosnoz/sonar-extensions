// The runner outlives the session that starts it: it leaves that session's temporary folder for the system's.

import { expect, test } from "bun:test";
import { leaveSessionTemp } from "../src/engine/own-temp";

const home = "D:/people/someone";

test("started from a session, the runner takes the system's temporary folder on Windows", () => {
	const env: Record<string, string | undefined> = {
		TEMP: "D:\\people\\someone\\.sonar\\tmp\\s-1234",
		TMP: "D:\\people\\someone\\.sonar\\tmp\\s-1234",
		TMPDIR: "D:\\people\\someone\\.sonar\\tmp\\s-1234",
		LOCALAPPDATA: "D:\\people\\someone\\AppData\\Local",
	};
	leaveSessionTemp(env, home, "win32");
	expect(env).toEqual({ TEMP: "D:\\people\\someone\\AppData\\Local\\Temp", TMP: "D:\\people\\someone\\AppData\\Local\\Temp", LOCALAPPDATA: env["LOCALAPPDATA"] });
});

test("started from a session, the runner takes the system's default on Linux and macOS", () => {
	const env: Record<string, string | undefined> = { TMPDIR: "/home/someone/.sonar/tmp/s-1234", PATH: "/usr/bin" };
	leaveSessionTemp(env, "/home/someone", "linux");
	expect(env).toEqual({ PATH: "/usr/bin" });
});

test("Sonar's home set elsewhere (SONAR_HOME): the session's folder is found there", () => {
	const env: Record<string, string | undefined> = { SONAR_HOME: "/srv/sonar", TMPDIR: "/srv/sonar/tmp/s-1234" };
	leaveSessionTemp(env, "/home/someone", "linux");
	expect(env).toEqual({ SONAR_HOME: "/srv/sonar" });
});

test("started outside a session, the runner keeps its temporary folder", () => {
	const env: Record<string, string | undefined> = { TEMP: "D:\\Temp", TMP: "D:\\Temp" };
	leaveSessionTemp(env, home, "win32");
	expect(env).toEqual({ TEMP: "D:\\Temp", TMP: "D:\\Temp" });
});
