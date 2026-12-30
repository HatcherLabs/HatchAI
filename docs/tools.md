# Native tools and permissions

Run `npm run demo:tools` without a model or network. A synthetic owner reviews two proposals after reopening the journal. The demo creates one file in a temporary directory, denies a message and checks that the file approval cannot be reused.

## Configure a thread

Set the [model environment variables](chat.md) and use the same private `--home PATH` for every command. Creating a thread does not call the model.

~~~sh
npm start -- permissions catalog
npm start -- threads create example/atlas
npm start -- permissions show THREAD
npm start -- permissions set THREAD 0 current_time calculate create_file queue_message
npm start -- chat "Prepare notes.md containing the words Review export" --thread THREAD --tools
~~~

Replace THREAD with the UUID from `threads create`. Each `set` replaces the entire list and requires the current revision. Revision 0 permits only time and arithmetic. Even permitted tools require the chat flag `--tools` or explicit host selection. The model must support structured calls. Text that resembles a command has no effect.

| Tool | Arguments | Effect |
|---|---|---|
| `current_time` | None | Returns the current UTC time |
| `calculate` | `operation`, finite numbers `a` and `b` | Returns a single finite arithmetic result |
| `create_file` | `name`, `content` | Proposes creating a new UTF-8 file under `HOME/files/THREAD/` |
| `queue_message` | positive integer `issue`, `text` | Proposes a local outbox entry for that issue in the thread's fixed repository |

A project is mandatory for message proposals. The GitHub issue URL is a label, with no network request or verification of the issue. No sender, shell, browser, arbitrary file reader or generic HTTP tool is registered. File names use an ASCII alphanumeric first character followed by up to 79 letters, digits, hyphens or underscores, then `.txt` or `.md`. Reserved device names and paths are refused. Both text fields allow up to 3,000 UTF-16 code units within the 4,096-unit limit for serialized tool arguments.

## Review and execute

~~~sh
npm start -- actions list THREAD
npm start -- actions show ID
~~~

Use the journal's ID. Read the operation, full arguments, destination, model, thread, expiration and revision. Treat generated content as untrusted. If you agree, copy the digest from the reviewed record and run the first command. Run the second only when ready to apply that exact action.

~~~sh
npm start -- actions approve ID DIGEST
npm start -- actions execute ID
npm start -- actions show ID
npm start -- actions outbox THREAD
~~~

Approval lasts until **15 minutes after proposal creation** or the parent [task deadline](tasks.md), whichever comes first. It covers one action and cannot be extended. The digest binds local owner and agent identities, thread, turn, project, model, endpoint fingerprint, policy revision, action ID, operation, canonical arguments, destination and timestamps. It identifies the reviewed content. Access to the private journal remains the authority for owner commands. Never expose these commands as model tools or grant an untrusted process access to the profile.

The CLI reports `done` with a local receipt on success. A queued message has `sent: false`. There is no automatic delivery. File creation uses exclusive creation and refuses existing paths, linked workspace directories and overwrites. Exit code 2 with `blocked` or `unknown` requires inspection. A crash after consuming a file approval may leave no file, a partial file or a complete file. Check the destination manually. The engine never retries an uncertain effect.

## Withdraw access

~~~sh
npm start -- actions deny ID
npm start -- actions revoke ID
npm start -- permissions history THREAD
npm start -- permissions revoke THREAD REV
~~~

Use `deny` for a pending action or `revoke` for a pending or approved action. Changing the policy revokes all outstanding actions in the thread and invalidates turns using the previous policy. Global `pause` revokes open actions and suspends tool use. `resume` cannot restore old approvals. Plain chat without tools remains available.

Only completed turns commit proposals. A cancelled or failed response leaves none. Withdrawing a memory used by a turn clears its action payloads, removes related messages from the outbox and revokes open actions. Thread deletion clears the thread's policy, proposals, events and outbox. Files already created remain on disk. Keep the profile private. SQLite stores proposals, events and receipts in plaintext. Neither the batch nor portable memory export includes approvals. Never restore an old live journal as a way to retry work.

## Application interface

`HatchEngine.permissions` provides `policy`, `history`, `set`, `list`, `show`, `decide`, `execute` and `outbox`. A host can pass a subset such as `{ tools: ["create_file"] }` to `chat.send` or request the thread policy via `{ tools: "permitted" }`. A denied capability fails before inference. The returned `proposals` array contains local IDs and tool names. Render decisions separately from model output. Use `show` to obtain the receipt and event history. Only the trusted host may call the decision API.

See the [offline demo](../examples/tools-demo.ts), [portable catalog](../packages/tools/index.ts) and [SQLite implementation](../packages/sqlite/permissions.ts).
