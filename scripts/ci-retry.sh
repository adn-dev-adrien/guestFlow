#!/usr/bin/env bash
# Runs its arguments as a command and runs it once more, after a pause, when the first attempt fails.
# For the steps that talk to the network and nothing else (`npm ci`, `npx playwright install --with-deps`, the core kit's lock):
# a registry or apt-mirror timeout is not the pull request's fault (specs/tech/server-test-isolation.md rule 26).
# Anything that is not a network step stays un-retried, so a real failure is never replayed into a green.
set -u
"$@" && exit 0
status=$?
echo "::warning::'$*' failed (exit ${status}); one retry in ${CI_RETRY_DELAY:-15} s"
sleep "${CI_RETRY_DELAY:-15}"
exec "$@"
