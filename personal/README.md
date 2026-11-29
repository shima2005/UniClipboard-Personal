# UniClipboard Personal — v1 companion prototype

[ChatGPT] 2026-11-29. Base: upstream v1.6.1 (`476a7bae9b680d6d5a46b7af16e92205a3ca70ac`). AGPL-3.0; original copyright and license retained. This branch is independent of the upstream v2 main branch. Do not merge it into v2.

## Implemented in this increment

- Product analytics and the Rust diagnostics preference are opt-in by default, including their pre-settings runtime gates. Explicitly persisted consent is preserved. The existing WebView diagnostic transport already defaults off without a mirrored preference.
- `ios/UniClipboard-Personal.js`: Scriptable companion with a local Keychain configuration, authenticated parallel probes, deterministic reachable-PC selection for text upload, text download, optional target and connection status.
- No automatic replay of an ambiguous upload. If two PCs have different current clips, require an explicit target; v1's mobile API does not expose a reliable global copy timestamp.
- Mobile text guard blocks likely OTPs, credential assignments, token patterns and private keys. Heuristic only; no protection for arbitrary passwords or desktop clipboard capture is claimed.

## Setup (prototype; synthetic data only until network boundary is verified)

1. Install Tailscale on both PCs and mobile devices; use a private tailnet. Do not forward the mobile gateway port through a router.
2. UniClipboard v1's mobile gateway listens on all interfaces even when a Tailscale address is selected for advertisement. Before enabling it on an untrusted network, restrict TCP 42720 to the intended Tailscale interface/peers using Windows Firewall or change the Engine listener binding. Verify denial from a non-tailnet device. This branch does not configure firewall rules or alter account permissions.
3. On each PC enable Mobile sync and register a credential for each mobile device. Do not store credentials in Git or in shared Shortcut definitions.
4. Install Scriptable on iPhone/iPad and create a script named UniClipboard Personal. Paste the companion source and run it in the app with no input to configure PC 1/PC 2. Enter only Tailscale IPv4 addresses, port 42720, and each PC's own mobile credentials. Credentials are held in Scriptable Keychain. The HTTP link relies on the active trusted Tailscale tunnel; do not use on other networks without it.
5. Shortcuts: add Scriptable's Run Script action with a dictionary parameter:
   - Send: `{"action":"send","text":"<Clipboard or share sheet text>"}`. If output `ok` is false, display its error; otherwise show the selected device.
   - Receive: `{"action":"receive"}`. If output `ok` is true, copy its `text` to the clipboard. Otherwise show the error and leave the clipboard untouched.
   - Optional: `target` set to `PC 1` or `PC 2`; `{"action":"status"}` returns reachability; `{"action":"setup"}` configures devices.
6. Assign these Shortcuts to iPhone Back Tap or iPad Control Center on supported OS versions. Test with synthetic text before normal use.

## Existing settings to use without reimplementing

Retention: seven days, auto-clear enabled, skip pinned. Startup: normal mode, launch at login, start in background. Sync: automatic enabled. Privacy: verify both switches are off (especially for migrated profiles). Use the existing history/search/filters/Quick Panel/file transfer.

## Remaining

- Windows build and real iOS/iPadOS acceptance; no native compile performed in this environment.
- Verify diagnostic opt-in behavior across the complete desktop startup flow and verify mobile gateway isolation.
- File/image mobile transfer, global history reconciliation and shared pin/delete state, desktop sensitive-source guard, mobile notifications.
- Native Shortcut-only distribution is not implemented; Scriptable is the temporary runtime.

## Verification

Read-back of the committed Scriptable source and synthetic JS harness: seven pure logic assertions and eight mocked end-to-end scenarios passed (offline failover, conflicting clips, explicit target, OTP rejection before network, ambiguous PUT not repeated, offline error, binary rejection). No real networking or Windows/iOS testing. Rust regression test added; not executed here.
