#!/bin/bash
# Puts the last commit on the server, with the questions and the network from this PC.
# Usage: npm run deploy [-- --now]    (--now ends the running quizzes instead of waiting)
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -n $(git status --porcelain) ]]; then
  echo 'There are uncommitted changes. Commit or stash them first.' >&2
  exit 1
fi
commit=$(git rev-parse --short HEAD)
npm test
npm run typecheck

folder=$(mktemp -d)
trap 'rm -r "$folder"' EXIT
git archive "$commit" | tar x -C "$folder"
cp -r data/model data/decks "$folder/data"
# Not into dist/, which belongs to the quiz on this PC.
npx vite build --outDir "$folder/dist"

# The questions can change without a commit, so a commit can have several releases.
release=$(ssh suzuri "cd /srv/suzuri/releases && name=$commit && n=1
  while [ -e \$name ]; do n=\$((n + 1)); name=$commit-\$n; done
  mkdir \$name && echo \$name")
echo "$release" > "$folder/version"

echo "Sending release $release"
there=/srv/suzuri/releases/$release
# The quiz has a user of its own there, who must be able to read everything. Until the
# release has worked, it counts as the oldest, so that it can't push out one that has.
tar cz --mode=a+rX -C "$folder" . |
  ssh suzuri "{ tar xz -C $there && cd $there && npm ci --omit=dev --ignore-scripts && touch -d @0 .; } ||
    { rm -r $there; exit 1; }"
ssh -o ServerAliveInterval=30 suzuri "$there/infra/switch.sh $release ${1:-}"
