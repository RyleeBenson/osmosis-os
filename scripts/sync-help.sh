#!/bin/sh
# Copy the help articles into the app. Sales owns the words: the master copy is
# ~/Desktop/service-road/21-sales/intercom-drafts/NN-*.md. Never edit web/src/help by hand; ask sales, then rerun this.
# Drops each article's "Draft, not published" banner line; records which sales commit was copied.
set -e
cd "$(dirname "$0")/.."
# The sales folder sits beside the main checkout. From a worktree (_worktrees/<name>) it is two levels up instead.
SRC="${HELP_SRC:-}"
for d in ../21-sales/intercom-drafts ../../21-sales/intercom-drafts; do [ -z "$SRC" ] && [ -d "$d" ] && SRC="$d"; done
SRC="${SRC:-../21-sales/intercom-drafts}"
[ -d "$SRC" ] || { echo "No $SRC here."; exit 1; }
rm -f web/src/help/[0-9][0-9]-*.md
for f in "$SRC"/[0-9][0-9]-*.md; do
  grep -v '^> \*\*Draft, not published\.\*\*' "$f" > "web/src/help/$(basename "$f")"
done
REV=$(git -C "$SRC" log -1 --format=%h -- . 2>/dev/null || echo unknown)
printf 'Copied from 21-sales/intercom-drafts at %s on %s by scripts/sync-help.sh. Sales owns these words.\n' "$REV" "$(date +%Y-%m-%d)" > web/src/help/SOURCE.txt
ls web/src/help
