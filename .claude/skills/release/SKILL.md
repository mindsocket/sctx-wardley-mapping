---
name: release
description: Cut an npm release of sctx-wardley-mapping. Use when the user asks to cut a release, publish a new version, or run /release <major|minor|patch>.
---

## Task

Cut a **$ARGUMENTS** release (major, minor, or patch). `.github/workflows/release.yml` runs the checks, bumps the version, tags, and publishes to npm.

1. Check `git status -sb` for unpushed commits or uncommitted changes intended for this release; if any exist, stop and check with the user.

2. Trigger and watch the Release workflow on `main`:
   ```
   gh workflow run release.yml --ref main -f bump=$ARGUMENTS
   sleep 5
   id=$(gh run list --workflow release.yml --branch main --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId')
   gh run watch "$id" --exit-status
   ```
   On failure, show `gh run view "$id" --log-failed` (offer `gh run rerun "$id" --failed` for transient failures; never move or reuse a tag).

3. Wait for npm to serve the package (up to 5 minutes):
   ```
   git fetch origin main --tags
   v=$(git describe --tags --abbrev=0 origin/main | sed 's/^v//')
   for i in $(seq 20); do [ "$(npm view sctx-wardley-mapping@$v version 2>/dev/null)" = "$v" ] && break; sleep 15; done
   npm view sctx-wardley-mapping dist-tags
   ```
   If `latest` is not `$v` after 5 minutes, stop and report.
