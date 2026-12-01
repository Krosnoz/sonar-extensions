// The messages that name the repository's commands (the setting `says`, src/engine/settings.ts#queueSays): with
// settings.example.json, each is the text the queue said before the setting, word for word, in both languages; without
// it, the command that runs, the setting `full`, and no name for the quick tests.

import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { messages } from "../src/engine/i18n-messages";
import { queueData } from "../src/engine/settings";
import { queueMark } from "../src/lib/queue-message";
import { restoreSettings, writeSettings } from "./settings";

afterEach(restoreSettings);

const example = JSON.parse(readFileSync(join(import.meta.dir, "..", "settings.example.json"), "utf8"));
const told = queueMark();

// Each message touched, with the same arguments.
const said = () => ({
	withdrawn: messages.withdrawn("feat/x", "Rouge : tests/x.test.ts", "out"),
	halted: messages.halted("abc1234", "Why."),
	setAside: messages.setAside("feat/x", "reason."),
	culprit: messages.culprit("Rouge : tests/x.test.ts", "out"),
	stopped: messages.stopped("Reason.", ["feat/a", "feat/b"]),
	quickRed: messages.quickRed,
});

test("with the example's settings, each message is the one said before, in French", () => {
	writeSettings({ ...example, language: "fr" });
	expect(said()).toEqual({
		withdrawn: `${told} La file de fusion a retiré feat/x de main (git revert) : la passe complète sur main est rouge, et main devient rouge avec ta branche.\nRouge : tests/x.test.ts\n\nFin de la sortie de bun run verify :\nout\n\nCorrige sur ta branche. Puis rebase-la par git rebase --reapply-cherry-picks main : sans cette option, git laisse tomber tes commits, déjà dans l'historique de main. Puis remets-la en file : bun run queue feat/x`,
		halted: `${told} La file de fusion s'est arrêtée : la passe complète sur main (abc1234) est rouge, et la file ne peut pas retirer seule la branche fautive. Why.\nmain reste tel quel. Aucune branche ne fusionne tant que main n'a pas changé. Un humain doit trancher : corrige main (ou retire la branche à la main), puis relance la file : bun run queue <une branche en attente>.`,
		setAside: `${told} La file de fusion a écarté feat/x : reason.\nCorrige sur ta branche, puis remets-la en file : bun run queue feat/x`,
		culprit: `les branches passées avant elle sont vertes ensemble ; avec elle, le lot devient rouge.\nRouge : tests/x.test.ts\n\nFin de la sortie de bun run verify :\nout`,
		stopped: `${told} La file de fusion s'est arrêtée : deux tours de suite n'ont rien fusionné ni écarté. Branches en attente : feat/a, feat/b. Dernière raison :\nReason.\nPour la relancer : bun run queue feat/a`,
		quickRed: "Rouge : les tests rapides (bun run test:fast)",
	});
});

test("with the example's settings, each message is the one said before, in English", () => {
	writeSettings({ ...example, language: "en" });
	expect(said()).toEqual({
		withdrawn: `${told} The merge queue withdrew feat/x from main (git revert): the full pass on main is red, and main turns red with your branch.\nRouge : tests/x.test.ts\n\nEnd of the output of bun run verify:\nout\n\nFix it on your branch. Then rebase it with git rebase --reapply-cherry-picks main: without this option, git drops your commits, already in main's history. Then put it back in the queue: bun run queue feat/x`,
		halted: `${told} The merge queue stopped: the full pass on main (abc1234) is red, and the queue cannot withdraw the faulty branch alone. Why.\nmain stays as it is. No branch lands until main changes. A human must decide: fix main (or withdraw the branch by hand), then start the queue again: bun run queue <a waiting branch>.`,
		setAside: `${told} The merge queue set feat/x aside: reason.\nFix it on your branch, then put it back in the queue: bun run queue feat/x`,
		culprit: `the branches that went before it are green together; with it, the batch turns red.\nRouge : tests/x.test.ts\n\nEnd of the output of bun run verify:\nout`,
		stopped: `${told} The merge queue stopped: two rounds in a row landed nothing and set nothing aside. Waiting branches: feat/a, feat/b. Last reason:\nReason.\nTo start it again: bun run queue feat/a`,
		quickRed: "Red: the fast tests (bun run test:fast)",
	});
});

test("without `says`: the command that runs with its data folder, the full check's words, and no name for the quick tests", () => {
	writeSettings({ full: ["bun", "tools/verify.ts"], language: "fr" });
	const queue = `bun "${Bun.main.replaceAll("\\", "/")}" --data "${queueData().replaceAll("\\", "/")}"`;
	expect(messages.setAside("feat/x", "reason.")).toEndWith(`remets-la en file : ${queue} feat/x`);
	expect(messages.culprit("Rouge : x", "out")).toEndWith("Fin de la sortie de bun tools/verify.ts :\nout");
	expect(messages.quickRed).toBe("Rouge : les tests rapides");
});
