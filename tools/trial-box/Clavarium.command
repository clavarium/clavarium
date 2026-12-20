#!/bin/bash
# Clavarium, to try on this Mac (#649): a double-click on this file runs clavarium-try.sh, beside it.
exec bash "$(dirname "$0")/clavarium-try.sh" "$@"
