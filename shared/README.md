Octave Online Server: Shared Utilities
======================================

This directory contains code that is shared among the client, front server, and back server.

When changing any exports here, run `npm run dtx-gen` to re-generate *index.d.ts*, which is used by the front server for TypeScript type definitions.

This code optionally sends metrics, logs, and other telemetry to Google Cloud Platform. To enable this behavior, use the npm setting `include=optional`.
