# UniClipboard Personal — v1 companion prototype

[ChatGPT] 2026-11-29. Base: upstream v1.6.1 (`476a7bae9b680d6d5a46b7af16e92205a3ca70ac`). AGPL-3.0; original copyright and license retained. This branch is independent of the upstream v2 main branch. Do not merge it into v2.

## Implemented

- Product analytics and Rust diagnostics are opt-in by default, including their pre-settings runtime gates. Explicitly persisted consent is preserved.
- `ios/UniClipboard-Personal.js`: Scriptable companion with local Keychain credentials, authenticated parallel probes, reachable-PC selection, text, image and single-file transfer, optional target, and connection status.
- Binary upload: PUT file followed by PUT metadata to the same PC. Binary retrieval checks expected size and re-reads metadata to detect a changed clipboard. No automatic retry of ambiguous uploads. Base64 is passed in memory to/from Shortcuts; this script creates no persistent payload file.
- If two PCs have different current clips, require an explicit target; the v1 mobile API does not expose a reliable global copy timestamp.
- Mobile guard blocks likely OTPs, credential assignments, token patterns, private keys and some sensitive filenames. It cannot detect arbitrary passwords, sensitive file contents or desktop capture.
- `windows/Protect-MobileGateway.ps1`: opt-in, preview-first Windows Firewall rule plan scoped to TCP 42720, current Tailscale local IPv4, tailnet remote addresses and adapter. No rules are installed unless explicitly applied.

## Setup (prototype; synthetic data only until network boundary is verified)

1. Install Tailscale on both PCs and mobile devices; use a private tailnet with trusted members. Do not forward the mobile gateway port through a router.
2. Disable Mobile sync while setting up the gateway firewall. In an elevated PowerShell, run `./Protect-MobileGateway.ps1` to preview, then `./Protect-MobileGateway.ps1 -Apply` only after approval. The v1 listener itself still binds all interfaces. Verify access from the intended mobile device on Tailscale, denial from a non-tailnet device, and repeat after adapter/address changes. Check that firewall policies are effective. Roll back only the Personal rules with `-Remove -Apply` while Mobile sync is disabled. The script has not been executed on Windows; no permissions or settings have been changed.
3. On each PC enable Mobile sync, advertise the Tailscale address, and register separate credentials for each mobile device. Do not store credentials in Git or shared Shortcut definitions.
4. Install Scriptable on iPhone/iPad, create a script named UniClipboard Personal, paste the source, and run it with no input in the app to configure PC 1/PC 2. Enter only Tailscale IPv4 addresses, port 42720, and each PC's own mobile credentials. The HTTP link relies on the trusted active Tailscale tunnel.
5. Shortcuts: add Scriptable's Run Script action with a dictionary parameter:
   - Send text: `{"action":"send","text":"<Clipboard or share sheet text>"}`.
   - Send photo/file: configure the shortcut to accept one file/image from the share sheet; obtain its name (with extension), Base64 Encode the contents without line breaks, and pass `{"action":"sendFile","name":"<name>","base64":"<encoded file>"}`. Run in App for memory-heavy actions. Initial cap: 10 MiB decoded; no folder or multi-file support.
   - Receive: `{"action":"receive"}`. If output `ok` is false, show its error and leave the clipboard unchanged. If `type` is Text, copy `text`. If Image or File, Base64 Decode `base64`, set the name from `name`, and offer Quick Look / Save File / Share as appropriate. Avoid automatically saving into cloud storage. Show a completion notification with the device name, not clipboard content.
   - Optional: set `target` to `PC 1` or `PC 2`; `{"action":"status"}` returns authenticated reachability; `{"action":"setup"}` configures devices.
6. Assign the shortcuts to Back Tap or iPad Control Center on supported OS versions. Test with synthetic text, an image and a small file before normal use.

## Existing settings

Retention: seven days, auto-clear enabled, skip pinned. Startup: normal mode, launch at login, start in background. Sync: automatic enabled. Privacy: verify both switches are off (especially for migrated profiles). Use the existing history/search/filters/Quick Panel/file transfer.

## Remaining

- Windows build, firewall syntax/runtime/negative network verification, actual Scriptable/Shortcuts acceptance and notification configuration.
- Global history reconciliation, shared pin/delete state, desktop sensitive-source guard. v1 mobile API exposes latest content only; its history compatibility endpoints cannot provide real history. The v1 desktop Engine is a separate pinned dependency.
- Mobile-to-mobile remote sync without an online PC is not implemented. Native Shortcut-only distribution is not implemented; Scriptable is the temporary runtime.
- Binary receive size and metadata checks do not cryptographically verify the downloaded bytes. A client-side download memory cap cannot be guaranteed if a server lies about response length.

## Verification

Previous increment: seven pure logic assertions and eight mocked text scenarios passed. Current increment: `node personal/tests/mobile-companion.test.cjs` equivalent harness executed against the committed Scriptable source (22/22 passed). Includes offline fallback, conflict, OTP rejection, upload ordering, ambiguous failure, binary decoding, unsafe filenames, size mismatch, metadata change and redirect suppression. No real networking or native compilation. Rust regression tests are present but not executed here. PowerShell is not installed in this environment.
