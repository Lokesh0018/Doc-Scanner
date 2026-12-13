#!/usr/bin/env sh
# Runs the full server test suite against the Hostinger TEST database (never production).
# Credentials come from the git-ignored test-db.local; remote access is allowed only for whitelisted IPs.
set -e
cd "$(dirname "$0")"
set -a; . ./test-db.local; set +a
case "$TEST_DB_NAME" in *docscan*) echo "Refusing: that is the production database" >&2; exit 1;; esac
# Connect over IPv4: home IPv6 addresses rotate, so only the IPv4 address is whitelisted in hPanel.
HOST4=$(node -e 'require("dns").lookup(process.argv[1],{family:4},(e,a)=>{if(e)process.exit(1);console.log(a)})' "$TEST_DB_HOST")
TEST_DATABASE_URL="mysql://$TEST_DB_USER:$TEST_DB_PASSWORD@$HOST4:3306/$TEST_DB_NAME" npx vitest run
