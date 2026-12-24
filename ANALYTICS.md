# Jiwa desktop measurement

Jiwa uses a GA4 Web stream with a Google tag in a dedicated Electron session. The static page at `https://jiwa.invalid/` is served in memory. It is not a public site. Page views and advertising features are disabled in the tag configuration. Keep Enhanced Measurement off for this stream. The GitHub repository page does not run the tag.

## Reading reports

Use **Reports → Realtime** for recent activity. An active user is not necessarily online right now. Only opted-in devices that can reach Google are represented. A user with two devices can count twice. Clearing analytics data or re-enabling analytics can create a new identity.

| Event | Meaning |
| --- | --- |
| `first_opt_in` | A new consent period, not an installation count |
| `desktop_open` | Start of measurement at launch or when enabled |
| `desktop_close` | Best-effort quit signal. Fast shutdown or a crash can prevent delivery |
| `active_minute` | One sample per minute during a task, voice session or focused use with recent input. Multiply the event count by 60 for estimated seconds |
| `command_started` | A command routed to the desktop handler or web shortcut |
| `voice_started` | A voice session or local dictation started |
| `update_downloaded` | The in-app updater completed its download |
| `update_installed` | A different version launched since the previous measured run, including manual changes |

In **Admin → Custom definitions**, register event-scoped dimensions for `desktop_version`, `desktop_os` and `provider_group`. The provider category describes the selected route, not a successful API request or token usage. Optionally register `active_seconds` as an event-scoped custom metric in seconds. Use these event counts for desktop analysis. A hidden tag page does not measure dashboard engagement like a visible website.

## Verification

Run `node --test test/analytics.test.js` for the consent and event policy. Run `node scripts/start.js scripts/check-analytics.js` to download the tag and capture analytics requests locally without forwarding them to GA4. Run `node scripts/start.js scripts/check-update-ui.js` to test the dashboard toggle. For an end-to-end check, use a consenting test device and look for `desktop_open` in the correct property's Realtime events. Offline events are not stored for replay.
