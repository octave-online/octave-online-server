Front Server Integration Tests
==============================

Runs the *front* server and *back-mock* as child processes against a private Redis, and drives them with Socket.IO and HTTP.  Only guest sessions are covered; MongoDB is not used.

Requires Node 22 and `valkey-server` and `valkey-cli`, or `redis-server` and `redis-cli`, on the `PATH`.  From the top-level directory:

	$ (cd shared && npm ci)
	$ (cd back-mock && npm ci && npm run build)
	$ (cd front && npm ci && npm run build)
	$ (cd test/integration-front && npm ci && npm test)

Rebuild *front* and *back-mock* after changing them.  Your `config.hjson` is not read: every process is started with `OO_CONFIG_PATH`.

Each test file starts its own Redis, *back-mock* and *front* on free ports.  When a test fails, the logs of these processes are printed.  To run one file:

	$ npm run build && node --test dist/integration-front/src/session.test.js

Before changing the tests or the harness, read `DESIGN.md`.
