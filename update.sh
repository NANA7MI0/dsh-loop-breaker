#!/bin/sh
# 一键更新 dsh-loop-breaker（带版本门）
set -e
exec node "$(dirname "$0")/scripts/update.mjs" "$@"
