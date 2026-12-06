#!/usr/bin/env bash
# One-off (Dec 2026): after the D1 free-tier daily reset (midnight UTC), move the lobby store back to Cloudflare D1.
#   1. copy every session with catches from the local D1 (wrangler dev, used while forwarding) into production
#   2. deploy without LOBBY_ORIGIN (forwarding off) and check the live site answers from D1
set -euo pipefail
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)

echo "== production reachable?"
npx wrangler d1 execute gone-fishing --remote --json --command "SELECT COUNT(*) n FROM lobbies" > "$TMP/check.json"

echo "== export local sessions with catches"
npx wrangler d1 execute gone-fishing --local --json --command "SELECT id FROM lobby_summary WHERE n > 0" > "$TMP/ids.json"
python - "$TMP" <<'EOF'
import json, subprocess, sys
tmp = sys.argv[1]
ids = [r["id"] for r in json.load(open(f"{tmp}/ids.json", encoding="utf8"))[0]["results"]]
q = lambda v: "NULL" if v is None else (str(v) if isinstance(v, (int, float)) else "'" + str(v).replace("'", "''") + "'")
out = []
def rows(sql):
    r = subprocess.run(["npx", "wrangler", "d1", "execute", "gone-fishing", "--local", "--json", "--command", sql], capture_output=True, text=True, shell=True, encoding="utf8")
    return json.loads(r.stdout)[0]["results"]
for i in ids:
    for t, where in [("lobbies", f"id='{i}'"), ("lobby_summary", f"id='{i}'"), ("lobby_members", f"lobby='{i}'")]:
        for r in rows(f"SELECT * FROM {t} WHERE {where}"):
            out.append(f"INSERT OR REPLACE INTO {t} ({', '.join(r)}) VALUES ({', '.join(q(v) for v in r.values())});")
open(f"{tmp}/migrate.sql", "w", encoding="utf8").write("\n".join(out) + "\n")
print(len(ids), "sessions,", len(out), "rows")
EOF

echo "== copy into production"
npx wrangler d1 execute gone-fishing --remote --file "$TMP/migrate.sql"

echo "== production lobby counts (empty ones are cleared by the worker's own cleanup, lobby.ts)"
npx wrangler d1 execute gone-fishing --remote --json --command "SELECT (SELECT COUNT(*) FROM lobbies) lobbies, (SELECT COUNT(*) FROM lobby_summary WHERE n > 0) sessions"

echo "== deploy without forwarding"
npm run deploy

echo "== live site"
curl -s -o /dev/null -w "sessions %{http_code}\n" "https://gone-fishing.elbad.workers.dev/sessions?player=98602"
curl -s "https://gone-fishing.elbad.workers.dev/sessions?player=98602" | python -c "import json,sys; print(len(json.load(sys.stdin)['sessions']), 'sessions listed')"
