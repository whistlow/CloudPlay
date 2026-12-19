#!/bin/bash
# SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
# Runs the stand-in PS5s for ios/UITests/Walk.swift and does what it asks by way of files in $1.
OUT=$1; cd "$(dirname "$0")"
fake() { python3 fake_ps5.py --ip "$@" --app "NBA 2K17" & }
fake 127.0.0.1; HOME_PID=$!
fake 100.64.0.5; AWAY_PID=$!
trap 'kill $HOME_PID $AWAY_PID 2>/dev/null' EXIT
while sleep 0.3; do
  if [ -e "$OUT/do-leave-home" ]; then rm "$OUT/do-leave-home"; kill $HOME_PID; fi
  if [ -e "$OUT/do-hang" ]; then rm "$OUT/do-hang"; kill $AWAY_PID; wait $AWAY_PID 2>/dev/null; fake 100.64.0.5 --hang; AWAY_PID=$!; fi
  if [ -e "$OUT/do-lose" ]; then rm "$OUT/do-lose"; kill $AWAY_PID; fi
done
