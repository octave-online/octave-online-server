## The installed Octave.  run-octave uses the startup files of the build tree,
## so these tests start the installed executable with a clean environment.
##
## OO_OCTAVE is the installed executable.

## octave-stable installs code that loads the optimization functions at every
## start.  "make install" must delete it (changeset 470).
%!test
%! cmd = sprintf (["env -i HOME=/root PATH=/usr/local/bin:/usr/bin:/bin " ...
%!                 "LANG=C.UTF-8 LD_LIBRARY_PATH=/usr/local/lib " ...
%!                 "%s --norc --silent --eval " ...
%!                 "'printf (\"loaded=%%d\\n\", mislocked (\"__all_opts__\"))' 2>&1"],
%!                getenv ("OO_OCTAVE"));
%! [~, out] = system (cmd);
%! assert (! isempty (strfind (out, "loaded=0")), "%s", out);
