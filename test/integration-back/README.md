Back Server Integration Tests
=============================

Runs *back-master* as a child process against a private Redis and Git server.  A fake replaces GNU Octave, and the test runner plays the front server's role, and that of other back servers, over Redis.  Only `session.implementation: unsafe` is covered.

Requires Node 22 or 18, `git` with `git-daemon`, and `valkey-server` and `valkey-cli`, or `redis-server` and `redis-cli`, on the `PATH`.  From the top-level directory:

	$ (cd shared && npm ci)
	$ (cd back-filesystem && npm ci)
	$ (cd back-master && npm ci --ignore-scripts)
	$ (cd test/integration-back && npm ci && npm test)

`--ignore-scripts` skips building the native garbage collection statistics module, which the tests replace and which does not compile on Node 22.  Your `config.hjson` is not read, and the Google Cloud packages are never loaded.

Each test file starts its own Redis, Git server and back server on free ports.  When a test fails, the logs of these processes are printed.  To run one file:

	$ npm run build && node --test dist/integration-back/src/session.test.js

## With real Octave

The same tests also run with GNU Octave, if it is built with the patches in *back-octave* and *octave-host* is installed:

	$ OO_TEST_OCTAVE_HOST=/usr/local/bin/octave-host npm test

CI does this in the *octave-oo* image.

## Changing the tests

The fake Octave and the process, Redis, Git and event-recording helpers are in *test/support*, which is shared with *test/integration-front*.

Before changing the tests or the harness, read `DESIGN.md`.

## TODO

- Test `session.implementation: selinux`: the sandbox command line, cgroups, and file system limits.
