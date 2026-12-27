Design of the Front Server Integration Tests
============================================

For agents and people changing these tests or the code they exercise.  `README.md` says how to run them; this file records what the code alone doesn't tell you.  When a change makes a statement here false, update it in the same commit.

## Scope

The system under test is the **front server**: its HTTP routes, its Socket.IO protocol, and its use of Redis.  *back-mock* stands in for *back-master*, so nothing here tests Octave, Git, or sandboxing.  Only guest sessions are covered, without MongoDB.

Not covered: login, buckets, sharing, shared editing (`ot.*`, `ws.*`), uploads, `commit`, and the browser client.  The mock does not implement bucket creation, uploads or `commit`, so testing those starts in `back-mock`.

	test  <-- Socket.IO / HTTP -->  front  <-- Redis -->  back-mock
	  \________________ valkey-cli / redis-cli ____^

## Where things are

| To change | Look in |
|---|---|
| Starting and stopping the servers, `guest()`, `useStack` | `src/support/stack.ts` |
| Child processes, waiting on their logs, cleanup | `../support/processes.ts` |
| Events and `waitFor` | `../support/recorder.ts` |
| The two Socket.IO clients | `src/support/client.ts` |
| The private Redis and `redis.cli()` | `../support/redis.ts` |
| The config each stack gets | `src/support/config.ts` |
| Fake command behaviour (`exit`, `pause(n)`, `bigoutput`, ...) | `back-mock/src/handlers.ts` |

Each `src/*.test.ts` covers one area.  A new test goes in the file for its area and is declared with the function returned by `useStack()`, which prints the server logs on failure.  Plain `node:test` is only for tests without a stack, such as `config.test.ts`.

## Invariants

Each of these prevents a flaky or misleading test.

**Isolation**

- Each test file has its own Redis, mock, front server, ports and temporary directory.  `node --test` runs files in parallel, so never hard-code a port or a path.
- Tests in one file run in order and share a stack.  Start each with a new session (`stack.guest()`) and don't rely on an earlier test.
- Every server process gets `OO_CONFIG_PATH`.  Without it, a developer's `config.hjson` would leak into the tests.
- The config and Redis's working directory are in `<os.tmpdir()>/oo-integration-XXXXXX/`, removed when the stack stops.

**Waiting**

- Wait for an event or a log line, not for a length of time.  The exception is asserting that something does *not* happen (see the `skipCreate` test).
- Every wait has its own timeout, shorter than `--test-timeout`, so that the failure names what was missing and the stack is still stopped.
- `Client.waitFor` returns each event once.  It can return an event that arrived before the call, so pass a predicate (or use `waitForPrompt`) when an earlier event of the same name could match.
- To assert the order of events, compare their positions in `client.events`; the order of `waitFor` calls proves nothing.
- A process that exits without being stopped or killed by the test fails pending and later waits, and the test running then or next.
- After the last test, `useStack` opens one more session (unless the test killed the mock), so that a crash caused by that test's disconnect still fails the file.

**Protocol**

- Send `init` only after receiving the server's `init`, as `stack.open()` does.  Earlier, front isn't listening for it.
- Never send an event without a payload; `Client.send` defaults to `{}`.  A falsy payload is taken to be a large one stored separately in Redis, and the mock waits for an attachment that doesn't exist.
- Wait for the first socket's `prompt` before a second one joins the session.  Closing either socket ends the session for both.
- A socket that joins a live session gets `prompt` as `{}`, without a `line_number`.

## Decisions that look odd

| Decision | Reason | Don't |
|---|---|---|
| Real Redis, not an in-memory fake | Pub/sub, Lua scripts and key expiry are part of what is tested.  `shared` has a mock client (`redis.hostname: ""`), but it ignores every command. | Swap in a fake |
| Redis is queried with `valkey-cli` or `redis-cli` | No extra dependency | Add a Redis client package |
| Startup waits for `i18next initialized`, not only `/ping` | `/` can return 500 before translations load | Drop the log wait |
| Redis startup waits for its log, not only `PING` | Another stack's Redis may have taken the port and would answer | Replace with a `PING` loop |
| `expiry.test.ts` is a separate file | It kills the mock and uses 2 s expiry, which would make other tests flaky | Merge it, or shorten timeouts elsewhere |
| It kills the mock with `SIGKILL` | On `SIGTERM` the mock says goodbye ("Server Maintenance"), so nothing expires | Use `stop()` |
| The disconnect test allows 5 s | Well under `redis.expire.timeout` (16 s), so expiry can't pass it | Raise the deadline near 16 s |
| socket.io-client v2 as well as v4 | The web client uses v2 | Remove v2 while the web client needs it |
| `front.static_path: client/app` | Has the `privacy.txt` that front needs, without building the client | Point at `client/dist` |

## Constraints on the code

- *test/integration-back* compiles `../support` too.  Keep it free of npm dependencies, and run both suites after changing it.
- `tsc` does not delete old output.  After renaming or removing a test file, delete `dist/`, or the old test still runs.
- The root `npm run lint` covers this folder (but not `front/` or `back-mock/`), with a parser from the TypeScript 3.7 era.  Don't use `import type`, `catch (e: unknown)` or labelled tuples.
- The tests run the compiled `front/dist` and `back-mock/dist`, and `shared` directly.  After editing `front` or `back-mock` sources, rebuild them, or you are testing old code.
- `OO_CONFIG_PATH` is read in `shared/config.js`.  It exists for these tests but is a supported setting (root `README.md`).

## Checking that a test can fail

A new test should fail when the behaviour it covers is broken.  Break the production code temporarily, run the suite, then restore it.  Known examples:

| Break | Expected failure |
|---|---|
| In `shared/redis-queue.js`, emit each message as soon as it loads | Only "large output arrives whole, before the prompt" |
| In `front/src/socket_connect.ts`, don't call `destroyD` on disconnect (rebuild `front`) | Only "disconnecting removes the session from Redis" |

After changing the harness, also run the suite repeatedly, including while the CPU is busy, and check that a failed run leaves no `valkey-server`, mock or front process behind.
