#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
# Release the site through a pull request.
#
#   git switch -c my-change      # work, then commit
#   git push -u origin my-change
#   ./deploy.sh "what changed"   # checks, then opens the pull request
#
# Merging the pull request publishes. This script never commits, never resets, never merges and never pushes to main.
# It refuses, changing nothing, when there is work it could leave behind: uncommitted files or unpushed commits.
# Cache tokens need no hand work: the publish step stamps them (scripts/build-site.mjs).
# ─────────────────────────────────────────────────────────────
set -euo pipefail
TITLE="${1:-}"
stop() { echo "✗ $1" >&2; echo "  Nothing was changed." >&2; exit 1; }
[ -n "$TITLE" ] || stop 'usage: ./deploy.sh "what changed"'
cd "$(dirname "$0")"

BRANCH=$(git symbolic-ref --quiet --short HEAD) || stop "you are not on a branch."
[ "$BRANCH" != main ] || stop "you are on main. Make a branch: git switch -c my-change (your commits come with you)."
[ -z "$(git status --porcelain)" ] || stop "there are uncommitted files (git status). Commit them, or move them out of this folder."
git fetch -q origin || stop "could not reach GitHub."
git rev-parse -q --verify "refs/remotes/origin/$BRANCH" >/dev/null || stop "this branch is not on GitHub yet: git push -u origin $BRANCH"
AHEAD=$(git rev-list --count "origin/$BRANCH..HEAD")
[ "$AHEAD" = 0 ] || stop "$AHEAD commit(s) are not pushed: git push"
BEHIND=$(git rev-list --count "HEAD..origin/$BRANCH")
[ "$BEHIND" = 0 ] || stop "GitHub has $BEHIND commit(s) on this branch that you do not: git pull"
git merge-base --is-ancestor origin/main HEAD || stop "main has moved on: git merge origin/main, push, then run this again."
[ "$(git rev-list --count origin/main..HEAD)" != 0 ] || stop "this branch holds nothing that main does not."

echo "→ checks (scripts/verify.mjs)"
node scripts/verify.mjs || stop "a check failed."

if command -v gh >/dev/null 2>&1; then
  URL=$(gh pr list --head "$BRANCH" --base main --state open --json url --jq '.[0].url // empty')
  [ -n "$URL" ] || URL=$(gh pr create --base main --head "$BRANCH" --title "$TITLE" --body "$TITLE")
  echo "✓ Pull request: $URL"
else
  URL=$(git remote get-url origin | sed -E 's#^git@github.com:#https://github.com/#; s#\.git$##')
  echo "✓ Checks passed. Open the pull request here: $URL/compare/main...$BRANCH?expand=1"
fi
echo "  Merge it when its check is green. The merge publishes; open tabs reload by themselves."
