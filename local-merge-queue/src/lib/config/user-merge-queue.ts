// Copied from Sonar's packages/config/src/user-merge-queue.ts: GUARD_DEFAULTS and guardPatternsOf.

// What the guard of the tests watches (@sonar/git's test-guard.ts): the test files, then the files that set the tests or
// judge them.
export const GUARD_DEFAULTS = {
	tests: ["**/*.test.*", "**/*.spec.*", "**/*_test.*", "tests/page/*.page.ts"],
	guarded: ["bunfig.toml", "tests/preload.ts", "tools/verify.ts", "tools/verify/**", "tools/debt*.ts"],
} as const;

// The patterns the settings give, each unset one as by default.
export const guardPatternsOf = (given?: { readonly tests?: readonly string[]; readonly guarded?: readonly string[] }) => ({
	tests: given?.tests ?? GUARD_DEFAULTS.tests,
	guarded: given?.guarded ?? GUARD_DEFAULTS.guarded,
});
