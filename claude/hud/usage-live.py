#!/usr/bin/env python3
# Live Claude limits: token from macOS Keychain -> api.anthropic.com only -> ~/.claude/hud/cache/live-usage.json (0600).
# On any failure (offline, expired token) the file is left untouched, so the last numbers stay.
import json, subprocess, urllib.request, os, sys, tempfile
from datetime import datetime
out = os.path.expanduser("~/.claude/hud/cache/live-usage.json")
try:
    raw = subprocess.run(["security", "find-generic-password", "-s", "Claude Code-credentials", "-w"],
                         capture_output=True, text=True, timeout=10, check=True).stdout
    token = json.loads(raw)["claudeAiOauth"]["accessToken"]
    req = urllib.request.Request("https://api.anthropic.com/api/oauth/usage",
                                 headers={"Authorization": "Bearer " + token, "anthropic-beta": "oauth-2025-04-20"})
    j = json.load(urllib.request.urlopen(req, timeout=8))
    def w(x):
        if not isinstance(x, dict) or x.get("utilization") is None: return None
        r = x.get("resets_at")
        ts = datetime.fromisoformat(r.replace("Z", "+00:00")).timestamp() if isinstance(r, str) else r
        return {"used_percentage": x["utilization"], "resets_at": ts}
    doc = {"fetchedAt": __import__("time").time(), "five_hour": w(j.get("five_hour")), "seven_day": w(j.get("seven_day"))}
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(out)); os.fchmod(fd, 0o600)
    with os.fdopen(fd, "w") as f: json.dump(doc, f)
    os.replace(tmp, out)
except Exception as e:
    print("keep last:", type(e).__name__, file=sys.stderr); sys.exit(1)
