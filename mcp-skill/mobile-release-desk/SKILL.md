---
name: mobile-release-desk
description: Works with iOS TestFlight bugs and App Store review status that the Mobile Release Desk Jira app tracks. Use it when the user asks which TestFlight bugs are open, whether a build or version is ready to ship, what testers reported on a Jira issue, or wants to fix a crash that testers hit.
---

# Mobile Release Desk

Mobile Release Desk is a Forge app for Jira. It turns TestFlight tester feedback into Jira bugs, merges duplicate reports, and tracks App Store review status for each app version. Its tools are served by the Atlassian MCP server.

## Setup (once)

1. Install the app on your Jira site. A site admin then opens **Site settings › Connected apps › Mobile Release Desk › Tools** and turns on **Expose tools to MCP-compatible apps**.
2. Add the server to your agent. In Claude Code:
   ```
   claude mcp add --transport http mobile-release-desk https://mcp.atlassian.com/forge/55c9db0a-a29c-4734-949c-ed0c7564aaeb
   ```
   Then run `/mcp`, choose **mobile-release-desk**, then **Authenticate**, and approve your Jira site.
3. Copy this folder to `~/.claude/skills/mobile-release-desk/` (or to `.claude/skills/` in your iOS project).

The tools act as you: they only return Jira issues you are allowed to see.

## Tools

Your client may add a prefix or suffix to these names (for example `list-tester-bugs_production`).

| Tool | Input | Returns |
|---|---|---|
| `list-tester-bugs` | optional `build` (e.g. `214`) or `version` (e.g. `1.4.0`) | Bugs from TestFlight, most reported first: issue key, summary, report and tester counts, builds, devices |
| `get-tester-feedback` | `issueKey` | Every report merged into the issue: tester comment, device, iOS version, build, battery, network, whether it has a crash log |
| `get-crash-logs` | `issueKey` | Crash logs testers submitted, with build, device and iOS version |
| `get-release-status` | optional `version` | App Store review status and history for each version, the Jira task for a rejection, and the TestFlight status and bug count of each build |

## Workflows

### "What's broken in build 214?"
1. Call `list-tester-bugs` with `build: "214"`.
2. Answer with a short list: issue key, summary, how many testers. Put crashes and sign-in or purchase bugs first.

### "Can we ship 1.4.1?"
1. Call `get-release-status` with `version: "1.4.1"`.
2. Call `list-tester-bugs` with the same version.
3. Say yes only if App Store review is not rejected and no open tester bug blocks sign-in, purchases or crashes the app. Otherwise list what blocks it, with issue keys. If there is a rejection task, name it.

### "Fix MOBL-64" (in a code editor)
1. Call `get-tester-feedback` with the issue key to learn what testers did and on which devices.
2. If any report has a crash log, call `get-crash-logs`. In the crashed thread, find the first frame from the app itself (not `libsystem_*` or Apple frameworks). It gives the file and line, for example `AuthCoordinator.swift:88`.
3. Open that file in the user's project, explain the likely cause, and propose a fix. Mention the iOS versions and devices to test on.

### "Triage MOBL-64"
Write a short note: what testers see (quote the clearest comment), scope (reports, testers, builds, devices, iOS versions), likely cause, steps to reproduce, and priority. Priority is High if it crashes, blocks sign-in or purchases, or 3+ testers reported it; Medium if it was seen on several builds; otherwise Low.

## Rules

- Testers appear as "Tester 1", "Tester 2" and so on. Don't ask for or guess their names.
- Never invent devices, builds or stack frames that the tools did not return.
- If a tool returns `found: false`, the issue is not a TestFlight bug or you can't see it. Say so.
