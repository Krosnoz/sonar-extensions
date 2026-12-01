// Copied from Sonar's packages/git/src/access-env.ts: isGitAccessVariable alone.
// A git access as git and gh take it: an environment, never a file. Git reads its settings from GIT_CONFIG_COUNT and
// GIT_CONFIG_KEY_n/VALUE_n: the header answers the repository's host for each request, and its ssh addresses go through
// https, where the header applies. gh takes GitHub's token from GH_TOKEN. Used for the access a linked computer lends
// (apps/server/src/peers/) and for the access of a project's code host given to its sessions (apps/host).

// Whether a variable is one gitEnvOf writes. A program started from a session that has an access (the tests' check, the
// merge queue's runner) removes them: otherwise it works with that session's access, not with the machine's own.
export const isGitAccessVariable = (key: string): boolean => key === "GH_TOKEN" || key === "GIT_CONFIG_COUNT" || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(key);
