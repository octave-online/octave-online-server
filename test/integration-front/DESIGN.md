Design of the Front Server Integration Tests
============================================

For agents and people changing these tests or the code they exercise.  `README.md` says how to run them; this file records what the code alone doesn't tell you.  When a change makes a statement here false, update it in the same commit.

## Scope

The system under test is the **front server** and its **Socket.IO** and HTTP protocol, as the web client uses it.  Behind it runs the real *back-master*, so these tests also cover the path that a user's action takes through the whole server.  Only Octave is fake.

	test  <-- Socket.IO / HTTP -->  front  <-- Redis -->  back-master  <-- stdio -->  fake octave-host
	                                  |                       |
	                               MongoDB               Git server

*test/integration-back* covers the other protocol, Redis, by taking the front server's place.  Test new behaviour in both when both protocols carry it: a bug can hide when front and back make the same wrong assumption.

What Octave itself does belongs in *test/integration-back*, which also runs with real Octave.  Front never talks to Octave, so these tests need only enough of it to cause what front has to handle, and should pass with any Octave.

Focus on well-formed input: what the web client sends, in an order that a user can cause.

Not covered:

- The browser client.  The tests send what it sends.
- Sandboxing.  Only `session.implementation: unsafe` is used.
- Google sign-in, sending email, ReCAPTCHA, Patreon, and zip archives, which need outside services.

## Where things are

| To change | Look in |
|---|---|
| Starting and stopping the servers, the test config, `guest()`, `user()`, `useStack` | `src/support/stack.ts` |
| The two Socket.IO clients | `src/support/client.ts` |
| Signing in | `src/support/users.ts` |
| `npm start` | `src/start.ts` |
| The private MongoDB | `src/support/mongo.ts` |
| Starting back-master, and the config it needs | `../support/back.ts` |
| Fake Octave statements | `../support/fake-octave.ts` |
| Events, `waitFor` and `waitForOutput` | `../support/recorder.ts` |
| Child processes, waiting on their logs, cleanup | `../support/processes.ts` |
| The private Redis and `redis.cli()` | `../support/redis.ts` |
| The private Git server | `../support/git.ts` |

Each `src/*.test.ts` covers one area.  A new test goes in the file for its area and is declared with the function returned by `useStack()`, which prints the server logs on failure.  Pass it settings that the whole file needs; they replace those in `Stack.writeConfig`.  Plain `node:test` is only for tests without a stack, such as `config.test.ts`.

## Invariants

Each of these prevents a flaky or misleading test.

**Isolation**

- Each test file has its own servers, ports and temporary directory.  `node --test` runs files in parallel, so never hard-code a port or a path.
- Get every server's port from `getFreePort()`, not by listening on port 0 and closing.  A server starts seconds after its port is chosen, and the system often gives a closed port out again, so front failed with `EADDRINUSE`.
- Tests in one file run in order and share a stack.  Start each with a new session, give each user a unique name, because accounts and files last as long as the stack, and don't rely on an earlier test.
- Every server process gets `OO_CONFIG_PATH`.  Without it, a developer's `config.hjson` would leak into the tests.
- Everything on disk is in `<os.tmpdir()>/oo-integration-front-XXXXXX/`, removed when the stack stops.

**Waiting**

- Wait for an event or a log line, not for a length of time.  The exception is asserting that something does *not* happen (see the `skipCreate` test).
- Every wait has its own timeout, shorter than `--test-timeout`, so that the failure names what was missing and the stack is still stopped.
- `Client.waitFor` returns each event once.  It can return an event that arrived before the call, so pass a predicate (or use `waitForPrompt` or `skip`) when an earlier event of the same name could match.
- Octave prints in pieces: `x = 5` can arrive as `x = ` and `5`.  Use `waitForOutput`, or `output` after the next prompt, not a single `data` event.
- Use `stack.leave()` before a user comes back.  Their files are pushed after the page closes, and a new session doesn't wait for that (octave-online/private#21).
- To assert the order of events, compare their positions in `client.events`; the order of `waitFor` calls proves nothing.
- A process that exits without being stopped or killed by the test fails pending and later waits, and the test running then or next.
- After the last test, `useStack` opens one more session, so that a crash caused by that test's disconnect still fails the file.
- Only one mechanism should be able to pass a test.  For example, the back server also ends a session that is idle, so a test about expiry must check the reason, which `stack.sessionEnded()` returns.
- The time and output limits are set far out of the way.  A test about a limit sets it for its whole file.

**Octave**

- Use only statements that the fake understands, listed in `../support/fake-octave.ts`.  *test/integration-back*'s `DESIGN.md` says how to add one.
- Don't depend on its timing, or on what else is in the workspace: real Octave can take over 2 s to start, and sets `ans`.

**Protocol**

- Send `init` only after receiving the server's `init`, as `stack.open()` does.  Earlier, front isn't listening for it.
- Send every event with a payload, as the web client does; `Client.send` defaults to `{}`.  Only `malformed.test.ts` leaves it out.
- Wait for the first socket's `prompt` before a second one joins the session.  Closing either socket ends the session for both.
- A socket that joins a live session gets `prompt` as `{}`, without a `line_number`.
- Guests get no `user` event (the file list) unless they ask with `list`.

## Decisions that look odd

| Decision | Reason | Don't |
|---|---|---|
| The real back-master, not a mock of it | A mock was used at first, and had already drifted: it sent guests a file list, and different errors | Mock anything but Octave |
| Accounts are made with the link from an email, which the test signs itself | It is what a real user does.  Only what an administrator would change is written to MongoDB directly. | Insert users into MongoDB |
| Real Redis, MongoDB and Git | Pub/sub, Lua scripts, key expiry, queries and merges are part of what is tested | Swap in fakes |
| Redis is queried with `valkey-cli` or `redis-cli` | No extra dependency | Add a Redis client package |
| MongoDB is downloaded by an npm package, while Redis and Git must be installed | Debian, Ubuntu and AlmaLinux package Redis or Valkey, and Git, but not MongoDB.  `mongodb-memory-server-core` is a community package, not MongoDB's, but we use it only to download the official `mongod`.  It also gives everyone the same version. | Require an installed `mongod`, which means adding MongoDB's package repository on every machine |
| MongoDB itself, not a compatible server | DocumentDB and FerretDB are separate implementations on PostgreSQL, not forks as Valkey is, so a test could pass where MongoDB fails.  Ubuntu's DocumentDB package also lacks the gateway that clients connect to (December 2026). | Swap one in, unless production does |
| `mongod` runs through our own `Proc`, not `MongoMemoryServer` | One way to log, detect crashes and clean up | |
| Startup waits for `i18next initialized`, not only `/ping` | `/` can return 500 before translations load | Drop the log wait |
| Redis startup waits for its log, not only `PING` | Another server may have taken the port and would answer | Replace with a `PING` loop |
| `expiry`, `idle`, `limits` and `restart` are separate files | They kill servers or use short times, which would make other tests flaky | Merge them, or shorten times elsewhere |
| `expiry.test.ts` kills back-master with `SIGKILL` | On `SIGTERM` it says goodbye ("Server Maintenance"), so nothing expires | Use `stop()` |
| The disconnect test allows 5 s | Well under `redis.expire.timeout` (16 s), so expiry can't pass it | Raise the deadline near 16 s |
| socket.io-client v2 as well as v4 | The web client uses v4, but pages loaded before it did use v2 | Remove v2 while the server allows it (`allowEIO3`) |
| `front.static_path: client/app` | Has the `privacy.txt` that front needs, without building the client | Point at `client/dist` |

*test/integration-back*'s `DESIGN.md` explains the choices about Git and the modules that back-master must not load.

## Constraints on the code

- *test/integration-back* compiles `../support` too.  Keep it free of npm dependencies, and run both suites after changing it.
- The root `npm run lint` covers this folder (but not `front/`), with a parser from the TypeScript 3.7 era.  Don't use `import type`, `catch (e: unknown)` or labelled tuples.
- The tests run the compiled `front/dist`.  After editing `front` sources, rebuild it, or you are testing old code.
- `tsc` does not delete old output.  After renaming or removing a test file, delete `dist/`, or the old test still runs.
- `OO_CONFIG_PATH` is read in `shared/config.js`.  It exists for these tests but is a supported setting (root `README.md`).

## Checking that a test can fail

A new test should fail when the behaviour it covers is broken.  Break the production code temporarily, run the suite, then restore it.  Known examples:

| Break | Expected failure |
|---|---|
| In `shared/redis-queue.js`, emit each message as soon as it loads | Only "large output arrives whole, before the prompt" |
| In `front/src/socket_connect.ts`, don't call `destroyD` on disconnect (rebuild `front`) | "disconnecting removes the session from Redis", and tests that use `stack.leave()` |
| In `front/src/client_messages.ts`, remove a field from a schema, or make its type stricter (rebuild `front`) | "front keeps every field that the web client sends" |
| In `client/app/js/client.js`, add a field to a message | "the messages in this file are the ones in the web client's source code" |

After changing the harness, also run the suite repeatedly, including while the CPU is busy, and check that a failed run leaves no server process behind.
