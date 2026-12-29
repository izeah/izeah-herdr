#!/bin/sh
# Saves Claude Code's status line input for the Herdr agent-usage panel, prints a short line.
in=$(cat)
printf '%s' "$in" > ~/.claude/hud/cache/last-input.json.tmp && mv ~/.claude/hud/cache/last-input.json.tmp ~/.claude/hud/cache/last-input.json
printf '%s' "$in" | python3 -c 'import json,sys
d=json.load(sys.stdin);print(d.get("model",{}).get("display_name","Claude"))' 2>/dev/null || echo Claude
