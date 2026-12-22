// What the queue could not tell, Sonar down or starting at that moment, in ~/.sonar/queue/untold.json, oldest first: the
// runner tells it once Sonar answers (./notify.ts#reteller). On 20/12/2026, a branch landed while Sonar restarted: its
// session was never told, and its page said "in the queue" for two days. Dropped after a day.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Option, Schema } from "effect";
import { readOrEmpty, writeAside } from "../lib/tools/fs-atomic";
import { queueDir } from "./entries";

const KEPT_MS = 24 * 3600_000;
const News = Schema.Struct({ branch: Schema.String, text: Schema.String, by: Schema.optionalKey(Schema.String), at: Schema.Number });
export type News = typeof News.Type;

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(News)));
const file = () => join(queueDir(), "untold.json");

export const untold = (): readonly News[] => Option.getOrElse(decode(readOrEmpty(file())), () => []).filter((each) => Date.now() - each.at < KEPT_MS);

function save(news: readonly News[]): void {
	mkdirSync(queueDir(), { recursive: true });
	writeAside(file(), JSON.stringify(news));
}

export const keepUntold = (news: News): void => save([...untold(), news]);
const same = (one: News, other: News) => one.branch === other.branch && one.text === other.text && one.at === other.at;
export const dropUntold = (news: News): void => save(untold().filter((each) => !same(each, news)));
