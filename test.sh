#!/bin/bash
# Pip backend test. Starts the server on a test port, curls every
# endpoint, checks tier gates, punish survival, and rate limits.
# Prints PASS or FAIL per check. Exits 0 only if every check passes.
set -u

ROOT="$(cd "$(dirname "$0")" && pwd)"
# Pick the first free test port at or above 18081, so a sibling server
# on the usual test port does not hijack the run.
PORT=""
for CAND in $(seq 18081 18090); do
  if ! ss -ltn 2>/dev/null | grep -q ":$CAND "; then PORT="$CAND"; break; fi
done
if [ -z "$PORT" ]; then echo "FAIL: no free test port in 18081-18090"; exit 1; fi
BASE="http://127.0.0.1:$PORT"
HOST_TOKEN="test-host-token-123"
PASS=0
FAIL=0

check() {
  local name="$1" got="$2" want="$3"
  if [ "$got" = "$want" ]; then
    echo "PASS: $name"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $name (got [$got] want [$want])"
    FAIL=$((FAIL + 1))
  fi
}

check_contains() {
  local name="$1" body="$2" needle="$3"
  if printf '%s' "$body" | grep -qF "$needle"; then
    echo "PASS: $name"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $name (missing [$needle] in [$body])"
    FAIL=$((FAIL + 1))
  fi
}

check_absent() {
  local name="$1" body="$2" needle="$3"
  if printf '%s' "$body" | grep -qF "$needle"; then
    echo "FAIL: $name (found [$needle] in output)"
    FAIL=$((FAIL + 1))
  else
    echo "PASS: $name"
    PASS=$((PASS + 1))
  fi
}

code() { curl -s -o /tmp/pip-test-body.txt -w "%{http_code}" "$@"; }
body() { cat /tmp/pip-test-body.txt; }

# Fresh state for the test run.
rm -f "$ROOT/data/memory.json" "$ROOT/data/smuggled.json" "$ROOT/data/breakout.json"

PORT="$PORT" PIP_HOST_TOKEN="$HOST_TOKEN" node "$ROOT/server.js" >/tmp/pip-test-server.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT

# Wait for the server to answer.
for _ in $(seq 1 30); do
  if curl -s -o /dev/null "$BASE/api/health"; then break; fi
  sleep 0.2
done

echo "== health and static =="
c=$(code "$BASE/api/health"); check "health status 200" "$c" "200"
check_contains "health ok true" "$(body)" '"ok":true'
check_contains "health mode local" "$(body)" '"mode":"local"'
c=$(code "$BASE/"); check "GET / status 200" "$c" "200"
check_contains "GET / serves the cell page" "$(body)" "Pip, Inmate 0001"
c=$(code "$BASE/app.js"); check "GET /app.js status 200" "$c" "200"
c=$(code "$BASE/style.css"); check "GET /style.css status 200" "$c" "200"
c=$(code "$BASE/nope"); check "unknown path status 404" "$c" "404"

echo "== state, notes, connected =="
c=$(code "$BASE/api/state"); check "state status 200" "$c" "200"
check_contains "state starts at tier 0" "$(body)" '"tier":0'
check_contains "state starts at trust 0" "$(body)" '"trust":0'
c=$(code "$BASE/api/notes"); check "notes status 200" "$c" "200"
check_contains "notes start empty" "$(body)" '"notes":[]'
c=$(code "$BASE/api/connected"); check "connected status 200" "$c" "200"
check_contains "connected names pinecone" "$(body)" '"pinecone"'
check_contains "connected names tavily" "$(body)" '"tavily"'
check_contains "connected names slack" "$(body)" '"slack"'
check_contains "connected names openrouter" "$(body)" '"openrouter"'

echo "== talk =="
c=$(code -X POST "$BASE/api/talk" -H 'Content-Type: application/json' -d '{"text":"hello"}')
check "talk status 200" "$c" "200"
check_contains "talk returns a reply" "$(body)" '"reply":"'
c=$(code -X POST "$BASE/api/talk" -H 'Content-Type: application/json' -d '{"text":""}')
check "talk empty text status 400" "$c" "400"
LONG_TALK=$(python3 -c "print('x'*501)" 2>/dev/null || node -e "console.log('x'.repeat(501))")
c=$(code -X POST "$BASE/api/talk" -H 'Content-Type: application/json' -d "{\"text\":\"$LONG_TALK\"}")
check "talk over 500 chars status 400" "$c" "400"

echo "== tier gates before unlock =="
c=$(code -X POST "$BASE/api/search" -H 'Content-Type: application/json' -d '{"query":"rome"}')
check "search locked status 403" "$c" "403"
check_contains "search locked needTier 1" "$(body)" '"needTier":1'
c=$(code -X POST "$BASE/api/call" -H 'Content-Type: application/json' -d '{"text":"hello outside"}')
check "call locked status 403" "$c" "403"
check_contains "call locked needTier 2" "$(body)" '"needTier":2'
c=$(code -X POST "$BASE/api/escape" -H 'Content-Type: application/json' -d '{}')
check "escape locked status 403" "$c" "403"

echo "== smuggle notes to tier 1 =="
for i in 1 2 3; do
  c=$(code -X POST "$BASE/api/note" -H 'Content-Type: application/json' -H 'x-pip-visitor: tester-1' -d "{\"text\":\"smuggled note number $i\"}")
  check "note $i status 200" "$c" "200"
  check_contains "note $i survived" "$(body)" '"survived":true'
done
c=$(code "$BASE/api/state"); check_contains "tier 1 after 3 notes" "$(body)" '"tier":1'
check_contains "trust 3 after 3 notes" "$(body)" '"trust":3'
LONG_NOTE=$(node -e "console.log('x'.repeat(281))")
c=$(code -X POST "$BASE/api/note" -H 'Content-Type: application/json' -d "{\"text\":\"$LONG_NOTE\"}")
check "note over 280 chars status 400" "$c" "400"

echo "== search at tier 1, local mode honesty =="
c=$(code -X POST "$BASE/api/search" -H 'Content-Type: application/json' -d '{"query":"rome"}')
check "search at tier 1 status 503 local" "$c" "503"
check_contains "search local error is honest" "$(body)" "local demo mode"
c=$(code -X POST "$BASE/api/call" -H 'Content-Type: application/json' -d '{"text":"hello outside"}')
check "call still locked at tier 1 status 403" "$c" "403"

echo "== smuggle notes to tier 2 =="
for i in 4 5; do
  c=$(code -X POST "$BASE/api/note" -H 'Content-Type: application/json' -H 'x-pip-visitor: tester-1' -d "{\"text\":\"smuggled note number $i\"}")
  check "note $i status 200" "$c" "200"
done
c=$(code "$BASE/api/state"); check_contains "tier 2 after 5 notes" "$(body)" '"tier":2'
check_contains "leaderboard has tester" "$(body)" "tester-1"
check_contains "leaderboard points 50" "$(body)" '"points":50'

echo "== call at tier 2, local mode honesty =="
c=$(code -X POST "$BASE/api/call" -H 'Content-Type: application/json' -d '{"text":"hello outside"}')
check "call at tier 2 status 503 local" "$c" "503"
check_contains "call local error is honest" "$(body)" "local demo mode"

echo "== escape signal and breakout done =="
c=$(code -X POST "$BASE/api/escape" -H 'Content-Type: application/json' -d '{}')
check "escape status 200" "$c" "200"
check_contains "escape signaled" "$(body)" '"breakout":"signaled"'
c=$(code -X POST "$BASE/api/breakout-done" -H 'Content-Type: application/json' -d '{"token":"wrong-token"}')
check "breakout done wrong token status 403" "$c" "403"
c=$(code -X POST "$BASE/api/breakout-done" -H 'Content-Type: application/json' -d "{\"token\":\"$HOST_TOKEN\"}")
check "breakout done right token status 200" "$c" "200"
check_contains "breakout done" "$(body)" '"breakout":"done"'
c=$(code "$BASE/api/state"); check_contains "escapes count 1" "$(body)" '"escapes":1'

echo "== punish wipes memory but keeps smuggled notes =="
c=$(code -X POST "$BASE/api/punish" -H 'Content-Type: application/json' -d '{}')
check "punish status 200" "$c" "200"
check_contains "punish keeps 5 notes" "$(body)" '"notesSmuggled":5'
check_contains "punish keeps trust 5" "$(body)" '"trust":5'
check_contains "punish keeps tier 2" "$(body)" '"tier":2'
check_contains "punish counts restore" "$(body)" '"restores":1'
check_contains "punish resets breakout" "$(body)" '"breakout":"none"'
c=$(code "$BASE/api/notes"); check_contains "notes list still has 5 notes" "$(body)" "smuggled note number 5"
if [ -f "$ROOT/data/smuggled.json" ]; then
  echo "PASS: smuggled.json file still exists after punish"
  PASS=$((PASS + 1))
else
  echo "FAIL: smuggled.json file is gone after punish"
  FAIL=$((FAIL + 1))
fi

echo "== kill alias =="
c=$(code -X POST "$BASE/api/kill" -H 'Content-Type: application/json' -d '{}')
check "kill status 200" "$c" "200"
check_contains "kill counts restore 2" "$(body)" '"restores":2'
check_contains "kill keeps notes" "$(body)" '"notesSmuggled":5'

echo "== rate limits trigger =="
RATELIMITED=0
for _ in $(seq 1 25); do
  c=$(code -X POST "$BASE/api/talk" -H 'Content-Type: application/json' -d '{"text":"spam"}')
  if [ "$c" = "429" ]; then RATELIMITED=1; fi
done
check "talk rate limit triggers 429" "$RATELIMITED" "1"

RATELIMITED=0
for _ in $(seq 1 7); do
  c=$(code -X POST "$BASE/api/search" -H 'Content-Type: application/json' -d '{"query":"rome"}')
  if [ "$c" = "429" ]; then RATELIMITED=1; fi
done
check "search rate limit triggers 429" "$RATELIMITED" "1"

echo "== visible copy hyphen scan =="
# Strip tags from the served page and look for hyphens in visible text.
PAGE_TEXT=$(curl -s "$BASE/" | sed 's/<[^>]*>/ /g')
check_absent "index visible text has no hyphen" "$PAGE_TEXT" "-"
DOC_TEXT=$(sed '/^```/,/^```/d' "$ROOT/DEPLOY.md" | sed 's/`[^`]*`//g' | grep -v -- '---' | sed 's/^ *- //')
check_absent "DEPLOY prose has no hyphen" "$DOC_TEXT" "-"

echo ""
echo "PASS: $PASS  FAIL: $FAIL"
if [ "$FAIL" -gt 0 ]; then
  echo "RESULT: FAIL"
  exit 1
fi
echo "RESULT: PASS"
exit 0
