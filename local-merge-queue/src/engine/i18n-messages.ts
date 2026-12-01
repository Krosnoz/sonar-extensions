// What the merge queue tells the sessions, in the user's language (./settings.ts). Each message a session reads starts
// with the queue's marker (@sonar/domain), the same in both languages: the end-of-turn check and the usage know the
// queue's messages by it, not by their words.

import { queueMark } from "../lib/queue-message";
import { queueLanguage, queueSays as says } from "./settings";

const told = queueMark();
// The repository's own commands (the setting `says`), read at each message as the language is.
const quick = () => (says().quickCheck ? ` (${says().quickCheck})` : "");
const frGate = (unstable: string, known = false) =>
	known
		? "rouge sur des tests déjà rouges ou instables dans une passe de main, qui n'accusent aucune branche"
		: unstable
			? "rouge une fois, puis verte avec les tests en échec seuls"
			: "verte";
const enGate = (unstable?: string, known = false) =>
	known
		? "red on tests already red or unstable in a pass on main, which accuse no branch"
		: unstable
			? "red once, then green with the failed tests alone"
			: "green";

const fr = {
	// `unstable`: what failed in the gate and passed alone, empty when the gate was green; `known`: what failed alone too,
	// but had failed in a pass on main before.
	landed: (branch: string, head: string, others: number, minutes: string, unstable = "", known = false) =>
		`${queueMark("landed")} La file de fusion a fusionné ${branch} dans main (${head}), avec ${others} autre(s) branche(s), après sa barrière ${frGate(unstable, known)} (${minutes} min : les tests que ses changements appellent, puis la dette).${unstable ? `\n${unstable}\n` : " "}Tous les tests repassent ensuite sur main ; si ta branche en rend un rouge, la file la retire de main et te prévient. Vérifie la fin du chantier (ce que les consignes du projet demandent après une fusion), puis rends ton message TERMINÉ avec la ligne « Fermable ».`,
	mainMoved: (from: string, to: string, branches: readonly string[], files: readonly string[], unstable = "", known = false) =>
		`${told} Commit posé sur main par la file de fusion : avance rapide de ${from} à ${to} dans ce dossier (${branches.join(", ")}). Vérifié : barrière ${frGate(unstable, known)} (les tests que les changements appellent, puis la dette) ; tous les tests repassent ensuite sur main. Fichiers changés sur le disque : ${files.join(", ")}. Rien n'est relancé.`,
	withdrawn: (branch: string, failures: string, output: string) =>
		`${told} La file de fusion a retiré ${branch} de main (git revert) : la passe complète sur main est rouge, et main devient rouge avec ta branche.\n${failures}\n\nFin de la sortie de ${says().check} :\n${output}\n\nCorrige sur ta branche. Puis rebase-la par git rebase --reapply-cherry-picks main : sans cette option, git laisse tomber tes commits, déjà dans l'historique de main. Puis remets-la en file : ${says().queue} ${branch}`,
	mainWithdrawn: (from: string, to: string, branch: string, failures: string) =>
		`${told} Commit posé sur main par la file de fusion : la passe complète sur main était rouge. La file a retiré ${branch} seule par git revert, puis vérifié que les tests rouges passent. Avance rapide de ${from} à ${to} dans ce dossier.\n${failures}\nLa session de la branche est prévenue. Rien n'est relancé.`,
	// The commit that withdraws a branch from main, worded as main's other ones.
	revertCommit: (branch: string) => `Retrait de ${branch} : la passe complète de la file était rouge avec ce changement`,
	halted: (head: string, why: string) =>
		`${told} La file de fusion s'est arrêtée : la passe complète sur main (${head}) est rouge, et la file ne peut pas retirer seule la branche fautive. ${why}\nmain reste tel quel. Aucune branche ne fusionne tant que main n'a pas changé. Un humain doit trancher : corrige main (ou retire la branche à la main), puis relance la file : ${says().queue} <une branche en attente>.`,
	// To the session of a branch that waits while the queue halts.
	heldBack: (branch: string, head: string, why: string) =>
		`${told} La file de fusion s'est arrêtée : la passe complète sur main (${head}) est rouge, et la file ne peut pas retirer seule la branche fautive. ${why}\nTa branche ${branch} n'y est pour rien : elle garde sa place. Rien ne fusionne tant que main n'a pas changé ; la session principale et l'utilisateur tranchent. Ne remets pas ta branche en file : la file te prévient quand elle la fusionne ou l'écarte.`,
	revertConflict: (branch: string, files: readonly string[]) => `Le retrait de ${branch} entre en conflit avec ce qui a fusionné après (${files.join(", ")}).`,
	stillRed: (branch: string, failures: string) => `Même sans ${branch}, ces tests restent rouges :\n${failures}`,
	alreadyWithdrawn: (branches: readonly string[]) => `Déjà retirées de main dans cette passe : ${branches.join(", ")}.`,
	outside: (failures: string, commits: readonly string[]) =>
		`${told} La passe complète sur main est rouge, mais juste après chaque branche de la file, ces tests passent. La faute vient d'un commit posé sur main hors de la file :\n${commits.join("\n")}\n${failures}\nLa file ne retire rien et continue. Regarde ces commits.`,
	knownRed: (failures: string) =>
		`${told} La passe complète sur main est rouge sur des tests déjà rouges ou instables dans une passe d'avant ces fusions. Ils n'accusent aucune branche :\n${failures}\nRends-les stables : un test attend un état, jamais un temps fixe.`,
	notSent: (why: string) =>
		`${told} main a avancé dans ce dossier, mais n'a pas rejoint sa branche distante (GitHub) : ${why}\nLe prochain passage de la file réessaie.`,
	setAside: (branch: string, reason: string) =>
		`${told} La file de fusion a écarté ${branch} : ${reason}\nCorrige sur ta branche, puis remets-la en file : ${says().queue} ${branch}`,
	conflict: (files: readonly string[]) => `elle entre en conflit avec main ou avec une branche passée avant elle (${files.join(", ")}). Rebase-la sur main.`,
	culprit: (failures: string, output: string) =>
		`les branches passées avant elle sont vertes ensemble ; avec elle, le lot devient rouge.\n${failures}\n\nFin de la sortie de ${says().check} :\n${output}`,
	// The line an agent says to its user while its branch waits. Its marker is fixed: the end-of-turn check knows by it an
	// agent that waits for the queue. `time`: "18:42", or null when no round is known yet. `pass`: the full pass on main
	// goes first.
	waiting: (branch: string, place: number, of: number, time: string | null, pass = false) =>
		`${queueMark("waiting")} En file de fusion : ${branch}, place ${place} sur ${of}${pass ? ", la passe complète de main (tous les tests) passe d'abord" : ""}, fin prévue ${time ? `vers ${time}` : "inconnue"}.`,
	// The time said for a branch passed (./late.ts); `line`: the waiting line, with the new time.
	late: (branch: string, before: string, line: string) =>
		`${told} ${branch} attend encore : l'heure dite (vers ${before}) est passée. La file te prévient encore si la nouvelle heure passe aussi. Dis à l'utilisateur la ligne suivante, telle quelle et entière, puis finis ton tour :\n${line}`,
	// The end was unknown when the branch was queued, and is known now (./late.ts); `line`: the waiting line, with the time.
	known: (branch: string, line: string) =>
		`${told} ${branch} attend encore, et sa fin n'était pas connue. La file la connaît maintenant, et te prévient encore si cette heure passe. Dis à l'utilisateur la ligne suivante, telle quelle et entière, puis finis ton tour :\n${line}`,
	// An end said unknown is still unknown (./late.ts); `line`: the waiting line, without a time.
	stillUnknown: (branch: string, line: string) =>
		`${told} ${branch} attend encore, et sa fin reste inconnue. La file te prévient dès qu'elle la connaît. Dis à l'utilisateur la ligne suivante, telle quelle et entière, puis finis ton tour :
${line}`,
	orphan: (branch: string, text: string) =>
		`${told} Aucune session ouverte n'attend plus ${branch} : ni celle qui l'a mise en file, ni une session dans son dossier. Dis à l'utilisateur ce que la file en a fait. Le message ci-dessous était pour sa session ; la suite qu'il demande n'est pas pour toi.\n${text}`,
	stopped: (reason: string, branches: readonly string[]) =>
		`${told} La file de fusion s'est arrêtée : deux tours de suite n'ont rien fusionné ni écarté. Branches en attente : ${branches.join(", ")}. Dernière raison :\n${reason}\nPour la relancer : ${says().queue} ${branches[0] ?? "<branche>"}`,
	// The commit of the debt report measured on a batch, worded as main's other ones.
	debtCommit: "Rapport de dette à jour",
	red: (file: string) => `Rouge : ${file}`,
	get quickRed() {
		return `Rouge : les tests rapides${quick()}`;
	},
	debtRose: (measure: string) => `Dette en hausse : ${measure}`,
};

const en: typeof fr = {
	landed: (branch, head, others, minutes, unstable, known) =>
		`${queueMark("landed")} The merge queue merged ${branch} into main (${head}), with ${others} other branch(es), after its ${enGate(unstable, known)} gate (${minutes} min: the tests its changes call, then the debt).${unstable ? `\n${unstable}\n` : " "}Every test then runs again on main; if your branch turns one red, the queue withdraws it from main and tells you. Check the end of the worksite (what the project's instructions ask after a merge), then give your DONE message with the line "Closable".`,
	mainMoved: (from, to, branches, files, unstable, known) =>
		`${told} Commit put on main by the merge queue: fast-forward from ${from} to ${to} in this folder (${branches.join(", ")}). Checked: ${enGate(unstable, known)} gate (the tests the changes call, then the debt); every test then runs again on main. Files changed on disk: ${files.join(", ")}. Nothing is restarted.`,
	withdrawn: (branch, failures, output) =>
		`${told} The merge queue withdrew ${branch} from main (git revert): the full pass on main is red, and main turns red with your branch.\n${failures}\n\nEnd of the output of ${says().check}:\n${output}\n\nFix it on your branch. Then rebase it with git rebase --reapply-cherry-picks main: without this option, git drops your commits, already in main's history. Then put it back in the queue: ${says().queue} ${branch}`,
	mainWithdrawn: (from, to, branch, failures) =>
		`${told} Commit put on main by the merge queue: the full pass on main was red. The queue withdrew ${branch} alone by git revert, then checked that the red tests pass. Fast-forward from ${from} to ${to} in this folder.\n${failures}\nThe branch's session is told. Nothing is restarted.`,
	revertCommit: (branch) => `Withdraw ${branch}: the queue's full pass was red with this change`,
	halted: (head, why) =>
		`${told} The merge queue stopped: the full pass on main (${head}) is red, and the queue cannot withdraw the faulty branch alone. ${why}\nmain stays as it is. No branch lands until main changes. A human must decide: fix main (or withdraw the branch by hand), then start the queue again: ${says().queue} <a waiting branch>.`,
	heldBack: (branch, head, why) =>
		`${told} The merge queue stopped: the full pass on main (${head}) is red, and the queue cannot withdraw the faulty branch alone. ${why}\nYour branch ${branch} is not at fault: it keeps its place. Nothing lands until main changes; the main session and the user decide. Do not put your branch back in the queue: the queue tells you when it lands it or sets it aside.`,
	revertConflict: (branch, files) => `Withdrawing ${branch} conflicts with what landed after it (${files.join(", ")}).`,
	stillRed: (branch, failures) => `Even without ${branch}, these tests stay red:\n${failures}`,
	alreadyWithdrawn: (branches) => `Already withdrawn from main in this pass: ${branches.join(", ")}.`,
	outside: (failures, commits) =>
		`${told} The full pass on main is red, but right after each branch of the queue, these tests pass. The fault comes from a commit put on main outside the queue:\n${commits.join("\n")}\n${failures}\nThe queue withdraws nothing and goes on. Look at these commits.`,
	knownRed: (failures) =>
		`${told} The full pass on main is red on tests already red or unstable in a pass before these landings. They accuse no branch:\n${failures}\nMake them steady: a test waits on a state, never a fixed time.`,
	notSent: (why) => `${told} main moved in this folder, but did not reach its remote branch (GitHub): ${why}\nThe queue's next round tries again.`,
	setAside: (branch, reason) =>
		`${told} The merge queue set ${branch} aside: ${reason}\nFix it on your branch, then put it back in the queue: ${says().queue} ${branch}`,
	conflict: (files) => `it conflicts with main or with a branch that went before it (${files.join(", ")}). Rebase it on main.`,
	culprit: (failures, output) =>
		`the branches that went before it are green together; with it, the batch turns red.\n${failures}\n\nEnd of the output of ${says().check}:\n${output}`,
	waiting: (branch, place, of, time, pass) =>
		`${queueMark("waiting")} In the merge queue: ${branch}, place ${place} of ${of}${pass ? ", the full pass on main (every test) goes first" : ""}, expected end ${time ? `around ${time}` : "unknown"}.`,
	late: (branch, before, line) =>
		`${told} ${branch} still waits: the time said (around ${before}) has passed. The queue tells you again if the new time passes too. Say the next line to the user, whole and as it is, then end your turn:\n${line}`,
	known: (branch, line) =>
		`${told} ${branch} still waits, and its end was not known. The queue knows it now, and tells you again if that time passes. Say the next line to the user, whole and as it is, then end your turn:\n${line}`,
	stillUnknown: (branch, line) =>
		`${told} ${branch} still waits, and its end is still unknown. The queue tells you as soon as it knows it. Say the next line to the user, whole and as it is, then end your turn:
${line}`,
	orphan: (branch, text) =>
		`${told} No open session waits for ${branch} any more: neither the one that put it in the queue, nor a session in its folder. Tell the user what the queue did with it. The message below was for its session; what it asks next is not for you.\n${text}`,
	stopped: (reason, branches) =>
		`${told} The merge queue stopped: two rounds in a row landed nothing and set nothing aside. Waiting branches: ${branches.join(", ")}. Last reason:\n${reason}\nTo start it again: ${says().queue} ${branches[0] ?? "<branch>"}`,
	debtCommit: "Debt report up to date",
	red: (file) => `Red: ${file}`,
	get quickRed() {
		return `Red: the fast tests${quick()}`;
	},
	debtRose: (measure) => `Debt up: ${measure}`,
};

const texts = { fr, en };

// Read in the user's language at each use: a runner keeps running while the user changes it.
export const messages: typeof fr = new Proxy(fr, { get: (_, key) => Reflect.get(texts[queueLanguage()], key) as unknown });
