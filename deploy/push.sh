#!/usr/bin/env bash
# From your computer (Git Bash): deploy/push.sh staging|production user@server
# Uploads this folder as a new release and deploys it.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in staging) DIR=/opt/salon-app-staging ;; production) DIR=/opt/salon-app ;; *) echo "usage: push.sh staging|production user@server"; exit 1 ;; esac
TAG=$(date -u +%Y%m%d%H%M%S)
tar cz --exclude=node_modules --exclude=dist --exclude=.git --exclude=.env app server deploy Dockerfile .dockerignore |
  ssh "$2" "mkdir -p $DIR/src/$TAG && tar xz -C $DIR/src/$TAG && bash $DIR/src/$TAG/deploy/deploy.sh $DIR $DIR/src/$TAG $TAG && ls -1dt $DIR/src/* | tail -n +4 | xargs -r rm -rf"
