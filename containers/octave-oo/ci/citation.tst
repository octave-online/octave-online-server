## Tests for Octave Online's citation override, using the installed Octave.
## The site octaverc is not loaded in the build tree where run-octave lives.

%!function out = run_installed (code)
%!  octave = getenv ("OO_OCTAVE");
%!  assert (! isempty (octave), "OO_OCTAVE is not set");
%!  cmd = sprintf ("%s --no-init-file --silent --eval '%s' 2>&1", octave, code);
%!  [status, out] = system (cmd);
%!  assert (status == 0, "exit status %d:\n%s", status, out);
%!endfunction

%!test
%! out = run_installed ('citation');
%! assert (! isempty (strfind (out, "GNU Octave")));
%! assert (! isempty (strfind (out, "Octave Online")));
%! assert (! isempty (strfind (out, "title     = {{Octave Online}: Cloud IDE for GNU Octave}")));
%! assert (! isempty (strfind (out, "author    = {Shane F. Carr}")));
%! assert (! isempty (strfind (out, "year      = {2022}")));
%! assert (! isempty (strfind (out, "url       = {https://octave-online.net/}")));

%!test
%! a = run_installed ('citation ()');
%! b = run_installed ('citation ("octave")');
%! assert (strcmp (a, b));

%!test
%! out = run_installed ('try, citation (1); catch err, puts (err.message); end_try_catch');
%! assert (! isempty (strfind (out, "citation: PACKAGE must be a string")));

%!test
%! out = run_installed ('try, citation ("__NOT_A_VALID_PKG_NAME__"); catch err, puts (err.message); end_try_catch');
%! assert (! isempty (strfind (out, "citation: package '__NOT_A_VALID_PKG_NAME__' is not installed")));
