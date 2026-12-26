#!/bin/bash
# Usage: image.sh NAME IMAGE REVISION [BASE_IMAGE]
#
# Pulls IMAGE if it is already in the registry.  Otherwise builds it from
# containers/octave-NAME/Dockerfile and, if PUSH=true, pushes it.
# Run from the repository root.

set -euo pipefail

name=$1
image=$2
revision=$3
base=${4:-}

if error=$(docker manifest inspect "$image" 2>&1 > /dev/null); then
	docker pull "$image"
	exit
fi

# Do not rebuild on errors such as timeouts: pushing the result could
# overwrite a published tag.  GHCR may answer "denied" for a new package.
if ! grep -qiE 'manifest unknown|name unknown|not found|no such manifest|denied' <<< "$error"; then
	echo "Cannot check for $image: $error" >&2
	exit 1
fi

docker build \
	${base:+--build-arg="FULL_BASE_IMAGE=$base"} \
	--label="org.opencontainers.image.source=https://github.com/$GITHUB_REPOSITORY" \
	--label="org.opencontainers.image.revision=$revision" \
	--label="org.opencontainers.image.description=Octave Online Server: octave-$name" \
	--tag="$image" \
	--file="containers/octave-$name/Dockerfile" \
	.

if [[ ${PUSH:-false} == true ]]; then
	# GHCR may deny the first push of a new package and accept the next one.
	docker push "$image" || { sleep 30; docker push "$image"; }
fi
