// What the guard of the tests (./test-guard.ts) tells the sessions, in the user's language: the changes a branch did not
// say, and how to say them; the changes said, with their reasons, once the branch lands.

import type { TestChange } from "../lib/git/test-guard";
import { TEST_CHANGE } from "../lib/git/test-guard";
import { queueLanguage } from "./settings";

const fr = {
	kind: {
		removed: (change: TestChange) => `fichier de test retiré (${change.before} vérifications)`,
		skipped: (change: TestChange) => `test sauté ou isolé (${change.before} → ${change.after} marques .skip, .only, .todo…)`,
		fewer: (change: TestChange) => `${change.before - change.after} vérification(s) retirée(s) (${change.before} → ${change.after})`,
		guarded: () => "fichier qui règle ou juge les tests changé",
	},
	unsaid: (lines: string) =>
		`elle affaiblit des tests sans le dire :\n${lines}\nSi ce changement est voulu, écris dans un commit de la branche une ligne par fichier : ${TEST_CHANGE}: <fichier>: <raison>. L'utilisateur lit ces raisons avant la fusion. Sinon, rends au test ce que la branche lui a retiré.`,
	said: (lines: string) => `\nTests changés, dits par la branche :\n${lines}`,
};

const en: typeof fr = {
	kind: {
		removed: (change) => `test file removed (${change.before} checks)`,
		skipped: (change) => `test skipped or focused (${change.before} → ${change.after} marks .skip, .only, .todo…)`,
		fewer: (change) => `${change.before - change.after} check(s) taken out (${change.before} → ${change.after})`,
		guarded: () => "file that sets or judges the tests changed",
	},
	unsaid: (lines) =>
		`it weakens tests without saying it:\n${lines}\nIf the change is meant, write in a commit of the branch one line per file: ${TEST_CHANGE}: <file>: <reason>. The user reads these reasons before the merge. Otherwise, give the test back what the branch took out.`,
	said: (lines) => `\nTests changed, said by the branch:\n${lines}`,
};

const texts = { fr, en };
const now = () => texts[queueLanguage()];

const lineOf = (change: TestChange) => `- ${change.file}: ${now().kind[change.kind](change)}${change.reason ? ` · ${change.reason}` : ""}`;

// Why a branch is refused or set aside: the changes it did not say.
export const unsaidText = (changes: readonly TestChange[]): string => now().unsaid(changes.map(lineOf).join("\n"));

// The changes said, for the sessions told of a landing; empty when none.
export const saidText = (changes: readonly TestChange[]): string => (changes.length ? now().said(changes.map(lineOf).join("\n")) : "");
