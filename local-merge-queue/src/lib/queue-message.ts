// Copied from Sonar's packages/domain/src/queue-message.ts: queueMark alone.
// The merge queue (src/queue.ts) tells the sessions in the user's language. A first token marks each of its messages,
// the same in every language, so that the end-of-turn check and the usage know them by it, not by their words. The
// French messages of earlier versions, unmarked, are still read (./i18n-queue-message.ts).

// "landed": its branch entered main. "waiting": the line an agent says to its user while its branch waits.
type QueueKind = "landed" | "waiting";

export const queueMark = (kind?: QueueKind): string => (kind ? `[Sonar · queue · ${kind}]` : "[Sonar · queue]");
