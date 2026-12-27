## Usage: run_ci_tests.m TEST_LIST SRC_DIR BUILD_DIR LOG_DIR
##
## Runs the tests named in TEST_LIST (see that file for the format) and exits
## with a nonzero status if any of them fail.

1;

function [ok, row] = run_one (file, strict, log_fid)
  saved_dir = pwd ();
  saved_path = path ();
  unwind_protect
    ## The test helpers and data files are found relative to the test.
    dir = fileparts (file);
    [~, dir_name] = fileparts (dir);
    if (! strncmp (dir_name, "@", 1))
      cd (dir);
    endif
    [p, n, xf, xb, sk, rtsk, rgrs] = test (file, "quiet", log_fid);
  unwind_protect_cleanup
    cd (saved_dir);
    path (saved_path);
  end_unwind_protect

  failed = n - p - xf - xb;
  skipped = sk + rtsk;
  if (failed > 0)
    result = "FAIL";
  elseif (n == 0 && (strict || skipped == 0))
    result = "NO TESTS RAN";
  elseif (strict && skipped > 0)
    result = "SKIPPED";
  else
    result = "ok";
  endif
  ok = strcmp (result, "ok");
  row = {result, p, n, failed, xf + xb, skipped};
endfunction

args = argv ();
[list_file, src_dir, build_dir, log_dir] = args{:};

log_fid = fopen (fullfile (log_dir, "ci-tests.log"), "wt");
summary = {"### Octave Online tests", "", ...
           "| Test | Result | Pass | Total | Fail | Known | Skipped |", ...
           "|---|---|---|---|---|---|---|"};
failures = 0;

lines = strsplit (fileread (list_file), "\n");
for i = 1:numel (lines)
  words = strsplit (strtrim (lines{i}));
  if (isempty (words{1}) || words{1}(1) == "#")
    continue;
  endif
  strict = strcmp (words{1}, "strict");
  pattern = words{end};

  root = src_dir;
  if (strncmp (pattern, "ci:", 3))
    root = fileparts (list_file);
    pattern = pattern(4:end);
  elseif (regexp (pattern, '\.cc$', "once"))
    root = build_dir;
    pattern = [pattern "-tst"];
  endif
  files = glob (fullfile (root, pattern));

  if (isempty (files))
    summary{end+1} = sprintf ("| %s | MISSING | | | | | |", words{end});
    printf ("MISSING       %s\n", words{end});
    failures++;
  endif
  for j = 1:numel (files)
    name = files{j}(numel (root) + 2 : end);
    [ok, row] = run_one (files{j}, strict, log_fid);
    failures += ! ok;
    printf ("%-13s %s (%d/%d, %d failed, %d known, %d skipped)\n",
            row{1}, name, row{2:end});
    summary{end+1} = sprintf ("| %s | %s | %d | %d | %d | %d | %d |",
                              name, row{:});
    fflush (stdout);
  endfor
endfor
fclose (log_fid);

fid = fopen (fullfile (log_dir, "summary.md"), "wt");
fprintf (fid, "%s\n", summary{:});
fclose (fid);

if (failures > 0)
  printf ("\n%d test file(s) failed.  Details:\n\n", failures);
  puts (fileread (fullfile (log_dir, "ci-tests.log")));
  exit (1);
endif
