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

SHELL := /bin/bash
NODE = node

# Read options from config file
# \n is replaced with \1 because gnumake removes \n from ${shell}. See: https://stackoverflow.com/q/54067438/1407170
get_config = ${shell $(NODE) -e "console.log(require('./shared').config.$(1))" | tr '\n' '\1'}
GIT_HOST      = $(call get_config,git.hostname)
GIT_DIR       = $(call get_config,docker.gitdir)
WORK_DIR      = $(call get_config,docker.cwd)
OCTAVE_SUFFIX = $(call get_config,docker.images.octaveSuffix)
FILES_SUFFIX  = $(call get_config,docker.images.filesystemSuffix)
JSON_MAX_LEN  = $(call get_config,session.jsonMaxMessageLength)
CGROUP_CONF   = $(call get_config,selinux.cgroup.conf)


install-selinux-policy:
	# yum install -y selinux-policy-devel policycoreutils-sandbox selinux-policy-sandbox
	cd entrypoint/policy && make -f /usr/share/selinux/devel/Makefile octave_online.pp
	semodule -i entrypoint/policy/octave_online.pp
	echo "Re-labeling files with restorecon..."
	restorecon -R /usr/local/lib/octave
	restorecon -R /tmp
	restorecon -R /srv/oo
	setenforce enforcing
	echo "For maximum security, make sure to put SELinux in enforcing mode by default in /etc/selinux/config."

install-selinux-bin:
	cp entrypoint/back-selinux.js /usr/local/bin/oo-back-selinux
	# TODO: Put in /etc instead of /usr/lib?
	cp entrypoint/oo.service /usr/lib/systemd/system/oo.service
	systemctl daemon-reload
	ln -sf $$PWD /usr/local/share/oo

install-cgroup-v1:
	echo "$(CGROUP_CONF)" | tr '\1' '\n' > /etc/cgconfig.d/oo.conf
	echo "Run `systemctl restart cgconfig.service` to load changes to cgroup configurations."
	echo "You may need to enable loading cgconfig.d; see https://stackoverflow.com/a/59585907"
	echo "You may need to remove 'Delegate=yes' from the oo.service file"
	echo "Be sure to set selinux.cgroup.version=1 in config.hjson"
	systemctl enable cgconfig

install-site-m:
	echo "This command is no longer supported. See containers/octave-pkg/Dockerfile."

enable-graceful-shutdown:
	cp entrypoint/oo-no-restart.service /usr/lib/systemd/system/oo.service;
	systemctl daemon-reload;
	echo "Tip 1: Consider removing entrypoint/exit.js if it could cause disruption";
	echo "Tip 2: Consider sending SIGUSR1 to the server process to start a graceful shutdown";

lint:
	cd back-filesystem && npm run lint
	cd back-master && npm run lint
	cd shared && npm run lint
	cd utils-auth && npm run lint

clean:
	if [[ -e bundle ]]; then rm -rf bundle; fi
