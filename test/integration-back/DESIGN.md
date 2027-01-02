Design of the Back Server Integration Tests
===========================================

For agents and people changing these tests or the code they exercise.  `README.md` says how to run them; this file records what the code alone doesn't tell you.  When a change makes a statement here false, update it in the same commit.

## Scope

The system under test is **back-master** and its **Redis** protocol, including *back-filesystem* (which it runs in its own process) and the parts of *shared* that it uses.  It runs unmodified, as a child process, and is observed from outside: Redis messages, the Git repositories, its log and its exit status.

	test  <-- Redis -->  back-master  <-- stdio -->  octave-host --> octave-cli
	  |                      |
	  |                      |  git://, http://
	  |                      v
	  \--- git show --->  git-daemon and create-repo-service

CI runs the suite twice: with a fake Octave, which is fast and needs no special build, and with GNU Octave and `octave-host` from the *octave-oo* image (`OO_TEST_OCTAVE_HOST`, `.github/workflows/integration-octave.yml`).  The first run never waits for the image.  If a push changes the image, the second run starts when `.github/workflows/octave-images.yml` has published it.  The tests are the same, so the second run also shows that the fake behaves like Octave.  That matters: the fake alone hid octave-online/private#22 and #23, and *test/integration-front* relies on it.

Not covered:

- GNU Octave itself, beyond the statements that the fake understands.
- The capped file system of `session.implementation: selinux`, and `docker`.  The *cgroups\** tests run `selinux` mode with real control groups, but with `sudo` replaced, and also `sandbox` if it isn't installed or can't run the Octave host.
- Flavor mode, except that *cgroups-maxima.test.ts* starts a server in it.
- The `options` of a `request-url` message other than the time limit (headers, password).  `../url-request-unit.js` tests how the request is built, and *url.tst* in the Octave patches tests what Octave sends.
- The front server.  *test/integration-front* covers it and its Socket.IO protocol, with the real back-master behind it.  Test new behaviour in both when both protocols carry it: a bug can hide when front and back make the same wrong assumption.

## Where things are

| To change | Look in |
|---|---|
| Starting and stopping the servers, `session()`, `startBack()`, `useStack` | `src/support/stack.ts` |
| Starting back-master, and most of its test config | `../support/back.ts` |
| What the front server sends and receives, test users | `src/support/front.ts` |
| The systemd unit for control groups, the sandbox, fake `sudo` | `../support/cgroup-unit.ts`, `../support/replace-programs.ts` |
| The other back servers' side of maintenance requests | `src/support/peers.ts` |
| Fake Octave commands | `../support/fake-octave.ts` |
| The private Git server and `git.show()` | `../support/git.ts` |
| Modules that back-master must not load | `../support/preload.ts` |
| Child processes, waiting on their logs, cleanup | `../support/processes.ts` |
| Events and `waitFor` | `../support/recorder.ts` |
| The private Redis | `../support/redis.ts` |

Each `src/*.test.ts` covers one area.  A new test goes in the file for its area and is declared with the function returned by `useStack()`, which prints the server logs on failure.  Pass it settings that the whole file needs.

## Invariants

Each of these prevents a flaky or misleading test.

**Isolation**

- Each test file has its own Redis, Git server, back-master, ports and temporary directory.  `node --test` runs files in parallel, so never hard-code a port or a path.  Get a server's port from `getFreePort()`; `../integration-front/DESIGN.md` says why.
- Use `useStack()` once per file.  The test process loads `@oo/shared` to talk to Redis, and it reads its config only on first load.
- Tests in one file share a stack.  Start each with a new session, and give each signed-in user a unique name, because repositories last as long as the stack.
- A test that stops back-master, as `shutdown.test.ts` does, goes in its own file.
- back-master gets a minimal environment, never `process.env`: it writes its whole environment to its log, which is printed when a test fails.

- Memory tests run only in a `CGroupUnit`, whose limits protect the computer.  Use fixed amounts, far below the limits of the unit.

**Waiting**

- Wait for an event or a log line, not for a length of time.
- `stack.back.waitForOutput` searches everything logged since startup, so a line from an earlier test satisfies it.  Use a pattern that only the current test can produce, or check something else.
- After the last test, `useStack` opens one more session, unless the test stopped back-master, so that a crash caused by that test's disconnect still fails the file.
- `Client.waitFor` returns each event once.  It can return an event that arrived before the call, so pass a predicate (or use `waitForPrompt`) when an earlier event of the same name could match.
- `stack.session()` consumes `files-ready`, `user` and the first `prompt`.  To inspect one of them, use `stack.front.open()` and wait yourself.
- To prove that something was caused by a message, make sure back-master's own timers can't do it within the wait.  This is why `session.legalTime` is raised for guests and test users: at the default, the time limit interrupts a command before the wait ends.
- Give waits a timeout shorter than the 60 s test timeout, so that the failure names what was missing.  `kill()` has none.

**Messages**

- Compare whole messages where front or the browser relies on their form, as `session.test.ts` does.  Front passes most of them on unchanged.
- A user's limits come with the user, in `testUser()`, because front looks them up.  Only a guest's come from the config.

**Maintenance**

- `stack.peers` plays the other back servers.  Set `worker.token` to tell real servers apart: it is in their messages, and their host name is the same.
- `peers.replies` are sent for every request from then on.  Until a test sets them, nobody replies, so the default `minNodesInCluster` keeps a server from being approved.
- Priorities grow while a server asks.  Compare with one far above or below the last one seen; `maintenance-manager.test.ts` tests the exact limit.
- After SIGUSR1, a server ignores requests, but stays subscribed for 5 s.  `waitForMaintenanceSubscribers` waits for the end of that, which makes "it did not refuse" a safe check.  The tests in a `maintenance-sigusr1-*.test.ts` file share one such wait, so the later ones depend on the first.
- Set `expectExit` before SIGUSR1: the server takes no more sessions, so there is none to check it with afterwards.

**Octave**

- Use only statements that the fake understands, listed in `../support/fake-octave.ts`.  Each must be used in this suite, because only then is it compared with real Octave.
- To add a statement, record what real Octave sends for it, and make the fake send the same messages in the same order.
- Pasted lines may get prompts between them, because Octave asks for input whenever it has run what has arrived so far.  To wait for a particular prompt, use its line number.  To run several statements as one command, save a script and run it.
- Run a new or changed test with real Octave too.  In the CI image it loads many packages: starting can take over 2 s, and `ans` is set in a new workspace.
- back-master logs commands.  To check that it doesn't log a secret, keep the secret whole out of the command, as `urls.test.ts` does.

**Fake Octave**

- It must stay a child of the fake host and be named `octave-cli`.  back-master looks for that name among the host's descendants, to know which process to signal, and a session isn't ready until it finds one.
- Its first message is how back-master knows that the host has started.
- Octave prints in pieces, and the fake does too: `x = 5` arrives as `x = ` and `5`.  Use `waitForOutput`, not a single `data` event.
- It logs what it receives to stderr, which appears in back-master's log.  Use this to find a problem, not in a test: real Octave doesn't do it.

## Decisions that look odd

| Decision | Reason | Don't |
|---|---|---|
| The test process is the front server; there is no front-mock | Tests choose when to send and see every reply.  A separate process would need a second channel for that. | Add a front-mock process |
| Real Redis and a real Git server | Pub/sub, Lua scripts, pushes and merges are part of what is tested | Swap in fakes |
| The tests are the same for the fake and the real Octave | A separate test of the fake would cover less, and could itself be wrong | Skip tests in one of the modes, or read the fake's log |
| Git uses protocol version 0 | It is what the old git in the `utils-gitd` container speaks.  With version 2, fetching an empty repository fails silently. | Remove it unless back-filesystem handles version 2 |
| `git-daemon` is run directly, not as `git daemon` | Stopping the wrapper could leave the daemon running | Go through the wrapper |
| The Google Cloud packages are blocked | The logger sends to Google Cloud whenever they are installed | Rely on them being absent |
| Startup waits for the health check | It succeeds once a first Octave session has started | Wait for a log line that comes earlier |
| One real back-master and `peers`, rather than several | A test chooses each reply and when it arrives.  `maintenance-sigusr1.test.ts` checks with two real servers that they agree with each other. | Start another server where `peers` is enough |
| `peers.ts` writes its messages itself | They are what a server of another version sends, so a change of format must fail | Send them with `RedisMessenger` |
| `sessionManager.poolSize: 1` and short intervals | Sessions are claimed quickly, with few processes | |
| With control groups, back-master runs under the real *entrypoint/back-selinux.js* | It creates the groups of the tiers, and restarts back-master after a crash | Create the groups in the tests |
| The fake `umount` fails while a process uses the directory, or has it mounted in the real sandbox | It shows that leftover processes are killed first | |
| Teardown kills back-master | A clean exit takes over 5 s.  `shutdown.test.ts` tests it. | Count on teardown to test shutdown |

## Constraints on the code

- CI runs these tests on Node 18, which back-master uses in production, and 22.  Node 18 has no `--test-timeout`, so `useStack` sets the timeout on each test.
- The root `npm run lint` covers this folder with a parser from the TypeScript 3.7 era.  Don't use `import type`, `catch (e: unknown)` or labelled tuples.
- `../support` is shared with *test/integration-front*.  Run both suites after changing it.
- `tsc` does not delete old output.  After renaming or removing a test file, delete `dist/`, or the old test still runs.
- `session.octaveHostPath` exists so that the fake can replace `octave-host`, and `OO_CONFIG_PATH` so that a developer's `config.hjson` stays out.

## Checking that a test can fail

A new test should fail when the behaviour it covers is broken.  Break the production code temporarily, run the suite, then restore it.  Known examples:

| Break | Expected failure |
|---|---|
| In `session-impl.js`, don't commit when destroying a session | The saved-file and SIGTERM tests |
| In `octave-session.js`, don't call `interrupt()` for an `interrupt` message | Only "a signal interrupts a running command" |
| In `session-manager.js`, ignore `maxSessions` | Only "a session waits in the queue while the server is full" |
| In `app.js`, don't call `sessionManager.terminate` in `doExit` | Only the SIGTERM test, by timing out |
| In `session-cgroup.js`, don't write to `cgroup.kill` | The *cgroups\** tests that leave a process behind |
| In `session-impl.js`, don't wait for `_cgroup.destroy` in `destroy` | Only "files are committed first when the client leaves, and then the group is removed before unmounting" |
| In `maintenance-request-manager.js`, count replies to any request ID | "late replies and replies to other requests don't count" and the rest of its file, because the server exits, and two tests in `maintenance-manager.test.ts` |
| In `maintenance-request-manager.js`, don't raise the priority after approval | The tests that a server in maintenance refuses others: `maintenance-approved.test.ts`, "SIGUSR1 during maintenance…", and "of two servers that ask one after the other…" |
| In `stop` of `maintenance-request-manager.js`, don't set `_ignoreAll` | The two "after SIGUSR1, … refuses nobody" tests, and "a stopped server does not answer…" |
| In `stop` of `maintenance-request-manager.js`, don't clear `_responses` | "after SIGUSR1, a server that was asking for maintenance does not exit by itself", and "a stopped server does not answer…" |
| In `doExit` of `main-pool.js`, don't clear `maintenanceTimer` | Only "SIGUSR1 during maintenance lets the open session end, and then the server stays" |
| In `_subscribe` of `redis-messenger.js`, don't catch errors | In the maintenance tests, only "malformed messages do no harm", and the check after that file's last test |
