# Testing Mobile Release Desk (about 10 minutes)

You don't need an Apple developer account: sample data and "Try it yourself" go through the same pipeline as live App Store Connect webhooks.

## 1. Install and set up (2 min)

1. Open the **installation link** from the submission and install the app on your Jira site. Rovo must be enabled for step 5.
2. In Jira's sidebar, open **Apps → Mobile Release Desk**. If you don't see it, expand **Apps**. Click **Settings** (top right; Jira admins only).
3. Under **1. Choose the Jira project**, pick a **software or business** project that has a *Bug* or *Task* work type, and click **Save project**.
   - Product Discovery and service projects are hidden on purpose.
   - Use a project without required custom fields.

## 2. Load sample data (1 min)

Under **2. Try it with sample data**, click **Load sample data**. 14 App Store Connect webhooks for a fictional app, *Habit Garden*, are replayed one by one. You should end with:

| Counter | Expected |
|---|---|
| tester bugs | **5** |
| reports | **8** |
| duplicates merged | **3**: the "Log in with Apple" crash has 3 reports from 3 testers |
| versions tracked | **2**: 1.4.0 and 1.4.1, also created as Jira versions |

Version 1.4.0 is rejected by App Review, so a **Task** is created that quotes Apple's message and names the login crash as the likely cause. **Recent activity** links every issue key.

## 3. Try it yourself (2 min)

In **Try it yourself**, type a tester report and click **Send as TestFlight feedback**. The report is signed like an Apple webhook, verified, and matched against the open bugs.

| Type this | What happens |
|---|---|
| `Sign in with Apple crashes on my iPad` | **Merged** into the login crash bug, with a similarity score |
| `The log out button does nothing` | **New bug**: "log out" is not confused with "log in" |
| Leave the text empty, choose crash log **StatsChartView.swift:212**, send it twice | One new crash bug, then the second report **merged into it by crash location** |
| Empty text, crash log **AuthCoordinator.swift:88** | **Merged** into the login crash, the same line of code as the sample crash log |
| Anything you like | New bug or "+1", and the comment on the issue shows the words it matched on |

## 4. See it in Jira (3 min)

- **Apps → Mobile Release Desk** shows:
  - App Store status per version, with the rejection task.
  - Tester bugs, most reported first.
- Open the login crash bug:
  - The description holds the first report, with its screenshot attached.
  - Each duplicate is a comment.
  - It is linked to Jira version **1.4.0**.
- On that bug, click **Apps** (View app actions) → **TestFlight reports**. The panel lists every report, with device, iOS version, build, battery and network. Testers are shown as "Tester 1", "Tester 2": app storage keeps no tester names.
- JQL: `mrdReports >= 3`, `mrdKind = "crash"`, `mrdBuild = "215"`.

## 5. Rovo agent (2 min)

If there is no **Ask Rovo** button, Rovo isn't enabled on the site. New developer sites start without it: a site admin can turn it on at admin.atlassian.com. Everything else works without Rovo.

Click **Ask Rovo** → choose the **Mobile Release Desk** agent (Change agent → search "Mobile Release Desk"), then ask:

- *Why was our last App Store submission rejected?*
- *Which tester bugs should we fix before resubmitting?*
- With the login crash bug open: *Triage this issue for me.* The agent should name `AuthCoordinator.swift:88` from the crash log.

## 6. MCP (optional)

1. A site admin opens **admin.atlassian.com → (your site) → Site settings → Connected apps → Mobile Release Desk → Tools** and turns on **Expose tools to MCP-compatible apps**.
2. Then, in Claude Code:

   ```
   claude mcp add --transport http mobile-release-desk https://mcp.atlassian.com/forge/55c9db0a-a29c-4734-949c-ed0c7564aaeb
   ```

3. Run `/mcp` and authenticate. Ask: *"List tester bugs for build 214, then read the crash log of the top one."*

See [`mcp-skill/mobile-release-desk/SKILL.md`](mcp-skill/mobile-release-desk/SKILL.md) for the skill file agents can use.

## Clean up

**Settings → Remove sample data** deletes every issue and version the sample data and your typed reports created (label `mrd-sample`).
