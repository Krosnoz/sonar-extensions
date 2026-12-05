// Each message of the queue has its own words in each language (src/engine/i18n-messages.ts). The types hold the two
// lists to the same names; a text copied from the other language would pass them.

import { afterEach, expect, test } from "bun:test";
import { messages } from "../src/engine/i18n-messages";
import { BASE, restoreSettings, writeSettings } from "./settings";

afterEach(restoreSettings);

// Each message as it is written for a language: its text, or the source of the function that makes it.
function written(language: "fr" | "en"): Record<string, string> {
	writeSettings({ ...BASE, language });
	return Object.fromEntries(Object.keys(messages).map((name) => [name, String(Reflect.get(messages, name))]));
}

test("each message is written in both languages, with other words", () => {
	const french = written("fr");
	const english = written("en");
	expect(Object.keys(english)).toEqual(Object.keys(french));
	expect(Object.keys(french).filter((name) => english[name] === french[name])).toEqual([]);
});
