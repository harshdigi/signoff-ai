#!/bin/sh
# Signoff AI · written by harshdigi (https://github.com/harshdigi)
# SPDX-License-Identifier: FSL-1.1-ALv2
# Runs your Node with the given arguments (add-on syntax checks: node --input-type=module --check, code on stdin).
# No Node on PATH: the input is read and thrown away and this ends well, so the check is skipped, not failed.
if command -v node >/dev/null 2>&1; then exec node "$@"; fi
echo "signoff: no node on PATH, syntax check skipped" >&2
cat >/dev/null
exit 0
