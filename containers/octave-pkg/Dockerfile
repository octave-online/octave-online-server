# Copyright © 2019, Octave Online LLC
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

ARG FULL_BASE_IMAGE
FROM $FULL_BASE_IMAGE

# Install some popular Octave Forge packages.
# If a package fails to install, try building the image again and it might work the second time.
# Most packages are auto-loaded via octaverc (since version 4.2.1) except for the following packages that shadow core library functions or are slow to load: tsa, stk, ltfat, and nan.
# Note: The package list gets written to /usr/local/share/octave/octave_packages

# rpmfusion is required for ffmpeg

# EL 8:
# RUN dnf install -y --nogpgcheck https://download1.rpmfusion.org/free/el/rpmfusion-free-release-8.noarch.rpm

# EL 9:
RUN dnf install -y --nogpgcheck https://download1.rpmfusion.org/free/el/rpmfusion-free-release-9.noarch.rpm

RUN yum install -y \
	units \
	mpfr-devel \
	portaudio-devel \
	patch \
	ncurses-devel \
	libicu-devel \
	netcdf-devel \
	nettle-devel \
	gdal-devel \
	python3-pip

# EL 8:
# RUN yum install -y ffmpeg-devel
# RUN pip3 install sympy==1.9

# EL 9:
RUN yum install -y compat-ffmpeg4-devel;
RUN pip3 install sympy==1.13.3

ARG PKG_BASE_URL=https://downloads.sourceforge.net/project/octave/Octave%20Forge%20Packages/Individual%20Package%20Releases

RUN mkdir pkg-downloads

RUN cd pkg-downloads && wget https://github.com/apjanke/octave-tablicious/releases/download/v0.4.7/tablicious-0.4.7.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install tablicious-0.4.7.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/symbolic-3.2.2.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install symbolic-3.2.2.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/gnu-octave/pkg-control/releases/download/control-4.3.0/control-4.3.0.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install control-4.3.0.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/gnu-octave/octave-signal/releases/download/1.4.9/signal-1.4.9.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install signal-1.4.9.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/communications-1.2.8.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install communications-1.2.8.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/struct-1.0.18.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install struct-1.0.18.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/io-2.7.2.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install io-2.7.2.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/pr0m1th3as/datatypes/releases/download/release-1.6.4/datatypes-1.6.4.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install datatypes-1.6.4.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/gnu-octave/statistics/releases/download/release-2.1.5/statistics-2.1.5.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install statistics-2.1.5.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/optim-1.6.3.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install optim-1.6.3.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/image-2.20.2.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install image-2.20.2.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/gnu-octave/octave-general/releases/download/release-2.1.5/general-2.1.5.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install general-2.1.5.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/matgeom-1.2.4.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install matgeom-1.2.4.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/linear-algebra-2.2.4.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install linear-algebra-2.2.4.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/geometry-4.1.0.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install geometry-4.1.0.tar.gz;"

# NOTE: The geometry package has a compile error with modern GCC:
# https://sourceforge.net/p/octave/geometry/ci/04965cda30b5f9e51774194c67879e7336df1710/
# RUN cd pkg-downloads && \
#	hg clone -r 04965c http://hg.code.sf.net/p/octave/geometry && \
#	(cd geometry && hg archive geometry.tar.gz) && \
#	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install geometry/geometry.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/data-smoothing-1.3.0.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install data-smoothing-1.3.0.tar.gz;"

RUN cd pkg-downloads && wget https://pub.ista.ac.at/~schloegl/matlab/NaN/nan-3.7.2.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install nan-3.7.2.tar.gz;"

# NOTE: This package is below the download threshold, but it is still receiving updates
RUN cd pkg-downloads && wget $PKG_BASE_URL/tsa-4.6.3.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install tsa-4.6.3.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/gnu-octave/octave-miscellaneous/releases/download/release-1.3.3/miscellaneous-1.3.3.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install miscellaneous-1.3.3.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/interval-3.2.2.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install interval-3.2.2.tar.gz;"

# NOTE: This package is below the download threshold, but it is still receiving updates
RUN cd pkg-downloads && wget https://github.com/stk-kriging/stk/releases/download/2.8.1/stk-2.8.1-octpkg.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install stk-2.8.1-octpkg.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/mapping-1.4.3.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install mapping-1.4.3.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/financial-0.5.4.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install financial-0.5.4.tar.gz;"

# NOTE: ltfat asks for C++11, but Octave 11 needs C++17:
# https://github.com/ltfat/ltfat/issues/189
RUN cd pkg-downloads && wget https://github.com/ltfat/ltfat/releases/download/v2.6.0/ltfat-2.6.0-of.tar.gz && \
	tar zxf ltfat-2.6.0-of.tar.gz && \
	sed -i 's/-std=gnu++11/-std=gnu++17/' ltfat/oct/Makefile_unix && \
	tar czf ltfat_fix.tar.gz ltfat && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install ltfat_fix.tar.gz;"

# Workaround for bug in package ltfat:
# https://github.com/ltfat/ltfat/issues/115
#COPY containers/octave-pkg/ltfat.patch pkg-downloads/ltfat.patch
#RUN cd pkg-downloads && wget $PKG_BASE_URL/ltfat-2.3.1.tar.gz && \
#	tar zxf ltfat-2.3.1.tar.gz && \
#	patch --ignore-whitespace -p0 < ltfat.patch && \
#	tar czf ltfat_fix.tar.gz ltfat && \
#	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install ltfat_fix.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/Andy1978/octave-video/releases/download/2.1.3/video-2.1.3.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install video-2.1.3.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/gnu-octave/octave-netcdf/releases/download/v1.0.21/netcdf-1.0.21.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install netcdf-1.0.21.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/dataframe-1.2.0.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install dataframe-1.2.0.tar.gz;"

RUN cd pkg-downloads && wget $PKG_BASE_URL/mvn-1.1.0.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install mvn-1.1.0.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/lmarkowsky/fuzzy-logic-toolkit/archive/refs/tags/0.6.2.tar.gz -O fuzzy-logic-toolkit-0.6.2.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install fuzzy-logic-toolkit-0.6.2.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/PREDICT-EPFL/piqp/releases/download/v0.6.3/piqp-octave-v0.6.3.tar.gz -O piqp-0.6.3.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install piqp-0.6.3.tar.gz;"

RUN cd pkg-downloads && wget https://github.com/ONSAS/ONSAS.m/archive/refs/tags/v0.2.5.tar.gz -O onsas-0.2.5.tar.gz && \
	LC_ALL=C /usr/local/bin/octave -q --eval "pkg install onsas-0.2.5.tar.gz;"

# Policy for adding or removing packages:
# - Add packages that garner at least 40 downloads/week
# - Remove packages that fall below 10 downloads/week

# Former packages:
# - mechanics-1.3.1 (dropped due to only 4 downloads/week)
# - divand-1.1.2 (dropped due to only 8 downloads/week)

# Generate package metadata, used for warning messages
RUN cd /usr/local/share/octave/site/m && /usr/local/bin/octave -q --eval "\
	packages = {}; \
	for p=pkg('list'); \
		packages = {packages{:} pkg('describe', '-verbose', p{1}.name){:}}; \
	endfor; \
	save('package_metadata.mat', 'packages'); "
