#!/bin/sh
# Starts RePressed with the Node that comes with it. It quits by itself a few minutes after the window closes.
here=$(dirname "$(readlink -f "$0")")
exec "$here/bin/node" "$here/server.js" --open "$@"
