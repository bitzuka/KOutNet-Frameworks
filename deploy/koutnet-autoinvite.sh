#!/bin/bash
set -uo pipefail

HOMESERVER="https://koutnet-matrix.duckdns.org"
TOKEN_FILE="/etc/conduwuit/invite-bot-token"
TOKEN=$(cat "$TOKEN_FILE")

ROOMS=(
    "!N9mQJvCwRc6eCyouYO:koutnet-matrix.duckdns.org"
)

invite_user() {
    local user_id="$1"
    for room in "${ROOMS[@]}"; do
        encoded_room=$(python3 -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1]))" "$room")
        result=$(curl -s -X POST "$HOMESERVER/_matrix/client/v3/rooms/$encoded_room/invite" \
            -H "Authorization: Bearer $TOKEN" \
            -H "Content-Type: application/json" \
            -d "{\"user_id\": \"$user_id\"}")
        echo "[$(date '+%Y-%m-%d %H:%M:%S')] invite $user_id -> $room : $result"
    done
}

echo "[$(date '+%Y-%m-%d %H:%M:%S')] koutnet-autoinvite started, watching for new registrations..."

journalctl -u conduwuit -f -o cat --since "now" | while IFS= read -r line; do
    if echo "$line" | grep -q "registered on this server"; then
        user_id=$(echo "$line" | grep -oP '(?<=New user ")[^"]+')
        if [ -n "$user_id" ]; then
            echo "[$(date '+%Y-%m-%d %H:%M:%S')] detected new registration: $user_id"
            invite_user "$user_id"
        fi
    fi
done
