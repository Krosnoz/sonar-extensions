// Copied from Sonar's packages/config/src/language.ts: systemLanguage and Language.
// The language of a project that sets none: the user's (`language` in their settings), else the system's. French when
// the system's language starts with "fr" (LC_ALL, LC_MESSAGES, LANG, then the locale Intl reads), English otherwise.
// SONAR_LANGUAGE stands for the system's language: the tests set it, so that they do not depend on the machine's (LANG
// would change git's messages too).

export type Language = "fr" | "en";

// The locale Intl reads is looked for once: a formatter costs more than the rest of a project's settings, and the
// server asks for the language of each session at each round. It does not change while the program runs.
let systemLocale: string | undefined;
const localeOfSystem = (): string => (systemLocale ??= Intl.DateTimeFormat().resolvedOptions().locale);

export function systemLanguage(env: Record<string, string | undefined> = process.env, locale?: string): Language {
	const tag = env["SONAR_LANGUAGE"] || env["LC_ALL"] || env["LC_MESSAGES"] || env["LANG"] || (locale ?? localeOfSystem());
	return /^fr/i.test(tag) ? "fr" : "en";
}
