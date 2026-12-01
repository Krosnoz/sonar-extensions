// Copied from Sonar's packages/failures/src/said.ts: messageOf and logged.
// The reason of a failure, as text: an Error's message, anything else as it prints.
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// For a `.catch(...)` whose caller goes on with a fallback: the journal gets "<what>: <reason>" first, so the failure
// is not lost. `what` names the part and what did not happen ("Voice: sessions not listed").
export const logged =
	<A>(what: string, fallback: A) =>
	(error: unknown): A => {
		console.error(`${what}: ${messageOf(error)}`);
		return fallback;
	};
