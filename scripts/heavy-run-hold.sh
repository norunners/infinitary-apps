#!/bin/sh
# heavy-run-hold.sh - the program that keeps a self-placed heavy run's place
# in this computer's load line (scripts/heavy-run-place.ts).
#
# usage: heavy-run-hold.sh [runner]
#
# It prints its hold, then lives until the gate's input closes. The run's own
# work never runs in this group: it stays in the process that took the place,
# the runner, and the programs that process starts. A cancel signals only this
# group, so with the runner's number a TERM or INT here stops the runner and
# every program under it, and this program ends only once they have: the line
# lets the place go only after the work has stopped. HUP is the gate saying
# the runner let go of its place or ended, so it ends this program alone.
# Without a runner the hold rides a caller's own group, which a cancel stops
# whole.

# shellcheck disable=SC2086 # each list of process numbers splits on purpose
runner=${1:-}
if [ -z "$runner" ]; then
  printf '%s\n' "$INFINITARY_LOAD_HOLD"
  exec cat >/dev/null
fi

# The runner and every program under it from one process listing, without the
# branch this program hangs from (the gate and the load command). Nothing when
# the runner is no longer this program's ancestor: its number may be another
# program's by then.
tree() {
  ps -A -o pid= -o ppid= | awk -v self=$$ -v runner="$runner" '
    { parent[$1] = $2; under[$2] = under[$2] " " $1 }
    END {
      for (at = self; at != "" && at != runner && steps++ < 999; at = parent[at]) keeper = at
      if (at != runner) exit
      for (queue = runner; queue != "";) {
        n = split(queue, pids, " "); queue = ""
        for (i = 1; i <= n; i++) if (pids[i] != keeper) { printf "%s ", pids[i]; queue = queue under[pids[i]] }
      }
    }'
}

# Each stopped program's number with its start time, which tells it from a
# later program given the same number.
stamps() {
  [ -z "$stopped" ] || ps -o pid= -o stat= -o lstart= -p "$(echo $stopped | tr ' ' ,)" |
    awk '$2 !~ /^Z/ { $2 = ""; print }'
}

# The stopped programs still running.
left() {
  { printf '%s\n--\n' "$known"; stamps; } |
    awk '$0 == "--" { now = 1; next } !now { seen[$0] = 1; next } seen[$0] { printf "%s ", $1 }'
}

stop() {
  trap '' HUP INT TERM
  # Pausing each program as it is found keeps the runner from starting the
  # next one, such as its next round, between the listing and the signal.
  stopped=
  rounds=0
  while [ "$rounds" -lt 8 ]; do
    rounds=$((rounds + 1))
    fresh=
    for pid in $(tree); do
      case " $stopped " in *" $pid "*) ;; *) fresh="$fresh $pid" ;; esac
    done
    [ -n "$fresh" ] || break
    kill -STOP $fresh 2>/dev/null
    stopped="$stopped$fresh"
  done
  known=$(stamps)
  # A paused program takes TERM only once it continues.
  [ -z "$stopped" ] || { kill -TERM $stopped; kill -CONT $stopped; } 2>/dev/null
  # The line kills this group five seconds after its own TERM
  # (CANCEL_GRACE_MS in src/core/placed/loadLine.ts), so both waits together
  # stay well inside that: about two seconds for TERM, one more after KILL.
  polls=0
  while [ "$polls" -lt 15 ] && [ -n "$(left)" ]; do
    sleep 0.1
    polls=$((polls + 1))
  done
  rest=$(left)
  if [ -n "$rest" ]; then
    kill -KILL $rest 2>/dev/null
    polls=0
    while [ "$polls" -lt 10 ] && [ -n "$(left)" ]; do
      sleep 0.1
      polls=$((polls + 1))
    done
  fi
  exit 143
}

trap 'exit 0' HUP
trap stop INT TERM
printf '%s\n' "$INFINITARY_LOAD_HOLD"
# A shell reports a foreground program a signal ended on its error output,
# which the runner logs as the line's words.
exec 2>/dev/null
cat >/dev/null
