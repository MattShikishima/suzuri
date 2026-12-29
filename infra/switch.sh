#!/bin/bash
# Runs on the server: starts a release, and goes back to the one before if it doesn't work.
# Usage: switch.sh <release> [--now]    (--now ends the running quizzes instead of waiting)
set -euo pipefail
cd /srv/suzuri

release=${1:-}
if [[ -z $release || ! -d releases/$release ]]; then
  echo 'Usage: switch.sh <release> [--now]. There are these, newest first:' >&2
  ls -t releases >&2
  exit 1
fi
# Two at once would undo each other's work. The lock ends with this script.
exec 9< releases
if ! flock --nonblock 9; then
  echo 'Another deploy is still running on the server. Try again later.' >&2
  exit 1
fi

health() {
  curl -s --max-time 2 "$@" http://127.0.0.1:5173/healthz
}

quiz_running() {
  local answer status=0
  answer=$(health) || status=$?
  # 7: nothing listens there, so there can't be a quiz.
  [[ $status != 7 && $answer != *'"games":0,'* ]]
}

# Returns whether the release works within about 30 seconds.
start() {
  ln -sfn "releases/$1" next
  mv -T next current
  doas systemctl restart suzuri
  for ((i = 0; i < 30; i++)); do
    # It answers with an error until the bot is connected.
    [[ $(health --fail) == *"\"version\":\"$1\""* ]] && return
    sleep 1
  done
  return 1
}

if [[ ${2:-} != --now ]] && quiz_running; then
  echo 'Waiting up to 10 minutes for the running quiz to end. Use --now to end it.'
  for ((i = 0; i < 120; i++)); do
    sleep 5
    # Only when it prints something does this script notice that the PC has gone.
    echo -n .
    quiz_running || break
  done
  echo
  if ((i == 120)); then
    echo 'The quiz is still running, so nothing was changed.' >&2
    exit 1
  fi
fi

old=$(basename "$(readlink current || true)")
if start "$release"; then
  # The times say when each release last worked. Keep the newest 5.
  touch "releases/$release"
  ls -t releases | tail -n +6 | while read -r name; do
    [[ $name == "$release" ]] || rm -r "releases/$name"
  done
  echo "Release $release is running."
  exit
fi

log=$(doas journalctl --unit suzuri --lines 30 --no-pager)
touch -d @0 "releases/$release"
if [[ -z $old ]]; then
  rm current
  doas systemctl stop suzuri
  result='There is no older one, so the quiz is stopped.'
elif start "$old"; then
  result="Release $old is running again."
else
  result="Release $old does not work either."
fi
printf '%s\n\nRelease %s did not work, see above. %s\n' "$log" "$release" "$result" >&2
exit 1
