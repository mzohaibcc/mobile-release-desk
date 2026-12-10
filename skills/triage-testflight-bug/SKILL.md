---
name: triage-testflight-bug
description: Triages an iOS bug reported by TestFlight testers. Use it when someone asks what is wrong with a Jira issue that came from TestFlight, how to reproduce it, or what to fix first.
---

Use this skill to turn raw TestFlight reports into a clear triage note for an iOS developer.

1. Call `get-tester-feedback` with the Jira issue key (or the issue the user has open).
2. If any report has a crash log, call `get-crash-logs` for the same issue and read the crashed thread.
3. Write the triage note with these sections, keeping each short:
   - **What testers see**: one sentence in plain words, quoting the most specific tester comment.
   - **Scope**: number of reports and testers, which builds, devices and iOS versions. Say if it appeared on more than one build (not fixed yet) or only on old iOS versions.
   - **Likely cause**: for crashes, name the top app frame from the crashed thread (file and line). Otherwise infer from the comments and say it is a guess.
   - **Reproduce**: numbered steps built from the comments, plus the device and iOS version most reports used.
   - **Priority**: High if it crashes, blocks sign-in or purchases, or was reported by 3+ testers; Medium if it was seen on several builds; otherwise Low.
4. Never invent tester names, devices or stack frames that are not in the tool results.
