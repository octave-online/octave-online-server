Front Server Integration Tests
==============================

Uses the *front* server as the web client does, over Socket.IO and HTTP.  Runs it with the real *back-master* and a private Redis, MongoDB and Git server.  A fake replaces GNU Octave.

Requires Node 22, `git` with `git-daemon`, and `valkey-server` and `valkey-cli`, or `redis-server` and `redis-cli`, on the `PATH`.  From the top-level directory:

	$ (cd shared && npm ci)
	$ (cd back-filesystem && npm ci)
	$ (cd back-master && npm ci --ignore-scripts)
	$ (cd front && npm ci && npm run build)
	$ (cd test/integration-front && npm ci && npm test)

Rebuild *front* after changing it.  `--ignore-scripts` skips a native module that does not compile on Node 22 and that the tests replace.

The first run downloads MongoDB.  To use an installed one, set `MONGOMS_SYSTEM_BINARY` to the path of `mongod`.

Your `config.hjson` is not read.  Each test file starts its own servers on free ports.  When a test fails, their logs are printed.  To run one file:

	$ npm run build && node --test dist/integration-front/src/session.test.js

Before changing the tests or the harness, read `DESIGN.md`.
