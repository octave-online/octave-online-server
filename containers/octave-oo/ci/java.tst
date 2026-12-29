## Java in the installed Octave, under the address space limit that the back
## server puts on sessions.  run-octave uses the java.opts of the build tree,
## so these tests start the installed executable with a clean environment.
## MALLOC_ARENA_MAX has the value that back-master/src/session-impl.js sets.
##
## The site octaverc turns Java off.  A user can turn it on by clearing
## OCTAVE_JAVA_DIR before the first Java call, as run_with_java does.
##
## OO_OCTAVE is the installed executable, and OO_ADDRESS_SPACE is
## selinux.prlimit.addressSpace from the server configuration.

## Runs code, which must not contain single quotes, and returns its output.
%!function out = run_installed (code)
%!  limit = getenv ("OO_ADDRESS_SPACE");
%!  assert (! isempty (limit), "OO_ADDRESS_SPACE is not set");
%!  cmd = sprintf (["env -i HOME=/root PATH=/usr/local/bin:/usr/bin:/bin " ...
%!                  "LANG=C.UTF-8 LD_LIBRARY_PATH=/usr/local/lib " ...
%!                  "MALLOC_ARENA_MAX=2 " ...
%!                  "prlimit --as=%s %s --no-init-file --silent " ...
%!                  "--eval '%s' 2>&1"],
%!                 limit, getenv ("OO_OCTAVE"), code);
%!  [status, out] = system (cmd);
%!  assert (status == 0, "exit status %d:\n%s", status, out);
%!endfunction

%!function out = run_with_java (code)
%!  out = run_installed (['setenv ("OCTAVE_JAVA_DIR", ""); ' code]);
%!endfunction

## The limit is really in effect.
%!test
%! out = run_installed ('puts (fileread ("/proc/self/limits"))');
%! tok = regexp (out, 'Max address space\s+(\d+)', "tokens", "once");
%! assert (tok{1}, getenv ("OO_ADDRESS_SPACE"));

## Java is off by default.
%!test
%! out = run_installed ('try, javaObject ("java.util.ArrayList"); puts ("java=on"); catch, puts ("java=off"); end_try_catch');
%! assert (! isempty (strfind (out, "java=off")), "%s", out);

## Once turned on, Java starts and works.
%!test
%! out = run_with_java ('x = javaObject ("java.util.ArrayList"); printf ("size=%d\n", x.size ())');
%! assert (! isempty (strfind (out, "size=0")), "%s", out);

## The JVM has the maximum heap size from java.opts, -Xmx32m.
%!test
%! out = run_with_java ('r = javaMethod ("getRuntime", "java.lang.Runtime"); printf ("max=%d\n", r.maxMemory ())');
%! tok = regexp (out, 'max=(\d+)', "tokens", "once");
%! assert (! isempty (tok), "%s", out);
%! assert (str2double (tok{1}) <= 64 * 2^20, "%s", out);

## Spreadsheets still work with the io package while the JVM is running.
%!test
%! out = run_with_java ('javaObject ("java.util.ArrayList"); pkg load io; f = [tempname() ".xlsx"]; xlswrite (f, magic (3)); printf ("same=%d\n", isequal (xlsread (f), magic (3)))');
%! assert (! isempty (strfind (out, "same=1")), "%s", out);

## java.opts is in the directory that Octave reads it from.
%!test
%! out = run_installed ('f = fullfile (fileparts (which ("javaaddpath")), "java.opts"); printf ("%s: %d\n", f, exist (f, "file"))');
%! assert (! isempty (strfind (out, "java.opts: 2")), "%s", out);
