Back Server Integration Tests
=============================

Runs *back-master* as a child process against a private Redis and Git server.  A fake replaces GNU Octave, and the test runner plays the front server's role, and that of other back servers, over Redis.  Most tests use `session.implementation: unsafe`.  The *cgroups\** tests use `selinux`.

Requires Node 22 or 18, `git` with `git-daemon`, and `valkey-server` and `valkey-cli`, or `redis-server` and `redis-cli`, on the `PATH`.  From the top-level directory:

	$ (cd shared && npm ci)
	$ (cd back-filesystem && npm ci)
	$ (cd back-master && npm ci --ignore-scripts)
	$ (cd test/integration-back && npm ci && npm test)

`--ignore-scripts` skips building the native garbage collection statistics module, which the tests replace and which does not compile on Node 22.  Your `config.hjson` is not read, and the Google Cloud packages are never loaded.

Each test file starts its own Redis, Git server and back server on free ports.  When a test fails, the logs of these processes are printed.  To run one file:

	$ npm run build && node --test dist/integration-back/src/session.test.js

## With control groups

The *cgroups\** tests need `cg2util` and `cg2exec` (see *back-master/README.md*) and a systemd user session that can delegate the `cpu`, `memory` and `pids` controllers.  Elsewhere, such as in CI, they are skipped with the reason.  They do not need root.  If the programs are not in */usr/local/bin*:

	$ OO_TEST_CG2TOOLS=/path/to/bin npm test

They use the real */usr/bin/sandbox* if it works and can run the Octave host; otherwise, a fake one.  It hides the home directory and */tmp*, so it can't run the fake Octave from a repository there.  With real Octave and our SELinux policy, in directories that the sandbox can read:

	$ OO_TEST_OCTAVE_HOST=/usr/local/bin/octave-host npm test

The output says which sandbox was used.  The real one leaves directories named */tmp/.sandbox\** behind.

Each of these files runs its back server in a systemd unit that is limited to 1.5 GB of memory.

## With real Octave

The same tests also run with GNU Octave, if it is built with the patches in *back-octave* and *octave-host* is installed:

	$ OO_TEST_OCTAVE_HOST=/usr/local/bin/octave-host npm test

CI does this in the *octave-oo* image.

## Changing the tests

The fake Octave and the process, Redis, Git and event-recording helpers are in *test/support*, which is shared with *test/integration-front*.

Before changing the tests or the harness, read `DESIGN.md`.

## TODO

- Test the parts of `session.implementation: selinux` that are replaced now: the file system limits, and the sandbox in CI.
