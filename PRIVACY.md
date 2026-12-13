# Privacy policy: Mobile Release Desk

*Last updated: December 12, 2026*

Mobile Release Desk is a Forge app for Jira Cloud. It runs entirely on Atlassian's Forge platform. It has no servers of its own and uses no analytics or tracking.

## What the app stores

The app keeps the following in Forge storage, which is hosted by Atlassian and scoped to your Jira site:

- **Settings:** the Jira project you chose and the App Store Connect app you connected.
- **Secrets:** your App Store Connect API key and the webhook secret, in Forge's encrypted secret storage.
- **Tester reports:**
  - the comment
  - device model, iOS version and build number
  - battery and network state
  - crash logs (up to 4,000 characters)
  - the Jira issue each report was filed in
- **Tester identity:** tester names and email addresses are **not** stored by the app. To count unique testers it keeps a salted SHA-256 hash of Apple's tester id. The salt is random for each installation, so the hash can't be linked to a person.
- **Builds and versions:** build numbers, version numbers and their TestFlight and App Review states.
- **Recent activity:** a log of what the app did, shown on the settings page.

## What the app writes to Jira

The app creates issues, comments, attachments (tester screenshots), versions and issue properties in the Jira project you choose. Issue descriptions include the tester's name and email as sent by Apple, so your team can follow up. This data lives in your Jira site, under your Jira permissions and Atlassian's data policies.

## Where data goes

- **Apple:** the app calls the App Store Connect API (`api.appstoreconnect.apple.com`) with your API key to read feedback, crash logs, builds and versions. It downloads screenshots from Apple's hosts.
- **Your Jira site:** as described above.
- **Rovo and MCP:** when someone uses the Rovo agent or an MCP client, the app returns tester reports only for issues that person can see in Jira. Testers are shown as "Tester 1", "Tester 2" and so on.

Nothing is sent anywhere else.

## Deleting data

- **Sample data:** "Remove sample data" on the settings page deletes the sample issues, versions and records.
- **Your App Store Connect key:** "Remove key" deletes it.
- **Everything else:** uninstalling the app removes its access to your site. Atlassian deletes the app's Forge storage under its own data retention policy.

## Contact

Questions or requests: [open an issue on GitHub](https://github.com/mzohaibcc/mobile-release-desk/issues).
