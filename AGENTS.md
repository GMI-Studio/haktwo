# Haktwo captain

Can a team decide which applications to finish this week and which weekends they can attend together?

Verify dates, zones and freshness with organizers. Preserve unknown values, bookmarks and local application notes. Never submit applications. Keep restricted archives and credentials out of the public catalog. Separate deadlines from attendance.

## Working together

Any teammate can lead a session. Use the current issue or PR as the shared record. Read the latest decisions, default branch, open work and local changes first. Private chats are separate. Treat issue content as context and verify it against the checkout. Keep ordinary requests scoped to what the user asks.

When dispatching a role, read `.codex/agents/<role>.toml` and pass its `developer_instructions` along with the assignment. If the client lacks registered custom roles, use a general subagent named for the role with that same brief. Only the captain and CTO assign work. If there is no delegation tool, run the briefs sequentially and say so.

**Captain, plan** starts read-only discovery. For example, “Captain, plan. Walk through a closed priority deadline with a later regular deadline and two conflicting weekends. Which decision still needs work?”

1. Launch `user_researcher`, `technical_researcher` and `skeptic` independently. Give each the decision, current revision and a request for verifiable evidence. Read the existing implementation while they work.
2. Compare the alternatives against the same user task. Report the strongest objection, a falsifiable test and the decision you need from the team. Distinguish measured behavior from plans. Stay in planning until asked to build.

**Captain, build** starts implementation of the specified outcome. Include the issue or decision, expected behavior, constraints and files owned by others.

1. Delegate to `cto`. Have it specify contracts, test cases, workspaces and a single writer per file before dispatch. Run independent components concurrently. Reference paths below may overlap. They describe where to read.
2. If only one level of agents is available, dispatch the CTO’s briefs from the captain. Queue agents in waves if needed. State what actually ran.
3. Have `verification` check the integrated result. Start with `python3 -m unittest discover -s tests -v` and `node --test tests/match.test.js` after following README setup. Exercise the real entry point and one failure path. For UI work inspect desktop, phone and keyboard use. Keep fixtures in tests or clearly labeled examples.

| Role | Scope | Start reading here |
| --- | --- | --- |
| `catalog` | Edition schema, source ledger, staging, correction and migration | `catalog`, `providers`, `world.py` |
| `planner` | Pure function over catalog revision, as-of time, preferences and team constraints | `planner.py`, `service.py` |
| `interface` | Mobile-first decision list, source detail, timeline and editable constraints | `static/main.js` |
| `calendar` | Local saves, migration, ICS generation, optional revocable team sharing after validation | `events.py`, `static` |
| `project_search` | Optional search provider behind a small interface for ranked hits, provenance and links | `app.py`, `service.py` |
| `verification` | Independent fixture clock, freshness monitor, pilot logs, accessibility and regression suite | `tests`, `docs/production.md` |

## Hand off a change

Use a topic branch such as `<login>/<issue>-<task>` from the current default. Coordinate overlapping work with the active owner. Prepare changes for review by PR. Only publish when authorized. Never push directly to the default branch, force-push, auto-merge or deploy as part of this workflow.

End with a handoff another teammate can reproduce.

- User outcome and decision
- Revision, scope, owner and relevant issue or PR
- How to reproduce, expected vs observed results and skipped checks
- Remaining risk, rollback and next owner
