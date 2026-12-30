# Encrypted backups through a PC

The [daily backup service](reliability.md) checks a paused copy of the workspace on the server. An optional second step encrypts that snapshot for a recovery key held on your PC. A signed-in PC pulls queued archives over SSH, writes only encrypted data to a desktop sync folder and tests recovery in a private local directory. Your desktop sync client handles cloud upload. No cloud API keys or Drive permissions are required by HatchAI.

## Set up the PC

Use Node.js 24.12 or later and OpenSSL 3 with CMS support on both machines. Use a trusted installation directory. Start with a new directory outside your sync client, source checkout and roaming profile. Restrict its permissions to your account before creating any files. On Windows the directory inherits its parent ACL.

~~~powershell
node server/vault.mjs init "$env:LOCALAPPDATA\HatchAI-Vault\private"
~~~

The parent directory must already exist. Keep **recovery.key** private. It is an unencrypted PEM key so unattended drills can run. Protect the PC and keep an offline, separately secured copy of the key and the checksum receipts. Losing the key makes the archives unusable. Only **recipient.pem** goes to the server. Keep old keys for old archives if you change recipients. The generated certificate expires after ten years.

## Enable the server step

Install the [daily service and timer](reliability.md#daily-backups) first. These examples assume the standard release layout and the default server home. Update the PC recovery tools before enabling multi-agent exports on the host. Older tools only understand single-journal payloads. Transfer the public certificate over a trusted connection, verify its fingerprint and install the optional systemd drop-in.

~~~sh
sudo install -o root -g hatchai -m 0640 recipient.pem /etc/hatchai/recipient.pem
sudo install -d /etc/systemd/system/hatchai-backup.service.d
sudo install -m 0644 server/encrypted-backup.conf /etc/systemd/system/hatchai-backup.service.d/
sudo systemctl daemon-reload
sudo systemctl start hatchai-backup.service
sudo -u hatchai /opt/hatchai/bin/node server/vault.mjs status
~~~

OpenSSL writes CMS AuthEnvelopedData with AES-256-GCM and an RSA-3072 recipient using OAEP with SHA-256. The payload is the verified workspace archive or a single journal when there are no wizard agents. The size limit applies to the combined export. Local snapshots still contain private plaintext and follow the existing seven-copy policy. Encrypted exports use a separate queue under the server home. The worker retains all unconfirmed archives and up to 29 previously confirmed ones when sealing a new day. Monitor free space during prolonged outages. The file size limit is 128 MiB including the envelope. A failed encryption step marks the systemd run failed. Inspect the host and retry the service after resolving it.

## Sync and check

Create a private folder in your desktop sync client. Save **vault-config.json** beside the PC recovery key. Example for Google Drive for desktop with SSH running in WSL:

~~~json
{"host":"my-personal-server","wsl":true,"drive":"G:\\My Drive\\HatchAI Encrypted Backups"}
~~~

Use a trusted SSH host alias with an existing verified host key. Set `wsl` to false for native SSH. The transport runs `sudo -n -u hatchai /opt/hatchai/bin/node /opt/hatchai/current/server/vault.mjs` with list, read or confirm on the server. Use an account authorized for these operations. Never disable host key verification. Run the following in a stable release directory with OpenSSL and SSH available to the scheduled user.

~~~powershell
$config = "$env:LOCALAPPDATA\HatchAI-Vault\private\vault-config.json"
node server/vault.mjs sync $config
# Register once after the manual run succeeds
.\server\register-sync.ps1 -Config $config
Get-ScheduledTaskInfo -TaskName "HatchAI Encrypted Backup"
~~~

The Windows task runs at sign-in and hourly while signed in. If the mount or network is unavailable, the next run catches up. The client matches the encrypted bytes to the server SHA-256 digest and decrypts a private scratch copy for an isolated restore drill. It saves a private digest receipt and confirms delivery over SSH. Existing conflicting files cause an error. Check them manually. No archive is deleted from the sync folder by HatchAI. Removing a local synced archive while it is queued may cause another download. Old copies may retain subsequently forgotten information.

**Settings → Diagnostics** reports encryption, pending copies, failed or overdue checks, and successful PC recovery. Check cloud upload separately in the sync client. A PC receipt only confirms a successful read from the mounted folder. Keep the encrypted archive, matching receipt and private key available for disaster recovery. Archive dates, sizes and checksums are visible to the storage provider.

## Recover without the server

Use a trusted receipt from the PC, independent of the archive filename. Run the command in a private local directory outside cloud sync. Supply a new destination whose parent is private and already exists.

~~~sh
node /path/to/server/vault.mjs restore /path/to/archive.cms /private/recovery.key /private/archive.cms.sha256 ./recovered
~~~

This leaves a verified, paused home in the new directory. Workspace archives also restore the wizard catalog and agent journals. Follow [the recovery procedure](server.md#back-up-and-restore) to review it and re-enroll devices. Credentials, models and external files require separate recovery.

Before rolling back to a release without the vault CLI, disable the Windows task and remove only the encrypted-backup systemd drop-in, then reload systemd. The local daily timer can continue.
