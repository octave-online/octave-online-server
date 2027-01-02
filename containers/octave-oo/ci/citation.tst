## citation() in the installed Octave.  The site octaverc overrides citation
## so that Octave Online's citation is printed after GNU Octave's CITATION
## file, and the citations of packages keep their original output.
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

## citation () prints the CITATION file of GNU Octave, then Octave Online's.
%!test
%! out = run_installed ('citation ()');
%! gnu = strfind (out, "To cite GNU Octave in publications use:");
%! oo = strfind (out, "To cite Octave Online in publications use:");
%! assert (! isempty (gnu), "%s", out);
%! assert (! isempty (oo), "%s", out);
%! assert (gnu(1) < oo(1), "%s", out);
%! assert (! isempty (strfind (out, "author    = {Shane F. Carr}")), "%s", out);
%! assert (! isempty (strfind (out, "url       = {https://octave-online.net/}")), "%s", out);

## citation ("octave") is the same as citation ().
%!test
%! out = run_installed ('citation ("octave")');
%! assert (! isempty (strfind (out, "To cite GNU Octave in publications use:")), "%s", out);
%! assert (! isempty (strfind (out, "https://octave-online.net/")), "%s", out);

## Octave Online's citation is not added to the citations of packages.
%!test
%! out = run_installed ('try, citation ("struct"); catch err, puts (err.message); end_try_catch');
%! assert (isempty (strfind (out, "octave-online.net")), "%s", out);

## Input validation is the same as in GNU Octave's citation.
%!test
%! out = run_installed ('try, citation (1); puts ("no-error"); catch err, puts (err.message); end_try_catch');
%! assert (! isempty (strfind (out, "citation: PACKAGE must be a string")), "%s", out);

## An unknown package is reported the same way as in GNU Octave's citation.
%!test
%! out = run_installed ('try, citation ("__OO_NO_SUCH_PKG__"); puts ("no-error"); catch err, puts (err.message); end_try_catch');
%! assert (! isempty (strfind (out, "is not installed")), "%s", out);
