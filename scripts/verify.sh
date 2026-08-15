#!/usr/bin/env bash
# ============================================================
# OPERATIVE — Verification suite (build-spec Part 24)
# Requires: a running server on $PORT (default 3000).
#   npm start            # in one terminal
#   ./scripts/verify.sh  # in another
# Exits non-zero on any failed assertion.
# ============================================================
set -u
PORT="${PORT:-3000}"
BASE="http://localhost:$PORT"
PASS=0; FAIL=0
say()  { printf '%s\n' "$*"; }
ok()   { PASS=$((PASS+1)); printf '  \033[32m✔\033[0m %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  \033[31m✘ %s\033[0m\n' "$1"; }
check(){ if [ "$1" = "$2" ]; then ok "$3"; else bad "$3 (got $1, want $2)"; fi; }

say "== OPERATIVE verification @ $BASE =="

# --- 24.1 static + syntax ---
say "-- 24.1 static & syntax --"
node --check server.js 2>/dev/null && node --check src/operatives.js && node --check src/llm.js && node --check src/store.js && node --check src/station.js
check "$?" "0" "node --check passes"
for p in / /css/styles.css /js/app.js /js/avatars.js; do
  c=$(curl -s -o /dev/null -w "%{http_code}" "$BASE$p"); check "$c" "200" "GET $p"
done

# --- 24.2 roster & status ---
say "-- 24.2 roster & status --"
N=$(curl -s "$BASE/api/operatives" | grep -o '"codename"' | wc -l | tr -d ' ')
check "$N" "8" "8 operatives on the roster"
curl -s "$BASE/api/status" | grep -q '"mode":"sim"' && ok "status is sim (no key)" || bad "status not sim"

# --- 24.3 full SIM loop ---
say "-- 24.3 full SIM loop --"
RESP=$(curl -s -X POST "$BASE/api/stations" -H 'Content-Type: application/json' \
  -d '{"operativeId":"atlas","name":"V-Test","instructions":"Research the competitive dynamics and give me a brief."}')
SID=$(printf '%s' "$RESP" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
[ -n "$SID" ] && ok "station created ($SID)" || bad "station not created"
TMP=$(mktemp); printf 'EV charging: Tesla Supercharger opening to other brands. ChargePoint dominates commercial hardware. NACS becoming the standard connector.\n' > "$TMP"
curl -s -X POST "$BASE/api/stations/$SID/inbox" -F "file=@$TMP" | grep -q '"ok":true' && ok "multipart upload accepted" || bad "upload failed"
say "  (waiting ~15s for the SIM brain to stream…)"
sleep 15
OUT=$(ls "stations/$SID/outbox/" 2>/dev/null | head -1)
[ -n "$OUT" ] && ok "deliverable written: $OUT" || bad "no deliverable"
[ -n "$OUT" ] && head -1 "stations/$SID/outbox/$OUT" | grep -q "ATLAS" && ok "report header in character (ATLAS)" || bad "header mismatch"
curl -s "$BASE/api/stations/$SID" | grep -q '"status":"done"' && ok "station status done" || bad "status not done"
curl -s "$BASE/api/timeline?limit=20" | grep -q 'pickup' && ok "timeline has pickup" || bad "no pickup event"

# --- 24.4 key lifecycle ---
say "-- 24.4 key lifecycle --"
curl -s -X POST "$BASE/api/key" -H 'Content-Type: application/json' \
  -d '{"apiKey":"sk-test1234567890","provider":"openai","baseUrl":"https://api.openai.com/v1","model":"gpt-4o-mini"}' | grep -q '"mode":"live"' && ok "key activates LIVE" || bad "key did not activate"
curl -s "$BASE/api/status" | grep -q 'sk-t••••••••7890' && ok "key is masked in status" || bad "key not masked"
curl -s -X POST "$BASE/api/key" -H 'Content-Type: application/json' -d '{"apiKey":null}' | grep -q '"mode":"sim"' && ok "clearing key returns to SIM" || bad "clear failed"

# --- 24.5 SSE ---
say "-- 24.5 SSE events --"
( curl -sN --max-time 20 "$BASE/api/events" > /tmp/opv-sse.log 2>&1 & )
sleep 1
TMP2=$(mktemp --suffix=.txt)
printf 'A quick note for the SSE test.\n' > "$TMP2"
curl -s -X POST "$BASE/api/stations/$SID/inbox" -F "file=@$TMP2" > /dev/null
sleep 17
grep -q '"type":"station:token"' /tmp/opv-sse.log && ok "station:token streamed" || bad "no tokens"
grep -q '"type":"station:complete"' /tmp/opv-sse.log && ok "station:complete fired" || bad "no complete"
grep -q '"type":"activity"' /tmp/opv-sse.log && ok "activity events fired" || bad "no activity"

# --- 24.6 outbox read + traversal ---
say "-- 24.6 outbox read & traversal --"
OUT=$(ls "stations/$SID/outbox/" 2>/dev/null | head -1)
[ -n "$OUT" ] && curl -s -o /dev/null -w "%{http_code}" "$BASE/api/stations/$SID/outbox/$OUT" | grep -q 200 && ok "outbox served (text/markdown)" || bad "outbox not served"
c=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/stations/$SID/outbox/../../package.json"); check "$c" "404" "traversal blocked"

# --- 24.7 cleanup ---
say "-- 24.7 cleanup --"
curl -s -X DELETE "$BASE/api/stations/$SID" | grep -q '"ok":true' && ok "station deleted" || bad "delete failed"
[ ! -d "stations/$SID" ] && ok "station folder removed" || bad "folder remains"

say ""
say "== RESULT: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
