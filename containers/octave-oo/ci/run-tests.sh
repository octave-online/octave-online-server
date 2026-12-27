#!/bin/bash
# Runs inside the octave-oo image.
#
# The tests in test-list.txt decide the exit status.  The full "make check"
# runs afterwards for information only.

set -euo pipefail

ci_dir=$(cd "$(dirname "$0")" && pwd)
src_dir=${OCTAVE_SRC_DIR:-/root/octave}
build_dir=${OCTAVE_BUILD_DIR:-$src_dir/.build}
log_dir=${LOG_DIR:-/logs}
mkdir -p "$log_dir"

export LANG=C.UTF-8
export OCTAVE_JSON_TEST_PYTHON=${OCTAVE_JSON_TEST_PYTHON:-python3}
export OCTAVE_JSON_TEST_EXECUTABLE=$build_dir/run-octave
export OO_OCTAVE=${OO_OCTAVE:-/usr/local/bin/octave}

cd "$build_dir"

# Tests embedded in C++ sources have to be extracted first.
grep -oE '[^[:space:]]+\.cc$' "$ci_dir/test-list.txt" | while read -r file; do
	make "$file-tst"
done

status=0
./run-octave --no-init-file --no-history --silent "$ci_dir/run_ci_tests.m" \
	"$ci_dir/test-list.txt" "$src_dir" "$build_dir" "$log_dir" || status=$?

if [[ ${RUN_FULL_CHECK:-true} == true ]]; then
	timeout 30m make check > "$log_dir/make-check.log" 2>&1 || true
	cp test/fntests.log "$log_dir/" 2> /dev/null || true
	{
		echo
		echo "### Full \`make check\` (informational)"
		echo '```'
		sed -n '/^Summary:/,/SKIP (run-time condition)/p' "$log_dir/make-check.log"
		echo '```'
	} >> "$log_dir/summary.md"
fi

exit $status
