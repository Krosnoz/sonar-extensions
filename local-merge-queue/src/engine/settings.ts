// The queue's settings: settings.json in the extension's data folder, which the extension's server writes, read at each
// use. The data folder is given by `--data <folder>` (../queue.ts sets SONAR_QUEUE_DATA from it, and the runner it
// starts inherits it), else <Sonar's home>/extension-data/local-merge-queue. A file missing or unreadable gives the
// defaults; the queue refuses to run without a repository and its commands (missingSettings).

import { Option, Schema } from "effect";
import { guardPatternsOf } from "../lib/config/user-merge-queue";
import { type Language, systemLanguage } from "../lib/config/language";
import { serverPort } from "../lib/config/server-port";
import { sonarHomeDir } from "../lib/sonar-home";
import { readOrEmpty } from "../lib/tools/fs-atomic";

// A command as its words, `{base}` standing for the base branch's commit the gate compares with, `{files}` for the
// files to check again, `{main}` for the repository's main folder: the check that judges a branch is main's, never the
// branch's own.
const Command = Schema.Array(Schema.String);
const words = Schema.optionalKey(Command);
const text = Schema.optionalKey(Schema.String);

export const QueueSettings = Schema.Struct({
	repo: text,
	folder: text,
	install: words,
	gate: words,
	full: words,
	again: words,
	fullAt: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/))),
	tests: words,
	guarded: words,
	debtReport: text,
	debtCommit: Schema.optionalKey(Schema.Boolean),
	// The command after a landing: `needs`, the worktree's file without which it is skipped; `stopAfterMs`, its time.
	landed: Schema.optionalKey(Schema.Struct({ run: Command, needs: text, stopAfterMs: Schema.optionalKey(Schema.Number) })),
	missed: text,
	debt: words,
	debtMeasures: words,
	quickAgain: words,
	env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
	checkLock: text,
	checkProgress: text,
	language: Schema.optionalKey(Schema.Literals(["fr", "en"])),
	port: Schema.optionalKey(Schema.Number),
	home: text,
	// How the messages name the command that puts a branch back in the queue, the full check and the quick tests
	// (./i18n-messages.ts): each repository runs its own.
	says: Schema.optionalKey(Schema.Struct({ queue: text, check: text, quickCheck: text })),
});
export type QueueSettings = typeof QueueSettings.Type;

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(QueueSettings));

// The extension's data folder: settings.json, and the queue's folder by default.
const defaultData = () => `${sonarHomeDir()}/extension-data/local-merge-queue`;
export const queueData = (): string => process.env["SONAR_QUEUE_DATA"] || defaultData();

const saved = (): QueueSettings | undefined => Option.getOrUndefined(decode(readOrEmpty(`${queueData()}/settings.json`)));

// The language the queue tells the sessions in: the settings', else the system's.
export const queueLanguage = (): Language => saved()?.language ?? systemLanguage();

export function queueSettings() {
	const given = saved();
	const folder = given?.folder ?? `${queueData()}/queue`;
	return {
		repo: given?.repo ?? "",
		folder,
		install: given?.install ?? ["bun", "install", "--frozen-lockfile"],
		gate: given?.gate ?? [],
		full: given?.full ?? [],
		fullAt: given?.fullAt ?? "03:00",
		again: given?.again ?? [],
		guard: guardPatternsOf(given),
		debtReport: given?.debtReport,
		debtCommit: given?.debtCommit ?? false,
		landed: given?.landed && { run: given.landed.run, needs: given.landed.needs, stopAfterMs: given.landed.stopAfterMs ?? 120_000 },
		missed: given?.missed ?? `${folder}/missed.json`,
		debt: given?.debt,
		debtMeasures: given?.debtMeasures,
		quickAgain: given?.quickAgain,
		env: given?.env ?? {},
		checkLock: given?.checkLock,
		checkProgress: given?.checkProgress,
		port: given?.port ?? Number(serverPort()),
		home: given?.home ?? sonarHomeDir(),
	};
}

// Why the queue cannot run with these settings, "" when it can: it lands on no repository by default, and runs no
// check of its own. The user writes them in the extension's settings, which its server copies to settings.json when
// Sonar starts (../server/settings.ts): settings.json itself is written over.
const WHERE = "in the extension's settings (extensions.local-merge-queue of Sonar's config.json), taken at Sonar's next start";
export function missingSettings(settings = queueSettings()): string {
	if (!settings.repo) return `No repository set for the merge queue: write "repo" ${WHERE}.`;
	const unset = (["gate", "full", "again"] as const).filter((name) => !settings[name].length);
	return unset.length ? `No ${unset.join(", ")} command set for the merge queue: write them ${WHERE}.` : "";
}

// How the messages name the command that puts a branch back in the queue, the full check and the quick tests: the
// setting `says`, else the command that runs now (with its data folder when it is not the default one), the setting
// `full`, and no name. Forward slashes: every shell reads them, Windows' too.
export function queueSays(): { queue: string; check: string; quickCheck: string } {
	const says = saved()?.says;
	const data = queueData();
	const slashed = (path: string) => path.replaceAll("\\", "/");
	return {
		queue: says?.queue ?? `bun "${slashed(Bun.main)}"${data === defaultData() ? "" : ` --data "${slashed(data)}"`}`,
		check: says?.check ?? queueSettings().full.join(" "),
		quickCheck: says?.quickCheck ?? "",
	};
}
