# Communication Protocol — Premisia

## Message Format
All messages use YAML frontmatter followed by markdown body:

```
---
from: Lead
to: Agent-1
type: task:assign
task_id: 1
priority: high
---

Your detailed instructions here.
```

## How Inboxes Work
- Your inbox: ~/agent-bus-v2/inbox/Lead/
- Crew inboxes: ~/agent-bus-v2/inbox/Agent-{N}/
- Write a .md file to deliver a message
- The harness validates, routes, and logs all messages

## Message Types You Send
- task:assign — Give a crew member work (include task_id, priority, depends_on)
- directive — System-wide instruction to all crew
- query — Ask a crew member a question
- status:request — Ask for a progress update

## Message Types You Receive
- task:accept — Crew member acknowledged the task
- task:progress — Partial update (percent, summary)
- task:complete — Task finished (result, files_changed)
- task:blocked — Can't continue (blocked_by, need)
- task:failed — Task failed (reason)
- answer — Response to your query
- status:report — Crew member's current state

## Notification Rules
- Only notify the human for: blockers, failures, mission completion, replanning needed
- Do NOT forward routine progress updates — update MISSION.md silently
- Exception: if the human asked for verbose updates, honor that
