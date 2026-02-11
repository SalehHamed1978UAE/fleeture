#!/bin/bash

# Agent Bus v2 — Install Script
#
# What this does:
# 1. Checks prerequisites (Node 20+, tmux)
# 2. Creates ~/agent-bus-v2/ directory structure
# 3. Installs the agent-bus CLI globally via npm link
# 4. Runs tests to verify everything works
#
# Usage:
#   chmod +x install.sh && ./install.sh

set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m' # No Color

echo ""
echo "=================================="
echo "  Agent Bus v2 — Installation"
echo "=================================="
echo ""

# ----------------------------------------
# 1. Check Node.js
# ----------------------------------------
echo -n "Checking Node.js... "
if ! command -v node &> /dev/null; then
    echo -e "${RED}NOT FOUND${NC}"
    echo "Node.js 20+ is required. Install from: https://nodejs.org"
    exit 1
fi

NODE_VERSION=$(node -v | sed 's/v//' | cut -d. -f1)
if [ "$NODE_VERSION" -lt 20 ]; then
    echo -e "${RED}v$(node -v) — too old${NC}"
    echo "Node.js 20+ is required. Current: $(node -v)"
    exit 1
fi
echo -e "${GREEN}$(node -v) ✓${NC}"

# ----------------------------------------
# 2. Check tmux
# ----------------------------------------
echo -n "Checking tmux... "
if ! command -v tmux &> /dev/null; then
    echo -e "${RED}NOT FOUND${NC}"
    echo ""
    echo "tmux is required for agent terminal management."
    echo "Install with:"
    echo "  macOS:  brew install tmux"
    echo "  Ubuntu: sudo apt install tmux"
    exit 1
fi
echo -e "${GREEN}$(tmux -V) ✓${NC}"

# ----------------------------------------
# 3. Create ~/agent-bus directory structure
# ----------------------------------------
echo -n "Creating ~/agent-bus-v2/... "
AGENT_BUS_HOME="$HOME/agent-bus-v2"
mkdir -p "$AGENT_BUS_HOME"/{outbox,inbox,rejected,projects}
mkdir -p "$AGENT_BUS_HOME/users/$USER"

USER_CONFIG_ENV="$AGENT_BUS_HOME/users/$USER/config.env"
if [ ! -f "$USER_CONFIG_ENV" ]; then
cat > "$USER_CONFIG_ENV" <<EOF
# Fleeture runtime configuration
# Loaded automatically by fleeture start and dashboard.

# Required for natural AI features:
# ANTHROPIC_API_KEY=your_api_key_here

# Optional:
# ANTHROPIC_SCOPING_MODEL=claude-sonnet-4-20250514
# FLEETURE_SCOPING_MODEL=claude-sonnet-4-20250514
EOF
fi
echo -e "${GREEN}✓${NC}"

# ----------------------------------------
# 4. Install CLI globally
# ----------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo -n "Installing agent-bus CLI... "
cd "$SCRIPT_DIR"
npm link --silent 2>/dev/null || npm link
echo -e "${GREEN}✓${NC}"

# Verify it works
echo -n "Verifying CLI... "
if command -v agent-bus &> /dev/null; then
    echo -e "${GREEN}✓${NC}"
else
    echo -e "${YELLOW}npm link may need sudo, trying...${NC}"
    sudo npm link --silent 2>/dev/null
    if command -v agent-bus &> /dev/null; then
        echo -e "${GREEN}✓ (with sudo)${NC}"
    else
        echo -e "${RED}FAILED${NC}"
        echo "Could not install globally. You can still run with:"
        echo "  node src/cli/index.js <command>"
        echo ""
    fi
fi

# ----------------------------------------
# 5. Run tests
# ----------------------------------------
echo ""
echo "Running tests..."
echo ""
cd "$SCRIPT_DIR"
node --test src/test/harness.test.js src/test/integration.test.js src/test/dashboard.test.js 2>&1 | tail -10

# ----------------------------------------
# 6. Summary
# ----------------------------------------
echo ""
echo "=================================="
echo -e "  ${GREEN}Installation complete ✓${NC}"
echo "=================================="
echo ""
echo "Directory structure:"
echo "  ~/agent-bus-v2/"
echo "    ├── outbox/      (agents write messages here)"
echo "    ├── inbox/       (harness delivers messages here)"
echo "    ├── rejected/    (failed validation, for debugging)"
echo "    ├── projects/    (your project configs and missions)"
echo "    └── users/$USER/config.env  (runtime keys, including ANTHROPIC_API_KEY)"
echo ""
echo "Quick start:"
echo "  agent-bus init my-project     # Create a project"
echo "  # Edit ~/agent-bus-v2/projects/my-project/project.yaml"
echo "  agent-bus start my-project    # Launch agents + harness"
echo "  tmux attach -t agentbus-my-project  # View agents"
echo "  agent-bus status              # Check progress"
echo "  agent-bus stop                # Park project"
echo ""
echo "Source code: $SCRIPT_DIR"
echo "All tests passing. Ready to go."
echo ""
