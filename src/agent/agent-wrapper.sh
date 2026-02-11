#!/bin/bash
# ============================================================
# Fleeture Agent Wrapper
# Makes a Claude Code instance autonomous by:
# - Watching inbox for new messages
# - Processing them via Claude
# - Writing responses to outbox
# ============================================================

AGENT_NAME="$1"
AGENT_BUS_HOME="$HOME/agent-bus-v2"
INBOX="$AGENT_BUS_HOME/inbox/$AGENT_NAME"
OUTBOX="$AGENT_BUS_HOME/outbox/$AGENT_NAME"
STATE_DIR="$AGENT_BUS_HOME/.state/$AGENT_NAME"
PROCESSED="$STATE_DIR/processed.log"

if [ -z "$AGENT_NAME" ]; then
  echo "Usage: $0 <agent-name>"
  exit 1
fi

mkdir -p "$STATE_DIR"
touch "$PROCESSED"

echo "[$AGENT_NAME] Agent wrapper started"
echo "[$AGENT_NAME] Inbox: $INBOX"
echo "[$AGENT_NAME] Outbox: $OUTBOX"
echo ""

# Check if message was already processed
is_processed() {
  grep -qx "$1" "$PROCESSED" 2>/dev/null
}

# Mark message as processed
mark_processed() {
  echo "$1" >> "$PROCESSED"
}

# Process a single message
process_message() {
  local msg_file="$1"
  local msg_id=$(basename "$msg_file" .md)

  if is_processed "$msg_id"; then
    return
  fi

  echo "[$AGENT_NAME] Processing: $msg_id"

  # Read message content
  local content=$(cat "$msg_file")

  # Extract YAML frontmatter and body
  local from=$(echo "$content" | grep "^from:" | cut -d: -f2- | xargs)
  local type=$(echo "$content" | grep "^type:" | cut -d: -f2- | xargs)
  local body=$(echo "$content" | sed -n '/^---$/,/^---$/d;p' | sed '/^$/d')

  echo "[$AGENT_NAME] From: $from"
  echo "[$AGENT_NAME] Type: $type"
  echo "[$AGENT_NAME] Body: $body"
  echo ""

  # Invoke Claude to process the message
  local response=$(echo "$body" | claude --dangerously-skip-permissions 2>&1 | head -100)

  # Create response message
  local resp_id="resp-$(date +%s)-$msg_id"
  local timestamp=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

  cat > "$OUTBOX/$resp_id.md" <<EOF
---
from: $AGENT_NAME
to: $from
type: answer
id: $resp_id
timestamp: $timestamp
in_reply_to: $msg_id
---

$response
EOF

  echo "[$AGENT_NAME] Response written: $resp_id.md"
  echo ""

  # Mark as processed
  mark_processed "$msg_id"

  # Remove from inbox
  rm "$msg_file"
}

# Main loop
echo "[$AGENT_NAME] Starting autonomous loop..."
echo "[$AGENT_NAME] Waiting for messages..."
echo ""

while true; do
  # Check for new messages in inbox
  for msg_file in "$INBOX"/*.md 2>/dev/null; do
    if [ -f "$msg_file" ]; then
      process_message "$msg_file"
    fi
  done

  sleep 2
done
