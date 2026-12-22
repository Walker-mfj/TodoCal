#!/bin/sh
exec sh "$(dirname "$0")/../deploy/lifecycle/rehearseRecovery.sh" "$@"
