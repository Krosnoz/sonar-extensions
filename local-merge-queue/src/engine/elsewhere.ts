// The linked computer a project of this repository runs its merge command on (`merge.machine`, set in Sonar's Fusion
// screen): its queue is there. Put in this PC's queue by hand, its branch would start this PC's queue again, with its
// tests and its full pass, which the setting moved away (16/11/2026).

import { join } from "node:path";
import { sameFolder } from "../lib/processes/paths";
import { Option, Schema } from "effect";
import { sonarPaths } from "../lib/sonar-home";
import { readOrEmpty } from "../lib/tools/fs-atomic";
import { queueSettings } from "./settings";

const decodeKnown = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Struct({ name: Schema.String, folder: Schema.String }))));
const decodeSettings = Schema.decodeUnknownOption(
	Schema.fromJsonString(Schema.Struct({ merge: Schema.optional(Schema.Struct({ machine: Schema.optional(Schema.String) })) })),
);

// The computer's name, "" for a project whose queue runs here (or a repository Sonar does not know). `home`: Sonar's.
export function machineOf(repo: string, home = queueSettings().home): string {
	const files = sonarPaths(home);
	const project = Option.getOrUndefined(decodeKnown(readOrEmpty(files.projects)))?.find((each) => sameFolder(each.folder, repo));
	if (!project) return "";
	const settings = Option.getOrUndefined(decodeSettings(readOrEmpty(join(files.projectSettings, `${project.name}.json`))));
	return settings?.merge?.machine ?? "";
}
