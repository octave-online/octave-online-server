# Copyright © 2018, Octave Online LLC
#
# This file is part of Octave Online Server.
#
# Octave Online Server is free software: you can redistribute it and/or modify
# it under the terms of the GNU Affero General Public License as published by
# the Free Software Foundation, either version 3 of the License, or (at your
# option) any later version.
#
# Octave Online Server is distributed in the hope that it will be useful, but
# WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
# or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public
# License for more details.
#
# You should have received a copy of the GNU Affero General Public License
# along with Octave Online Server.  If not, see
# <https://www.gnu.org/licenses/>.

# Clear Vars Patch from wiki.octave.org
function clear (varargin)
  args = sprintf (', "%s"', varargin{:});

  # this line is kind-of funky, but without it, running "clear"
  # without any arguments does not work
  if strcmp(args, ', "')
    args = '';
  end

  evalin ("caller", ['builtin ("clear"' args ')']);
  pkglist = pkg ("list");
  loadedpkg = cell (0);
  for ii = 1:numel (pkglist)
    if (pkglist{ii}.loaded)
      loadedpkg{end+1} = pkglist{ii}.name;
    endif
  endfor
  if exist("~/.octaverc")
    source("~/.octaverc");
  endif
  source("/usr/local/share/octave/site/m/startup/octaverc");
  if (numel (loadedpkg) != 0)
    pkg ("load", loadedpkg{:});
  endif
endfunction

% Override citation() to add Octave Online's citation information alongside
% GNU Octave's.  GNU Octave's citation() is an m-file that delegates to the
% private function display_info_file(), which is not reachable from this
% file, so the lookup of the CITATION file is repeated here.  The output is
% GNU Octave's own citation, followed by the Octave Online citation, so that
% authors are encouraged to cite both.
function citation (package = "octave")

  if (! ischar (package))
    error ("citation: PACKAGE must be a string");
  endif

  if (strcmpi (package, "octave"))
    octetcdir = __octave_config_info__ ("octetcdir");
    filepath = fullfile (octetcdir, "CITATION");
  else
    installed = pkg ("list");
    names = cellfun (@(x) x.name, installed, "UniformOutput", false);
    pos = strcmpi (names, package);
    if (! any (pos))
      error ("citation: package '%s' is not installed", package);
    endif
    filepath = fullfile (installed{pos}.dir, "packinfo", "CITATION");
  endif

  if (! exist (filepath, "file"))
    if (strcmpi (package, "octave"))
      error ("citation: broken installation -- unable to locate CITATION file");
    else
      error ("citation: unable to locate CITATION file for package %s", package);
    endif
  endif

  fid = fopen (filepath, "r");
  while (ischar (line = fgets (fid)))
    puts (line);
  endwhile
  fclose (fid);

  % Octave Online citation, printed after GNU Octave's when citing Octave
  if (strcmpi (package, "octave"))
    puts (["\n" ...
           "To cite Octave Online in publications use:\n" ...
           "\n" ...
           "  Shane F. Carr (2022).\n" ...
           "  Octave Online: Cloud IDE for GNU Octave.\n" ...
           "  URL https://octave-online.net/\n" ...
           "\n" ...
           "A BibTeX entry for LaTeX users is:\n" ...
           "\n" ...
           "  @manual{,\n" ...
           "    title     = {{Octave Online}: Cloud IDE for GNU Octave},\n" ...
           "    author    = {Shane F. Carr},\n" ...
           "    year      = {2022},\n" ...
           "    url       = {https://octave-online.net/},\n" ...
           "  }\n" ...
           "\n" ...
           "Please cite both GNU Octave and Octave Online when you use\n" ...
           "Octave Online.  See also 'citation pkgname' for citing Octave\n" ...
           "packages.\n" ...
          ]);
  endif

endfunction

% Set environment variables
% 2022-03-06: Java does not have enough memory to support xlsopen, so disable it by default
setenv("PYTHON", "python3");
setenv("OCTAVE_JAVA_DIR", "/dev/null");

% Auto-load packages (no more pkg-auto since 4.2.1)
% Packages that are installed but not auto-loaded have a reason, such as shadows.

pkg load communications;
pkg load control;
pkg load dataframe;
pkg load fuzzy-logic-toolkit;
pkg load general;
pkg load image;
pkg load interval;
pkg load linear-algebra;
pkg load miscellaneous;
pkg load mvn;
pkg load signal;
pkg load struct;
pkg load symbolic;
pkg load video;

% Packages not auto-loaded because of the JVM dependency or other performance tradeoff:
% pkg load data-smoothing;
% pkg load financial;
% pkg load io;
% pkg load mapping;
% pkg load netcdf;
% pkg load optim;
% pkg load stk;

% Packages not auto-loaded due to shadow functions:
% pkg load geometry;
% pkg load ltfat;
% pkg load matgeom;
% pkg load nan;
% pkg load statistics;
% pkg load tablicious;
% pkg load tsa;

% Packages not auto-loaded because only an on-demand package needs them:
% pkg load datatypes;

% Packages not auto-loaded because they are too new:
% pkg load piqp;
% pkg load onsas;
