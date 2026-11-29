# UniClipboard Personal — v1 companion prototype

[ChatGPT] 2026-11-29. Base: upstream v1.6.1 (`476a7bae9b680d6d5a46b7af16e92205a3ca70ac`). AGPL-3.0; original copyright and license retained. This branch is independent of the upstream v2 main branch. Do not merge it into v2.

## Implemented

- Product analytics and Rust diagnostics are opt-in by default, including their pre-settings runtime gates. Explicitly persisted consent is preserved.
- `ios/UniClipboard-Personal.js`: Scriptable companion with local Keychain credentials, authenticated parallel probes, reachable-PC selection, text, image and single-file transfer, optional target, and connection status.
- Binary upload: PUT file followed by PUT metadata to the same PC. Binary retrieval checks expected size and re-reads metadata to detect a changed clipboard. No automatic retry of ambiguous uploads. Base64 is passed in memory to/from Shortcuts; this script creates no persistent payload file.
- If two PCs have different current clips, return `code: choose_target` and a device/type candidate list without clip content; v1's mobile API does not expose a reliable global copy timestamp. Mobile pause/resume is persisted in local Keychain; no network requests are made while paused.
- Mobile guard blocks likely OTPs, credential assignments, token patterns, private keys and some sensitive filenames. Windows capture now checks OS privacy markers, clipboard-owner executable exclusions and plain-text heuristics before exposing a snapshot to Engine. It cannot reliably recognize arbitrary passwords, browser extension owners, unknown owners, rich-text-only secrets or sensitive file contents. This is not a guarantee that all Engine ingestion paths are protected.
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
   - Optional: set `target` to `PC 1` or `PC 2`; on `code: choose_target`, use Choose from List on candidate names and rerun Receive with that target. `{"action":"status"}` returns authenticated reachability; `{"action":"setup"}` configures devices; `{"action":"pause"}` / `{"action":"resume"}` toggle local mobile sync. Check `ok` before changing the clipboard.
6. Assign the shortcuts to Back Tap or iPad Control Center on supported OS versions. Test with synthetic text, an image and a small file before normal use.

## Existing settings

Retention: seven days, auto-clear enabled, skip pinned. Startup: normal mode, launch at login, start in background. Sync: automatic enabled. Privacy: verify both switches are off (especially for migrated profiles). Use the existing history/search/filters/Quick Panel/file transfer.

## Windows capture privacy

The Windows platform capture adapter respects ExcludeClipboardContentFromMonitorProcessing, Clipboard Viewer Ignore and the CanIncludeInClipboardHistory/CanUploadToCloudClipboard DWORD flags (anything other than an explicit one is treated conservatively). It discards the observation if the clipboard sequence changes during capture. The default excluded executable names include 1Password, Bitwarden, KeePass, KeePassXC and Enpass. To extend this list, set the user environment variable `UC_PERSONAL_EXCLUDED_APPS` to semicolon-separated executable basenames (e.g. `example.exe;another.exe`) and fully restart the application/daemon. No environment setting has been applied.

The plain-text heuristic deliberately excludes digit-only strings of 4–8 digits, so some ordinary numbers will also be excluded. Clipboard ownership may be unknown or indirect; in that case the marker/content heuristics still apply, but executable attribution is not reliable. The adapter does not clear or change the OS clipboard. Native compilation and real capture tests remain required: use synthetic 6-digit OTP, harmless normal text, a protected clipboard marker, a configured test app, an image and a rapid clipboard change; verify protected observations do not appear in either PC's history. Existing history is not retroactively removed.

## Personal history preview

The optional `POST /api/personal/history` route uses the existing Engine ListHistoryEntries operation, protected by the existing mobile Basic Auth middleware. The route is disabled unless the daemon inherits `UC_PERSONAL_HISTORY_ENABLED=1`. Enable only after verifying Tailscale gateway isolation and reviewing all registered mobile credentials: enabling grants those credentials read access to history previews, not just the current clipboard. No persistent mobile cache, no write/delete/pin mutation, and no raw clipboard details. The response contains at most 50 entries, previews capped at 160 Unicode characters, and no-store cache control.

The Scriptable action `{"action":"history"}` combines up to four pages (200 entries) from each reachable PC in memory, orders favorites first then active time, and displays only entries active within seven days plus older favorites. Optional parameters: `query` (preview substring), `kind` (Engine content type), `pinnedOnly`, and `target`. Results mark offline/unavailable/truncated pages as partial. Identical stable Engine content IDs of the same type are now merged in memory; missing or malformed IDs remain separate. Copies retain device-local entry references. Favorite state is the union of visible copies for presentation only; no favorite mutation is performed. This is a view over PC history, not full history replication; no guarantee that all favorites fit within the bounded scan. Older items are hidden, not deleted by this action. Existing seven-day retention and skip-pinned settings remain the cleanup owner.

Engine fork `feature/personal-v1` now carries stored content identities through its history projection. The desktop pins code revision `524c5a7b77f608011564c0fec6310982f635c987`; Cargo.lock source identities were updated textually, not regenerated by Cargo. Stable-ID display deduplication is implemented. Bounded text inventory catch-up is now implemented experimentally; full mixed-content catch-up, shared favorite/unfavorite and old binary retrieval remain pending.

## Experimental observed-history recovery

The Personal Engine can now save a missing, older observed activation through the existing authenticated P2P pull transport without advancing the active register, rebroadcasting the activation, or writing the system clipboard. Enable only for a trial by setting `UC_PERSONAL_HISTORY_RECOVERY=1` in the daemon environment. Global and automatic sync, current member scope and receive preferences remain gates; the pull is reauthorized before storage. This increment handles verified inline plain text up to 1 MiB with a valid canonical snapshot identity, original timestamp within seven days, and no external blobs or file manifests. It skips existing identities without refreshing them and blocks simple digit-only OTP-like values. Historical capture keeps the original capture time for the entry rather than the import time. The option remains off by default.

This is opportunistic recovery of stale activations actually observed from a peer, not full historical inventory reconciliation. It does not recover every offline copy, old pinned content, binary content, or synchronized pin/unpin/deletion state. Previously deleted items within the window may reappear if another peer retains them. Native compilation, authenticated two-PC testing and retention behavior remain unverified; no environment changes or deployment made.

## Remaining

- Windows build, firewall syntax/runtime/negative network verification, actual Scriptable/Shortcuts acceptance and notification configuration.
- Global history reconciliation and shared pin/delete state; v1 mobile API exposes latest content only. The desktop pins the Personal Engine fork; no parallel plaintext database. Full inventory exchange and shared pin/unpin remain necessary.
- Mobile-to-mobile remote sync without an online PC is not implemented. Native Shortcut-only distribution is not implemented; Scriptable is the temporary runtime.
- Binary receive size and metadata checks do not cryptographically verify the downloaded bytes. A client-side download memory cap cannot be guaranteed if a server lies about response length.

## Verification

Previous increment: seven pure logic assertions and eight mocked text scenarios passed. Current increment: `node personal/tests/mobile-companion.test.cjs` equivalent harness executed against the committed Scriptable source (22/22 passed). Includes offline fallback, conflict, OTP rejection, upload ordering, ambiguous failure, binary decoding, unsafe filenames, size mismatch, metadata change and redirect suppression. No real networking or native compilation. Rust regression tests are present but not executed here. PowerShell is not installed in this environment.

Current increment: 27/27 synthetic mobile regression scenarios passed before commit, including pause/resume with zero network calls and conflict candidate output. Windows marker, app-name and text heuristic tests added to the Windows platform module; not compiled or executed here. No changes to main, real devices or permissions.

History increment: synthetic mobile regression suite 35/35 passed, including merged view, partial results, seven-day filtering, older favorites, preview search, type filtering, pause and bounded pagination. A Rust HTTP auth regression test was added but not run. No desktop build, real credentials, actual history or device testing performed.

Stable identity increment: 39/39 mobile mock regression cases passed. Rust identity projection tests added, not executed. Existing offline recovery deliberately supersedes older pending clips; do not replay them through normal clipboard dispatch. Full PC database convergence and pin/unpin synchronization remain unimplemented. No main merge or deployment.

History-only recovery increment: added Rust tests for timestamp/identity rejection, OTP exclusion, opt-in/pause and stale-observation store-only routing. Tests not executed because no Rust toolchain is available. Existing mobile tests are unchanged. Cargo lock pin updated textually, not regenerated. No main merge.

## Experimental inventory reconciliation (2026-11-30)

Both Personal PCs must inherit `UC_PERSONAL_HISTORY_RECOVERY=1` and have automatic/global sync enabled. The existing authenticated P2P pull stream now accepts versioned Personal inventory and historical item requests; normal content-hash pulls are unchanged. The serving device checks current membership via transport admission, per-peer send preferences, reconstructs and validates each plain-text item, and encrypts the inventory using the existing transfer cipher. The receiving worker polls currently online members every 30 seconds, walks 16-entry pages up to offset 9984, and requests only unknown content identities. Pages and item contents are independently validated. The history-only capture path preserves original creation time and does not activate the system clipboard. No new persistent inventory or server. The feature stays off by default; it has not been enabled on real devices.

Limitations: original timestamps within seven days and plain text only (1 MiB maximum); rich text, binary data, old favorites, pin/unpin and deletion replication remain pending. Offset pagination can shift under concurrent copies; repeating scans eventually revisit entries but convergence is not guaranteed. Offline/unknown peers are skipped. Existing partial entries are skipped. A deleted item retained on another peer can reappear. Rust parser/policy and mocked missing-item tests are added, but no native compilation or two-PC tests were executed. The desktop pins Engine code revision 524c5a7b77f608011564c0fec6310982f635c987; lockfile updated textually, not Cargo-regenerated.
