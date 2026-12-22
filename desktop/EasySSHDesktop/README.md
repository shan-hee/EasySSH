# EasySSH Desktop

EasySSH Desktop is the Wails v3 shell for the embeddable SSH/SFTP workspace. The desktop home screen keeps the web terminal workspace shape, while moving dashboard navigation and administration concerns out of the first window.

## Scope

- Wails v3 desktop shell with a compact SSH/SFTP workspace first screen.
- Runtime bridge for platform, version, capability, and data directory information.
- Icon entry points for desktop-only controls such as theme and workspace settings.
- Local single-user task management with run history, progress events, cancellation, retry, cleanup, retention, and linked notifications.
- Build metadata for Windows, macOS, and Linux. CI and GitHub Releases currently produce the Windows build only.

## Product Boundary

Desktop shares the core EasySSH workspace capabilities with Web: SSH terminal, SFTP, file transfers, scripts, task management, monitoring, Docker helpers, AI assistant, activity logs, and local backup/restore. The task-management UI is shared with Web, while Desktop stores runs and events in its own local SQLite tables under the `local_owner` identity and never reads or writes the Web task API. Portable backups include task runs, task events, and linked notifications; active task snapshots restore as interrupted failures because execution contexts cannot be resumed on another process.

Desktop is a single-user local app. It should use `local_owner` / `owner` runtime semantics and local data-owner markers when Web-shaped data requires a `user_id`, but it must not introduce the Web owner-account system. Keep these Web-only concerns out of Desktop unless a future product decision explicitly changes the boundary:

- Owner login/session management, 2FA, and account lockout.
- Audit, login-log, security-policy, rate-limit, and IP-allowlist administration.
- Web sharing grants, Web access tokens and hosted MCP, chat connections, and scheduled automation pages. Desktop can open a share issued by a Web instance but does not issue shares itself. Desktop task management is limited to locally executed operations and intentionally excludes Web schedules.

When Desktop reuses Web components, prefer adapter props such as `desktopMode` and runtime capabilities to keep the visible UI local and personal.

## Local MCP

Local MCP is opt-in. The owner creates a device-local client in **MCP access** and chooses servers and a permission mode. The desktop accepts local clients over a Windows pipe restricted to the current user or a Unix socket in a private directory. The same executable runs as a stdio bridge with `mcp serve` and `EASYSSH_MCP_TOKEN`. It never opens a second database. The bridge can launch the desktop using the current user's EasySSH/mcp.json settings. No Web service or AI provider configuration is required.

The local client entry is `easyssh-local`. One-click setup targets Codex, Claude Code, Cursor and VS Code user configuration. It writes a bearer secret to the client's environment configuration. Keep the file private. Refresh it after rotation or moving the executable. Revoking a grant invalidates sessions and requests cancellation of running work, but does not edit third-party configuration or undo remote effects. Access belongs to the credential, not a verified process name.

Only local server records are eligible. Group and tag matches use union semantics and are evaluated at execution time. Read-only clients can read files with the SSH account's permissions. Arbitrary commands and scripts have that account's full privileges. In ask mode a session approval applies to the same tool and server connection revision on that live connection, and to the same script version for scripts. Requests expire after two minutes. Commands and scripts run in the task center with a 120-second execution timeout. An interrupted wait does not replay a submission. Recheck the task or remote state if its outcome is unknown.

## File uploads

The local-owner file panel streams browser-selected and dropped files through the authenticated loopback gateway at `/sftp/upload`. Go streams the request body directly to SFTP and reports remote-write progress through the existing transfer task. This path does not base64-encode the file or apply the text editor's 5 MiB limit. Native local-path uploads use the same streaming and atomic replacement implementation. Cancellation interrupts the input and SFTP operation; incomplete uploads never replace the destination. Web instances and shared workspaces retain their own upload policies.

## Build

From this directory:

```bash
PATH="$(go env GOPATH)/bin:$PATH" wails3 task windows:build ARCH=amd64
```

The Windows amd64 executable is written to `bin/EasySSH.exe`. The GitHub Release asset is `EasySSH-windows-amd64-desktop.zip`.

The release zip contains a single top-level `EasySSH.exe`. The same asset is used for manual downloads and desktop one-click updates.

Desktop data is stored in the `data` folder next to the desktop executable. The app creates that folder on startup when it does not exist.

## Layout

- `main.go`: executable entry point and embedded frontend/icon assets; delegates to `app.Run`.
- `internal/app/`: desktop application assembly, Wails services, native window boundary, local execution and remote workspaces. Platform Go files and the macOS Objective-C launcher live here with their consumers.
- `internal/accesslink/`: desktop launch-link parsing and validation.
- `internal/storage/schema/`: desktop SQLite initialization definitions and embedded schema.
- `frontend/`: desktop frontend entry and generated Wails bindings.
- `build/`: platform assets, binding generation and packaging metadata.

The desktop runtime belongs to the desktop module. Only capabilities used by both hosts belong in the repository's `shared` module. The runtime remains one application package where service lifecycles and private helpers are tightly coupled; this relocation does not add forwarding interfaces between those services.

Moving service types out of `main` changes Wails binding identifiers and generated import paths to `github.com/easyssh/easyssh-desktop/internal/app`. Regenerate bindings and update frontend imports together when integrating the frontend. No old-package aliases or forwarding services are provided. The native remote-window allowlist derives the package path from the actual service type.

## Device sync

The desktop **Data & sync** page contains synchronization and local backup/restore. Its header switch pauses/resumes this desktop; the matching Web account-settings switch pauses/resumes all device sync requests for that account. Enter the server origin and a device name, then sign in using the system browser. Check the verification code and approve the displayed account before returning to the desktop app. Approval requests expire after five minutes. HTTPS is required, except for localhost development. Web device management lives in **Account settings → Data & sync**; system backup/restore remains in system settings. Device credentials expire after 90 days. Approving a device, changing its scopes and revoking it are done by the signed-in owner of the Web instance.

Merging runs in Go on both ends through the shared `shared/syncengine` package; the WebView only schedules rounds and displays status. The server is the hub of a space: it assigns every accepted field edit an increasing version, and the desktop reports each edit together with the version it was based on. Neither executable needs Node.js or CGO for sync. Sync protocol 6 is incompatible with protocol 5 (Automerge documents), so both sides must be upgraded together. The upgrade only clears the sync documents: device authorization, enrollment and local data are kept, and the first exchange afterwards realigns automatically.

Each request and its source snapshot are persisted before network IO. Retrying after a network failure or restart uses the same replica identity and request sequence; the hub retains the last write receipt per replica and never replays an acknowledged write. Every sync document carries the server's timeline identity. When the server was restored from a backup, or its documents were cleared, the desktop drops its baseline without touching local data and merges again by value: equal values change nothing, records one side lacks are added to it and never treated as deleted, differing key fields become conflicts and other differing fields follow the server. After authorizing again the desktop starts a new request sequence. Local edits made during a request are preserved and sent after its acknowledgement, including reverting a value to its previous content.

A synchronization round starts on application startup, when the network comes back (`online`), shortly after a local server or script edit (debounced by 500 ms), and when a local AI session becomes idle or closes. There is no periodic or focus-triggered round; the 15-second timer on the sync page only refreshes the displayed status. Synchronization includes server connection settings, server order, groups, tags, and scripts. Browser authorization separately grants server credentials, personal AI configuration/API keys, and AI conversation history. Each additional scope starts disabled on the desktop, including after reconnecting. Shared system AI keys, account/device tokens, live terminal handles and execution grants are excluded. Without the credentials scope, new connections require locally configured credentials. A received change to a connection's address/authentication bundle clears that connection's locally saved password/key association to avoid using a credential against a different target.

The first connection receives remote records without enrolling existing local data. Newly created or imported local records remain local until explicitly selected in **Choose data to sync**. Selecting a local record assigns it to the active space; selecting a record from another space makes a new metadata-only copy without its password or private-key association. The original remains in its original space. Tags are attributes of the selected servers/scripts. A group is synchronized as its own record and is enrolled together with the servers that reference it; servers left in another space keep their original group.

A space is derived from the persistent server instance UUID and user UUID. `desktop_sync_spaces` retains each space's document (the values last acknowledged by the server, their versions and the sync cursor) and last-sync time; `desktop_sync_records` maps remote records to fresh local primary keys. `desktop_sync_state` holds only the active binding, encrypted device credential, enabled flag and CAS revision. Remote identifiers never directly overwrite local primary keys. Only the active space participates in an exchange. Offline records from all spaces remain usable locally, and their edits are reconciled when that same space is reconnected.

Independent fields merge automatically. Connection parameters and script contents are atomic values; concurrent values can be reviewed in the sync page. Deletions propagate within their original space. Signing out removes the local credential and attempts to revoke it remotely, while preserving ownership and sync history. If remote revocation cannot be confirmed, the UI directs the user to revoke the device in Web account settings. Signing into another account never transfers the previous space's records. Sync history, ownership mappings and device grants are excluded from portable backups. New records restored from a backup remain local; explicitly overwriting an already-enrolled local record updates that record in its existing space.

Supplementary documents contain only random immutable-payload references; passwords, private keys, API keys and conversation bodies do not enter the sync document. Go transfers payloads over HTTPS and encrypts sync objects at rest on both ends. Existing AI history tables keep their existing storage policy. This is a trusted-server design, not end-to-end encryption: the server can decrypt data. Private-key passphrases entered temporarily are not persisted or synchronized. Turning a scope off or revoking a device does not erase previously downloaded copies.

Personal AI configurations are keyed by space. Existing sessions retain their configuration space after logout/account changes. Copying unassigned local AI configuration into the active space is explicit. Existing conversations must be selected to enroll; while conversation sync is enabled, newly created conversations join the active space automatically. Copying a conversation from another space creates fresh identifiers, removes cross-space server references and restores read-only history.

Each AI conversation has a separate reference document. Messages retain identifiers and parent relationships within a version. Concurrent histories remain separate versions instead of interleaving unrelated answers. Both Web and desktop conflict panels can select a version or save retained versions as independent conversations. Imported tasks are terminal history, never resumed; imported conversations start idle with read-only permissions and no terminal scope. Active desktop AI operations defer AI-document exchanges and report the retry condition; configuration and credential documents can continue syncing. Attachments are independently transferred, content-addressed and reused (8 MiB per attachment, 32 MiB decoded total per conversation).

Each encoded sync document is limited to 32 MiB, with up to 10,000 active records and 20,000 records including deletion markers. This version does not synchronize preferences. Immutable payload history is retained without automatic garbage collection. This is selective data synchronization, not a database replica or a backup replacement.

## Backups, data migration, and schema upgrades

Use device sync for day-to-day data sharing across devices and encrypted native database backups for full-instance recovery. Generic JSON import and export have been removed. Goose manages the database schema through numbered migrations, numbered independently of the server. The baseline is schema 1 and the current desktop schema is 4: `00002` clears sync documents from before sync protocol 6, `00003` adds the recycle bin and `00004` adds local MCP grants and task/activity attribution. Portable archives omit the grants. On startup an older database is snapshotted into the backup directory's `migrations/` folder and then upgraded; installations older than the baseline require a fresh installation. See [Backups, device sync, and schema upgrades](../../docs/backup-and-migrations.md) (in Chinese) for commands, data directories, and root-key recovery instructions.
