#!/bin/sh
# Shipped in the Linux package as "node-haxball-client", the executable's name before NHCmod:
# menu entries and shortcuts made for it keep working, and so does the updater of versions up to
# 2.2.1, which starts the new version by the old name.
exec "$(dirname "$(readlink -f "$0")")/nhcmod" "$@"
