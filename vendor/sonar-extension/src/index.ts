// The contract between Sonar and the extensions published outside its repository (./contract.ts, the Map in ./map.ts, the page's look in ./look.ts, its sounds in ./sounds.ts, what it says of a session in ./session.ts, what Sonar measures in
// ./measures.ts, the ports an extension fills in ./ports.ts, what their judge may give in ./judge-answers.ts, their tickets provider in ./ticket-answers.ts, their code host in ./code-host-answers.ts, their merge queue in ./merge-queue.ts and ./merge-queue-answers.ts), and the reading of
// their card (./manifest.ts), and the rules both sides apply (./rules.ts). No dependency: an extension's author may read
// it without the rest of Sonar. The card's types are in ./card.ts, its words in other languages read by ./card-texts.ts. Its testing kit is apart, at @sonar/extension/testing (./testing.ts).

export {
	type AgentTool,
	CONTRACT,
	type CoreScreen,
	type Json,
	type PageApi,
	type PageEntry,
	type PageSlots,
	type PageUi,
	type PartPlaces,
	type PartSlot,
	type ProjectLine,
	type ReadFamily,
	type RouteHandler,
	type RouteRequest,
	type ScreenSlot,
	type ServerApi,
	type ServerEntry,
	type ServerEvents,
	type SessionLine,
	type Stop,
	type ToastTone,
} from "./contract";
export {
	type ClosedSession,
	type Covered,
	type LandedMerge,
	type PresenceMinute,
	type ProjectTrust,
	type SessionTimeline,
	type Since,
	type StoppedCommand,
	type TaskLine,
	type TimelineSegment,
	type TrustProof,
	type UsageLine,
	type Velocity,
	type VelocityWeek,
} from "./measures";
export { type PageLook } from "./look";
export { type MapPull, type MapSession, type PageMap } from "./map";
export { type PageSession, type SessionEvent } from "./session";
export { type PageSounds, type SoundLine } from "./sounds";
export { type CardTranslation, type Manifest, type ManifestKey } from "./card";
export { accountOf, type KeyTrialAnswer, type KeyTrialRun, reachOf, trialReason } from "./key-trial";
export { KEY_WHY_MOST, localized, SUMMARY_MOST } from "./card-texts";
export { type ManifestReading, readManifest, type Refusal, RESERVED_IDS } from "./manifest";
export {
	type CodeHostProvider,
	type HostActivity,
	type HostCheck,
	type HostGitAccess,
	type HostIssue,
	type HostMergeable,
	type HostPull,
	type JudgedSession,
	type JudgeProvider,
	type JudgeRoute,
	type MergedPull,
	type OpenPullLine,
	type Port,
	type PullReading,
	type Ticket,
	type TicketsProvider,
	type TicketState,
	type TrackedBranchLine,
} from "./ports";
export {
	type MergeQueueProvider,
	type QueueCheck,
	type QueueCheckFile,
	type QueueEntry,
	type QueueNow,
	type QueuePhase,
	type QueueRoundDone,
	type QueueRounds,
} from "./merge-queue";
export { enqueuedOf, keptMergeQueue, mergeQueueCannotRead, mergeQueueRefusal, queueNowOf, queueRoundsOf } from "./merge-queue-answers";
export {
	BRANCHES_MOST,
	codeHostCannotRead,
	codeHostRefusal,
	gitAccessOf,
	hostAccountOf,
	hostIssuesOf,
	keptCodeHost,
	mergedPullsOf,
	openedPullOf,
	pullReadingOf,
	pullStateOf,
	repositoryNameOf,
	trackedOf,
} from "./code-host-answers";
export {
	candidatesOf,
	keptTickets,
	readyOf,
	statesOf,
	TICKET_ID,
	TICKETS_MOST,
	ticketsCannotRead,
	ticketsOf,
	ticketsRefusal,
	workspaceOf,
} from "./ticket-answers";
export {
	askYesOrNo,
	cannotRead,
	CORE_LENT_NAMES,
	judgeRefusal,
	judgmentOf,
	keptJudge,
	lentKeyOf,
	messageSentences,
	pairScoresOf,
	probabilityOf,
	RELAYED_LENT_NAME,
	routeOf,
	topicOf,
	URGENCY_MOST,
} from "./judge-answers";
export {
	CORE_SCREENS,
	declaredOnly,
	eventRefusal,
	isCoreScreen,
	isOff,
	isPartPlace,
	isPort,
	isReadFamily,
	isRefused,
	isSince,
	isToolFullName,
	isToolName,
	LIVE_MOST,
	PART_PLACES,
	PORTS,
	provideRefusal,
	READ_FAMILIES,
	routeStatus,
	SERVER_EVENTS,
	TOAST_MOST,
	TOAST_PACE,
	TOAST_TONES,
	toastPace,
	toastRefusal,
	TOOL_FULL_NAME_MOST,
	wrongToolField,
} from "./rules";
