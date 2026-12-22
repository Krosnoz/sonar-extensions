# Merge queue: an extension for Sonar

A merge queue on this computer, as Sonar's merge queue (the port `mergeQueue`), for one repository.

- An agent puts its finished branch in the queue instead of running the whole test suite itself. It hears at once where its branch stands and when it may land.
- One runner, in the background, takes the branches waiting, oldest first, by batches of 6 at most, and builds them together on top of the base branch in a worktree of its own.
- It runs a short check on the batch (the gate: the tests the changes call for, then the debt). Green, the batch lands: the base branch moves forward to it.
- Red, it runs the failed tests again alone. Still red, it halves the batch until it finds the branch at fault, sets it aside and tells its session why; the others land.
- Once a night, at the hour set, the full check runs every test on the base branch, behind the landings.
- A full check red on the base branch: the queue finds the branch that turned it red, withdraws it by `git revert`, and tells its session. When it cannot, it halts, and a human decides.
- Each session hears what became of its branch through Sonar: landed, set aside, withdrawn, or the queue stopped.
- The runner stops once no branch waits and every landing is covered, and outlives Sonar's restarts. After the computer's restart, it starts again with Sonar while a branch waits or a landing is to cover; halted, it waits for the next branch put in the queue.

**One queue serves one repository**: the one its setting `repo` names. A project of another repository merges otherwise (directly or by pull request).

## Install it in Sonar

1. In Sonar: Settings › Extensions › Add, then `Krosnoz/sonar-extensions/local-merge-queue`. Sonar shows its card, then installs it switched off.
2. Write its settings in Sonar's `config.json`, under `extensions.local-merge-queue` (below). At least `repo`, `gate`, `full` and `again`: without them, the queue refuses every branch and says what is missing.
3. Switch it on: it runs from Sonar's next start. Its settings are read at each start of Sonar: a change waits for the next one.
4. Tell the project's merges to go through the queue (below, "Putting a branch in the queue").

Its program needs Bun, as Sonar does, and git 2.45 or later on this computer: with an older git, the queue refuses every branch and says so.

## Its settings

The extension's settings, `extensions.local-merge-queue` of Sonar's `config.json`. At each start of Sonar, its server checks them and copies them to `settings.json` in its data folder (`<Sonar's home>/extension-data/local-merge-queue/`), which the queue's program reads at each use. Settings it refuses (a name it does not know, a value of the wrong type) leave the former file in place, and Sonar's log names each one refused. A command is a list of words, run without a shell.

| Setting | Default | What it does |
| --- | --- | --- |
| `repo` | none | The main folder of the repository the queue lands on. Required. |
| `gate` | none | The short check of a batch, run in the queue's worktree. `{base}` becomes the base branch's commit it compares with, `{main}` the repository's main folder: the check that judges a branch is the base branch's own. Required. |
| `full` | none | The full check: every test, at night on the base branch. Required. |
| `again` | none | The failed tests run again alone; `{files}` becomes their names, `{main}` the main folder. Required. |
| `install` | `["bun", "install", "--frozen-lockfile"]` | Run in the worktree before each check. |
| `fullAt` | `"03:00"` | The hour of the full check, `HH:MM`. |
| `quickAgain` | none | Put in place of `{files}` when the quick tests failed without naming their files (below); without it, they are not run again and stay red. |
| `debtReport` | none | A file of the repository, a table of measures the checks write (`\| Measure \| Value \|`). A batch that raises one is red. Without it, no debt is compared. |
| `debtMeasures` | every measure | The measures of the report that must not rise. |
| `debt` | none | The command that measures the report again, when only the debt failed. Without it, the report is read again as it is. |
| `debtCommit` | `false` | The report changed by a batch is committed with it. |
| `landed` | none | `{ "run": [command], "needs": "file", "stopAfterMs": 120000 }`: a command run in the worktree after each landing, which gets what landed in `SONAR_QUEUE_LANDED` (JSON). Skipped when the file `needs` is missing; stopped past its time. It holds nothing back. |
| `tests` | `["**/*.test.*", "**/*.spec.*", "**/*_test.*", "tests/page/*.page.ts"]` | The test files the guard watches: a branch that weakens one without saying it is refused. |
| `guarded` | `["bunfig.toml", "tests/preload.ts", "tools/verify.ts", "tools/verify/**", "tools/debt*.ts"]` | The files that set the tests or judge them, watched as the tests. |
| `missed` | `<folder>/missed.json` | What the full checks taught the gate: the tests a landing broke, with the files that broke them, the last 60. Beside it, the same path ending in `.jsonl`: a log of every one, never cut, with the branch's two commits. |
| `checkLock` | none | The lock file the full check holds while it runs (its process, when it started, its folder, one per line). Sonar shows the check under way. |
| `checkProgress` | none | The file where the full check says where it is. Sonar shows its progress. |
| `env` | `{}` | Variables given to every command the queue runs. |
| `folder` | `<data folder>/queue` | The queue's own folder (below). |
| `language` | Sonar's | `fr` or `en`: the language the queue tells the sessions in. |
| `port` | `4848` | The port of Sonar's server, which the queue asks to tell the sessions. |
| `home` | Sonar's home | Sonar's folder, `~/.sonar` by default. |
| `says` | below | How the messages name the repository's commands: `queue`, the command that puts a branch back in the queue (by default `bun "<queue.js>"`, with `--data` when the data folder is not the default one); `check`, the full check (by default the words of `full`); `quickCheck`, the quick tests (by default none). |

[`settings.example.json`](settings.example.json) holds every setting, with the values of Sonar's own repository, but `says.queue`: an example of a script a repository may give the queue's command (Sonar's repository has none, and keeps the default).

## Putting a branch in the queue

- By the project's merge method in Sonar: in the project's settings, screen "Merge", choose the tab "Queue" (`merge.method` `queue` of the project's settings file). The tab shows while this extension is switched on. Sonar gives the queue each verified branch, with its folder, its session and the commit it verified: the queue lands that commit and tells that session.
- By a command, for a Sonar that has no method "queue" yet (`merge.command` of the project's settings, its method `command`): `["{bun}", "<Sonar's home>/extensions/local-merge-queue/queue.js", "{branch}"]`. Sonar runs it in the branch's folder, with the session's id and, when it names it, the commit it announced (`SONAR_MERGE_BRANCH`, `SONAR_MERGE_HEAD`).
- By the agents' tool `local-merge-queue_queue` (`{ "branch": "…" }`): the same command, run from the calling session's folder. It answers the line to say to the user, or why the branch is refused. Without a branch, it lists the branches waiting.
- By hand: `bun <Sonar's home>/extensions/local-merge-queue/queue.js <branch>`; without a branch, the branches waiting and the end of the runner's log.

A branch lands at the commit it was put in the queue at: the commit Sonar announced, else the branch's commit at that moment. A commit that comes on the branch afterwards lands once the branch is put in the queue again.

A branch is refused when it does not exist, brings nothing to the base branch, has a worktree with uncommitted changes, weakens a test without saying it, or belongs to a project whose merges run on another computer.

## What the checks may say

The queue judges a check by its exit code. To find the branch at fault, it reads the names of the red tests in its output, as Sonar's own `tools/verify.ts` writes them ([`src/lib/verify/said.ts`](src/lib/verify/said.ts), [`src/lib/verify/quick.ts`](src/lib/verify/quick.ts), [`src/lib/verify/lock.ts`](src/lib/verify/lock.ts), [`src/engine/checks.ts`](src/engine/checks.ts)):

- A line per file that ends: `✓`, `…`, `~` or `✗`, its name, then ` · <seconds> s`. A run where no file ends for 45 minutes is stopped; 4 hours in all.
- At the end, the summary `<green>/<total> green, <unstable> unstable, <red> red · <seconds> s, <jobs> at a time.`, then a line `  red: <file>` per red test, and `  unstable: <file>` per test red once and green alone.
- Without a summary (a run cut short), after the line `Every file ran once; the failed ones run again alone.`: the files said `… <file> · <seconds> s · failed, run again alone at the end` are red, except those said `~ <file> · <seconds> s · unstable: green once alone, it failed with:`.
- The quick tests, run as one job named `<count> files that start no process`: red, the files that failed are read in its output as `bun test` prints it (a line `<file>.test.ts:`, then `(fail) ` or `# Unhandled error`). None named: every quick test runs again (`quickAgain`).
- A check that waits for another full check on the computer says `waiting for it.`, then `The other full check is done: this one starts.`: the wait does not count in its time.

A check whose output names nothing is judged on its exit code alone: a batch red without a name sets no branch aside. Nothing lands, the branches wait for the next round, and after two rounds that moved nothing the queue stops and says so.

## What it writes

In its folder (`folder`): `entries/` (a file per branch waiting), `state.json` (what it does now, its last 20 rounds), `runner.lock` (its runner's process), `runner.log` (its log), `runner-output.log` and `.err` (its runner's output), `worktree/` (where the batches are built and checked), `runs/` (the output of the last checks), `passes.json` (the tests red in the last full checks), `uncovered.json` (the landings the full check has not covered yet, and a halt), `untold.json` (what Sonar could not hear yet), `main-debt.md` (the base branch's debt report) and `missed.json`. In the repository: the base branch's commits, its worktree, and pushes to the base branch's remote branch when it has one.

## What it asks of Sonar besides the extension contract

The queue's program runs apart from Sonar, without the contract's API. It reaches Sonar on this computer ([`src/lib/sonar-home.ts`](src/lib/sonar-home.ts)):

- 3 routes of Sonar's server: `GET /api/sessions` and `GET /api/session-info` (the session that put the branch in the queue, by its conversation's id, `CLAUDE_CODE_SESSION_ID`), `POST /api/branch-news` (a session told what became of its branch). Each call carries Sonar's local token (`Authorization: Bearer`), read from `local-token` in Sonar's home; a Sonar that writes no such file asks for none.
- 4 files of Sonar's home, read only: `asleep.json` (no round starts while the computer sleeps), `projects.json` and `projects/` (a project whose merges run on another computer, `merge.machine`), `local-token` (the token above).

Without Sonar's server, the queue still lands. What became of a branch is kept, and told once Sonar answers, within a day; until then, the log alone says it.

## Where things are

Laid out as every extension of this repository ([its README](../README.md#how-it-is-laid-out)).

| Path | What is there |
| --- | --- |
| [`extension.json`](extension.json) | The card: what Sonar shows of the extension, and what it asks for. |
| [`src/server.ts`](src/server.ts) | The server part, in Sonar's server: its entry. |
| [`src/server/`](src/server/) | Its settings copied for the queue ([`settings.ts`](src/server/settings.ts)), Sonar's port read from the queue's files ([`port.ts`](src/server/port.ts), [`files.ts`](src/server/files.ts)), the agents' tool ([`tool.ts`](src/server/tool.ts)). |
| [`src/queue.ts`](src/queue.ts) | The queue's program, `queue.js` once built: a branch put in the queue, the branches waiting, the runner. |
| [`src/engine/`](src/engine/) | The queue itself: its settings, its entries, its rounds, its checks, the full check behind the landings, its messages. Start with [`runner.ts`](src/engine/runner.ts) and [`round.ts`](src/engine/round.ts). |
| [`src/lib/`](src/lib/) | What it copied from Sonar: processes, git, the checks' output, Sonar's paths. |
| [`tests/`](tests/) | The tests: the queue on throwaway repositories, the server on the contract's kit, the build. |
| [`scripts/build.ts`](scripts/build.ts) | The build. |

## Develop it

1. `bun install`, then `bun run check` (the types) and `bun run test`: the script gives each test 20 s, as Sonar does for a test that starts processes (Bun's own 5 s is too short while other files run).
2. `bun run build` writes `dist/` (the extension's folder: its card, `server.js`, `queue.js`, `table-worker.ts` and `icon.svg`) and `release/` (`extension.json` with the archive's SHA-256, and `extension.tar.gz`). `table-worker.ts` is the built Worker that reads the table of processes for `queue.js`, under the name `queue.js` looks for: Bun runs it as TypeScript, of which its JavaScript is a part.

The tests run the queue on throwaway git repositories, and the server entry on the contract's testing kit (`@sonar/extension/testing`), without Sonar. The contract is not on npm yet: the repository's one copy lives in [`../vendor/`](../vendor/README.md).

## Publish it

Set the `version` in `extension.json`. The next release of the repository publishes it with the other extensions: see the repository's [README](../README.md).

## License

MIT
