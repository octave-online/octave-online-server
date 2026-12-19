Octave Online Server: Mock Back Server
======================================

A stand-in for *back-master* that fakes Octave and the file system, so that the front server and client can be tested without Octave, Git, or sandboxing.  It speaks the same Redis protocol, using the same `@oo/shared` code as the front server.

Redis is required, with expiration events enabled (`notify-keyspace-events Ex`).  Make sure `config.hjson` points `redis.hostname` at your instance.

	$ (cd shared && npm install)
	$ (cd back-mock && npm install && npm run build)
	$ redis-server --save "" --notify-keyspace-events Ex
	$ (cd back-mock && DEBUG=* npm start)

Then run the front server as usual instead of *back-master*.

## Fake commands

- `x = 5` / `x = 5;` / `x`: numeric variables (updates the workspace panel)
- `clc`, `exit`
- `plot...`, `sombrero`, `fplot`: send a fixed SVG plot
- `pause(n)`: delays the prompt by n seconds
- `error("msg")`: stderr
- `bigoutput`: 50 KB of output, exercising the Redis attachment path
- anything else is echoed to stdout

Files are kept in memory, per user or bucket, for the life of the mock process.  Buckets creation, uploads (`siofu_*`), and `commit` are not implemented.

## Tests

Both commands are run from this directory and compile the TypeScript first.  `npm test` runs the pure handler tests (Node's built-in test runner; no external services).  `npm run test:redis` runs an integration test that plays the front server's role; it needs a Redis instance and a running mock (`npm start`).
