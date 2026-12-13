# Mobile Release Desk

**TestFlight feedback, crashes and App Review, inside Jira.** A Forge app for iOS teams.

When a TestFlight tester shakes their phone to report a bug, Apple keeps it in App Store Connect, where the people who triage work in Jira never look. Teams copy reports across by hand or lose them. Atlassian's own tracker has had this request open since 2019: [JSWCLOUD-18031, "Webhook to submit bugs from App Store Connect to JIRA"](https://jira.atlassian.com/browse/JSWCLOUD-18031).

Mobile Release Desk listens to App Store Connect webhooks and keeps Jira up to date:

| In App Store Connect | In Jira |
|---|---|
| A tester sends feedback with a screenshot | A **Bug** with the comment, screenshots, device, iOS version, build, battery and network |
| Another tester reports the same thing in other words | A **"+1" comment** on the existing bug, not a duplicate. The comment shows the words it matched on |
| A tester's app crashes | The crash log is attached; crashes at the **same line of code** (`AuthCoordinator.swift:88`) are grouped, with or without a comment |
| A bug marked Done is reported again | A **"Possible regression"** warning on the bug |
| A build is uploaded | A **Jira version** for its marketing version (1.4.0), with the bug linked to it |
| App Review **rejects** a version | A **Task** with Apple's message and the tester bug that most likely caused it |

## Where it shows up

- **Release page** (sidebar → **Apps** → **Mobile Release Desk**), for everyone on the team:
  - App Store and TestFlight status for every version, with the rejection task.
  - Tester bugs ranked by how many testers hit them.
  - A **Settings** button, for Jira admins.
- **Settings page** (admins): choose a project, load sample data, type your own tester reports, connect App Store Connect.
- **Issue panel**: on any tester bug, click **Apps** (View app actions) → **TestFlight reports** to see every merged report, device and crash log.
- **Rovo agent** "Mobile Release Desk": *"What did testers report in build 215?"*, *"Why was 1.4.0 rejected?"*, *"Triage this issue."* It uses a reusable skill (`skills/triage-testflight-bug`) and 4 actions.
- **MCP**: the same 4 actions are exposed through the Atlassian MCP server (`rovo:mcp`), so Claude Code, Cursor and other agents can read crash logs and fix the code. See [`mcp-skill/mobile-release-desk/SKILL.md`](mcp-skill/mobile-release-desk/SKILL.md).
- **JQL**: `mrdReports > 2`, `mrdBuild = "214"`, `mrdKind = "crash"` (issue entity properties).

## Try it without an Apple account

1. In Jira's sidebar open **Apps → Mobile Release Desk**, then click **Settings**.
2. **Choose a project** (a software or business project with a Bug or Task type) and save.
3. **Load sample data.** 14 webhooks for a fictional app, *Habit Garden*, are replayed through the real pipeline:
   - 8 tester reports become **5 bugs**, with **3 duplicates merged**: the login crash has 3 reports from 3 testers.
   - **2 Jira versions** (1.4.0 and 1.4.1) are created.
   - **1 App Review task** points at the login crash as the likely cause.
4. **Try it yourself**: type a report and send it.
   - *"Sign in with Apple crashes on my iPad"* is merged into the login bug.
   - *"The log out button does nothing"* becomes a new bug; it isn't confused with log in.
   - Choose a crash location with no comment to see crashes grouped by where they happened.
5. **Remove sample data** deletes every issue and version it created (label `mrd-sample`).

## How it works

```
App Store Connect ──webhook (HMAC-SHA256 signed)──▶ Forge web trigger ─▶ verify ─▶ parse
                                                                                  │
                     App Store Connect API (JWT ES256) ◀── fetch details ◀────────┘
                                                                                  │
          normalise ─▶ match: same crash line? similar words? ─▶ Jira (as the app)
                                                                   new bug / +1 comment / version / task
```

- `src/webhook.js`: verifies Apple's signature with a timing-safe compare before reading anything, then hands off to the pipeline. "Try it yourself" signs its report the same way and goes through the same function.
- `src/pipeline.js`: one function per event type, with idempotency by event id.
- `src/core/similarity.js`: explainable duplicate matching.
  - Crash location first, then Jaccard similarity over normalised word stems.
  - "log in", "log out" and "sign up" are kept apart.
  - At least one specific word must match, not just "screen" or "button".
- `src/apple/`: Apple JWT, API client and payload normalisers, built from Apple's documented formats ([`docs/apple-asc-reference.md`](docs/apple-asc-reference.md)).
- `src/rovo/actions.js`: every Rovo and MCP read is checked against the caller's own Jira permissions.

## Privacy

- **Tester names and emails** are written only into the Jira issue text, where your team needs them.
- **App storage** keeps a salted SHA-256 of Apple's tester id, so it can count unique testers. The salt is random per install and kept in Forge secret storage.
- **The panel, Rovo and MCP** show testers as "Tester 1", "Tester 2".
- **The App Store Connect key and webhook secret** are stored encrypted in Forge secret storage.

## Develop

```bash
npm install
npm test                    # 27 tests: pipeline, duplicate matching, Apple auth and parsing, typed reports
forge lint
forge deploy --non-interactive -e development
```

Permissions: `read:jira-work`, `write:jira-work`, `manage:jira-project` (versions), `storage:app`. Egress: Apple's API and screenshot hosts only.

## Known limits

- Apple's API doesn't expose App Review's rejection message, so with live data the task links to Resolution Center. Only the sample data includes the message and the "likely cause" ranking.
- Reports are processed one webhook at a time. Two reports of a new bug arriving in the same second could create two issues.

MIT licensed.
