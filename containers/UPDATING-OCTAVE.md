Updating GNU Octave
===================

How to move Octave Online Server to a new version of GNU Octave.  Written for the next agent or person who does it, after the update from 9.3 to 11.3 in December 2026.  Commands use that update as the example; replace the hashes and numbers.

If you learn something new, or a step here turns out to be wrong, change this file in the same pull request.

> This file is in *containers/* on purpose.  A change to *back-octave/* or *containers/octave-\*/* gives the images a new tag and rebuilds them, even if it is only documentation.

## Overview

| Step | Result |
|---|---|
| 1. Choose the new base | A changeset on Octave's `stable` branch |
| 2. Merge our changesets | One changeset with the raw merge, one that fixes it |
| 3. Review what is new in Octave | More changesets, each with one purpose |
| 4. Update the packages | *containers/octave-pkg* |
| 5. Export the changesets and update the images | *back-octave/oo-changesets*, *containers/octave-\** |
| 6. Test | "Octave images" and the integration tests pass |
| 7. Measure memory | Private memory per session, compared with the old version |
| 8. Deploy | Servers first, then the image |

Start step 4 and the build of *octave-stable* early, because they don't depend on our changesets.

**Updating to Octave 12?**  Some of our changesets probably have to be dropped or rewritten.  [Read this list](#octave-12-drop-or-rewrite-465-to-470) before step 2.

## Names for changes

Our changes to Octave are Mercurial changesets, but they are stored in this Git repository as patch files.  Use these names in messages, documents, and pull requests, so that it is clear which repository you mean:

| Write | Meaning |
|---|---|
| 463 | One of our changesets, by the number of its patch file in *back-octave/oo-changesets*.  The usual way to talk about it. |
| 463 `51e3488029ea` | The same, with its Mercurial hash.  Use this the first time you mention it, and in tables. |
| `9cd703bece3f` (12 digits) | A changeset from Octave itself, such as the base.  These have no number. |
| commit `67c5526` (7 digits) | A Git commit in this repository |
| #106 | A pull request or issue in this repository |

- **"Changeset" means Mercurial, "commit" means Git.**  A "patch file" is an exported changeset.
- **The numbers exist only in this repository.**  Mercurial doesn't know them, so `hg` commands need the hash.
- **Give a changeset its number when you plan it.**  If you change it later, it keeps the number but gets a new hash, and so do all changesets after it.
- **Each new Octave version starts at a multiple of ten, with at least one unused number before it.**  If the last changeset is 470, start at 480.  If it is 479, start at 490.
- **Never use Mercurial's own revision numbers**, such as `12345` in `12345:9cd703bece3f`.  They are different in every clone.

## Ask the maintainer

Don't decide these alone:

- Which changeset to use as the new base.
- Every changeset and every commit.  Show the diff and the test results.
- Which packages load at startup, and whether to drop a package that no longer builds.
- Any change to one of Octave's own functions.  Avoid these: they make every later merge harder.  First look for a fix in *back-master*.
- Anything that uses more memory per session.  Many sessions share a host.

## 1. Choose the new base

Our base is a changeset on `stable`, usually its tip, which has fixes that aren't released yet.

Keep one bare clone of Octave, and make a share of it for each piece of work:

```bash
$ hg clone -U https://hg.savannah.gnu.org/hgweb/octave octave.hg
$ hg share -U octave.hg octave-11.3
$ cd octave-11.3 && hg update 9cd703bece3f
```

- **Never run `hg update` in the bare clone.**  It holds the history for all shares, and several people or agents may be using it.  Update, build, and commit only in shares.  Changesets that you commit in a share are stored in the bare clone.
- `hg share` is an extension that comes with Mercurial.  Turn it on with `share =` under `[extensions]` in *~/.hgrc*.
- Clone from Savannah, as above.  Cloning from `hg.octave.org` stopped partway through.

For the base:

- Write down its hash, and how far it is from the last release.
- Read *etc/NEWS.\*.md* for every version since the old base, not only the newest.

## 2. Merge our changesets

The bare clone must contain our last changeset, 452 in this example.  If it doesn't, update a new share to the old base, and `hg import` the patch files listed in *containers/octave-oo/Dockerfile* in the same order.  The hashes may then differ from the ones in the file names, so use the new ones from here on.

If the clone already had our last changeset, **check that it contains all the others.**  If two changesets were made from the same one, merging the last of them loses the other without any error.  List what the last one contains, and compare it with the Dockerfile:

```bash
$ hg log -r "ac291d92e680::91e6123e395a" -T "{node|short} {desc|firstline}\n"    # our changesets for 11.3, from 460 to 470
```

### Octave 12: drop or rewrite 465 to 470

465 to 470 fix or work around problems in Octave itself, which may have its own fixes by then.  This was the state on 2 January 2027:

| Changeset | In Octave's development branch? | For Octave 12 |
|---|---|---|
| 465 `1a3fe5e7aec0`: memory of empty lists of parentheses | Yes, as `ac99cc834572` | Drop it. |
| 466 `0c20fa1cba92` and 467 `b87aa355fbe7`: size of tokens | Not yet.  We offered them, and a reviewer posted [a revised version](https://octave.discourse.group/t/reducing-memory-allocations-during-octave-startup/7983/7). | Drop them.  If Octave has neither version by then, use the revised one instead. |
| 468 `2a5093fb9bc7`: memory of code parsed during startup | No | Drop it at first.  In step 7, measure how much it still saves, and bring it back only if it is worth it. |
| 469 `af50a11ffb11`: freeze on lines like `disp ...` | No, but [bug #68441](https://savannah.gnu.org/bugs/?68441) has two patches with the same fix. | Keep it for the merge.  In the second changeset, undo its change to *lex.ll* and run *test/json-link/session.tst*.  If that passes, Octave has fixed the bug, and only the test has to stay. |
| 470 `91e6123e395a`: memory of optimization functions loaded at startup | No | If Octave's own *scripts/optimization/fzero.m* has no `PKG_ADD` lines any more, drop it.  Otherwise keep it. |

**To drop a changeset, undo it before the merge:** update a share to 470, run `hg backout -r <hash>`, starting with the newest, and use the result instead of 470 for the merge and the checks below.  In a trial, this worked without conflicts.

**Don't lose our changes to *interpreter.cc*,** which start the JSON link.  (468 also changes this file, and *interpreter.h*.)  Octave has moved both files from *libinterp/corefcn* to *liboctinterp/interp*, but Mercurial doesn't know that.  If `hg merge` asks about them, leave them unresolved (`u`).  Our changes are then in the old files, which are no longer compiled.  In the second changeset, copy them to the new files by hand, and delete the old ones.

### The merge

**First changeset (460): the raw merge**, with conflict markers.  It doesn't compile, but anyone can repeat it and see that nothing else was changed.

```bash
$ hg update 9cd703bece3f                        # the new base; it must be the first parent
$ hg merge --tool :merge3 -r ca1aed6dc73a       # 452, our last changeset; exits with 1 if there are conflicts
$ hg resolve --mark --all                       # changes no files
$ hg commit
```

Then check two things before you continue:

1. Repeat the first two commands in another share.  `hg diff -r <hash of 460>` must print nothing.
2. Outside the files with conflicts, the merge must not have altered our changes.  This script compares the added and removed lines of each file:

   ```python
   import subprocess
   def load(old, new):
       files, name = {}, None
       out = subprocess.run(["hg", "diff", "-r", old, "-r", new], capture_output=True).stdout
       for line in out.decode(errors="replace").splitlines():
           if line.startswith("diff "):
               name = line.split()[-1]
               files[name] = []
           elif line[:1] in ("+", "-") and not line.startswith(("+++ ", "--- ")):
               files[name].append(line)
       return files
   before = load("5854a65df8f5", "ca1aed6dc73a")    # old base, 452
   after = load("9cd703bece3f", "ac291d92e680")     # new base, 460
   print(sorted(f for f in before.keys() | after.keys() if before.get(f) != after.get(f)))
   ```

   It must list only files that had conflicts.

**Second changeset (461): fix the conflicts**, and nothing more than it takes to compile and pass *containers/octave-oo/ci/test-list.txt*.  In the update to 11.3:

- 6 files had conflicts: *configure.ac*, *qt-interpreter-events.cc*, *syscalls.cc*, *options.h*, *usage.h* and *test/Makefile.am*.
- 4 tests expected text that Octave had changed.  Check that only the text is different before you change a test.
- *options.h* needed new numbers for the whole list, because every option must have a unique one.

To build locally, use the `configure` line from *containers/octave-stable/Dockerfile*.  *test/json-link/README.md* in the patched Octave source explains the JSON link and its tests.

## 3. Review what is new in Octave

A clean merge doesn't mean that everything still works.  Look for:

| Look for | Why | Example in 11.3 |
|---|---|---|
| New virtual methods in *event-manager.h* | *octave-json-link.h* may have to implement them | None |
| New arguments and options of functions that use the JSON link | The link drops what it doesn't know, without an error | `urlread` got a timeout, user agent and password |
| New functions that start or end processes | We remove `fork` | `_Exit` was added and had to be removed |
| New dependencies in *configure.ac* | *containers/octave-deps* | `fast_float` |
| Changes to how parsed code is stored | Memory of every session | See step 7 |

Make one changeset for each change.

### New messages or fields on the JSON link

*back-master* forwards messages from Octave to the front server and the clients unless `_handleMessage` in *back-master/src/octave-session.js* returns early.  So before you add a field:

- Check who receives it.  The new URL options contain passwords, so *back-master* had to stop forwarding `request-url` **before** the new image could be deployed.
- Do all checks in *back-master*.  Users can run any code in the Octave process, so a check there protects nothing.
- Keep it optional.  Old and new servers run at the same time during a deployment, and some users keep an old client open for months.

## 4. Update the packages

- Find the newest version that supports the new Octave in <https://gnu-octave.github.io/packages/packages.json>, and use the URL given there.  For what to add or drop, see *octave-pkg/README.md*.
- For each package: install it, load it in a new session, call one function with a known result, and read the warnings.  A package can install and still fail to load.
- **Look for `shadows a core library function`.**  Such a package must not load at startup, because it changes the result of Octave's own functions.  `statistics` 2.1.5 shadows `corr`, so it moved to the on-demand list in *octaverc.m*.  Users have to be told about a change like that.
- **Look for new dependencies between packages.**  `statistics` now needs `datatypes`, which has 28 names in common with `tablicious`.
- **C++ standard:** Octave 11 needs C++17.  `ltfat` asks for C++11 and needs a small fix in the Dockerfile.
- `interval`, `video`, `netcdf` and `mapping` need libraries that you may only have in the image.  Let CI decide.

This step is a good one to give to a cheaper subagent.  Compare its versions and URLs with *packages.json* yourself.

## 5. Export the changesets and update the images

Export each changeset to its own patch file.  Its name has the number (see "Names for changes") and the hash:

```bash
$ hg export -r 052a9ce2feff -o 462-052a9ce2feff.hg.patch
```

If you change a changeset, export all later ones again, because their hashes change too.

Before you push, import all files in order on top of the new base, and check that the source is the same as in your last changeset.  Do this in a temporary clone, not in a share: `hg import` turns the merge into a normal changeset, so 460 and all later ones get new hashes, and a share would add these copies to the bare clone.

```bash
$ hg clone -r 9cd703bece3f octave.hg octave-check
```

| File | Change |
|---|---|
| *octave-stable/Dockerfile* | New base, and `configure` flags if needed.  Keep the old lines as comments. |
| *octave-oo/Dockerfile* | New list of patch files.  Keep the old one as a comment. |
| *octave-deps/Dockerfile* | New dependencies |
| *octave-pkg/Dockerfile*, *octaverc.m* | Packages |

Push the change to *octave-stable* first.  CI then builds that image while you work on the changesets.  That run fails in *octave-oo*, because the old patch files don't apply to the new base; this is expected.

The images are built with `--without-curl`.  Octave Online sends URL requests over the JSON link, and `pkg install -forge` works that way too.

## 6. Test

| Test | Where | Notes |
|---|---|---|
| *octave-oo/ci/test-list.txt* | "Octave images" workflow | Must pass before the image is published.  With `strict`, a skipped test fails too. |
| `make check` | Same workflow, for information only | Compare it with a build without your change.  Locally, 5 tests fail if Ghostscript isn't installed. |
| *test/integration-back* with real Octave | Starts by itself after "Octave images" | Check that it **ran**: a skipped job looks like success at first glance. |
| *test/integration-back* and *test/integration-front* with the fake Octave | "Node.js CI" workflow | If real Octave behaves differently, change *test/support/fake-octave.ts* and the tests. |
| Manual test plan | *README.md* in the top-level directory | The client has no automated tests. |

In December 2026, CI took about 80 minutes from scratch, and about 32 if only the patch files changed.

You can run the tests in *test-list.txt* without Docker: set `RUN_FULL_CHECK=false` and the variables at the top of *octave-oo/ci/run-tests.sh*.  *installed.tst* and *java.tst* test the installed image, so leave these to CI.

If only *java.tst* fails, suspect the limit on address space (`selinux.prlimit.addressSpace`).  With Octave 11, the threads of Java used it up, and `MALLOC_ARENA_MAX=2` in *back-master/src/session-impl.js* fixed that.  *java.tst* must use the same value.

## 7. Measure memory

No test covers this, and 11.3 more than doubled it.  Compare the old and the new image on the same machine:

1. Start Octave through `octave-host`, with the environment variables from *back-master/src/session-impl.js*, and wait for the first `request-input` message.
2. Read `RssAnon` in `/proc/<pid>/status` of the Octave process.  This is the memory that sessions don't share.
3. Repeat it without packages (`--no-site-file`), to see whether Octave itself or a package has grown.

If you don't have Docker, use a temporary branch with a workflow that runs the published images.  Local builds are good enough while you work on a fix, but their numbers are different.

| Private memory at startup | 9.3 | 11.3 | 11.3 with 465 to 467 |
|---|---|---|---|
| Without packages | 8.8 MB | 16.8 MB | 10.1 MB |
| A session with our packages | 11.2 MB | 23.3 MB | 13.3 MB |

The cause was that Octave now keeps the tokens of all parsed code.  Three changesets (#112) reduce that:

- 465 `1a3fe5e7aec0`, in *pt-delimiter-list.h*: empty lists of parentheses allocate no memory.  This is the smallest change and saves the most.
- 466 `0c20fa1cba92` and 467 `b87aa355fbe7`, in *token.h*: data that few tokens have is stored separately.

468 `2a5093fb9bc7` then frees the code that was parsed during startup, except files that are still in use, for example by a function handle.  470 `91e6123e395a` avoids loading eight optimization functions at startup.

These two aren't in the table, because they were only measured in a local ARM build: a session with 12 packages went from 12.5 MB to 10.4 MB with 468, and to 8.8 MB with both.

**Measure again after the session has been idle for 10 minutes.**  If the host has */sys/kernel/mm/transparent_hugepage/enabled* set to `always`, the kernel merges the heap into huge pages after a while, which allocates the freed parts again.  468 turns this off, but only for the heap as it is after startup, because large arrays are faster with huge pages.

**468 depends on reference counts.**  It is only safe while everything that uses a parsed function, such as a handle, holds a counted reference to it.  Check this again in each update: with nested functions, a missing reference can mean that Octave reads freed memory.

In the next update, some of these can probably be dropped: see [the list for Octave 12](#octave-12-drop-or-rewrite-465-to-470).

If you can't fix a memory problem right away, the update can still be merged, but not deployed.

## 8. Deploy

- Deploy *back-master* first, or together with the image, if a message on the JSON link has changed.
- Try `edit foo.m` with a new file on a host with the SELinux sandbox.  The tests cover only `session.implementation: unsafe`.
- Tell users about packages that no longer load at startup.

## Pull requests

- Keep the update itself in one pull request, and fixes to the servers in others.  Most of them also work with the old Octave, so they can be merged and deployed first.
- Open the main one early, as a draft, with a list of what is done and what is left.
- Use the Git identity that is already configured.  Commits from the bot account fail the CLA check.

The update to 11.3:

| Pull request | Contents |
|---|---|
| #106 | Images, packages, and changesets 460 to 464 |
| #112 | Changesets 465 to 467, for memory |
| #105 | Options for URL requests in *back-master* |
| #108 | Limit on address space for Java |
| #110, #111 | `edit` and file dialogs |
| #118 | Integration tests with each new image |
