# Private HTTPS with Windows and Android device certificates

Use this mode for a personal server with a stable IPv4 address and a dedicated TCP port. It runs the existing [Personal Server](server.md) directly over mutually authenticated TLS. The application and model run independently of the laptop. The HTTPS listener is reachable over the network. A client must present an enrolled certificate before receiving any page, including health checks. Pairing is a separate step. Every paired device has full owner access.

The dedicated Android build trusts a private root only for that address. Android generates its own key in Android Keystore and writes a public certificate for enrollment. Each session, remembered cookie and background notification grant is bound to the client certificate. Removing access in the app revokes the pairing. Removing a certificate from the server and restarting it also blocks the TLS connection.

## Prepare the host

Follow the [Linux setup](server.md#always-on-linux-host) for the application directory, service user and Node.js 24.12+. Use a private, root-managed directory outside the checkout for configuration. Skip the reverse proxy for this mode. Keep the port closed until you have tested authorization.

Create a dedicated CA and a server certificate with an IP subject alternative name matching the actual address. Keep the CA signing key outside the service account. Copy only the CA **public certificate** to the Android build machine over a trusted channel. Place the server certificate in `/etc/hatchai/tls/server.pem` and its private key in `/etc/hatchai/tls/server.key`. Create `/etc/hatchai/tls/devices` for enrolled public device certificates. Give the service user read access to these files and directory traversal without write access. Keep the private key inaccessible to other users.

Example `/etc/hatchai/server.env` for a dedicated port. Replace the documentation address with an address bound to the host. For NAT use the local interface for bind and the externally reachable address for the origin and server certificate. Use the same port end to end.

~~~ini
HATCH_SERVER_BIND=192.0.2.10
HATCH_SERVER_PORT=58443
HATCH_SERVER_ORIGIN=https://192.0.2.10:58443
HATCH_SERVER_TLS_DIR=/etc/hatchai/tls
TZ=Europe/Bucharest
~~~

Both the bind address and TLS directory are required in this mode. Without either variable, the original loopback launcher is used. A missing device directory or an empty enrollment list prevents the private listener from starting.

## Local CPU inference

The optional [model service](../server/hatchai-model.service) runs llama.cpp on loopback with one inference slot and limits on CPU and RAM. Use a compatible Linux CPU build and a model that fits the memory limit. Verify both artifacts against their publisher digests before installation. The example uses a Qwen3.5 4B Q4_K_M model, 8,192 context tokens and a 132-token reasoning budget. Keep the executable and libraries in `/opt/hatchai/inference`, and the GGUF weights at `/opt/hatchai/models/model.gguf`. The service needs read access to the weights and execute access to llama-server. Set the same model alias in its command and the application environment. Test the response quality in your language. A successful health check only verifies service availability.

Generate a random key in a root-only file at `/etc/hatchai/model.key` using a restrictive umask. Keep the key stable across restarts. Add these values to `server.env`.

~~~ini
HATCH_MODEL_URL=http://127.0.0.1:58206/v1
HATCH_MODEL=qwen3.5-4b
~~~

Install the model unit alongside the application unit. Configure a systemd drop-in for `hatchai.service` to supply the same key via the service manager.

~~~ini
[Unit]
Wants=hatchai-model.service
After=hatchai-model.service

[Service]
LoadCredential=model.key:/etc/hatchai/model.key
Environment=HATCH_MODEL_KEY_FILE=%d/model.key
~~~

Run `sudo systemctl daemon-reload` and `sudo systemctl enable --now hatchai-model.service`. Check the local model health on port 58206. Never forward the inference port.

## Prepare and enroll the phone

Use the [Android build prerequisites](mobile.md#install-on-android). The following command generates a separate project outside the repository. Supply a new directory, the exact HTTPS origin and one PEM root certificate. The generated APK contains the public root and server address. Keep it private. The public source tree stays independent of your address and certificates.

~~~sh
node server/android.mjs https://192.0.2.10:58443 /private/ca.pem /private/android-project
gradle -p /private/android-project assembleRelease lintRelease
~~~

Align and sign the release APK with Android SDK tools and your own private app signing key. Retain the signing key for updates. Install the signed APK on the intended device. The separate package is `com.hatcherlabs.hatchai.personal`. The ordinary USB application remains available.

1. Launch **HatchAI Personal**. Before enrollment a connection error is expected. The connection screen shows the certificate fingerprint. Press Back from the chat or pairing screen to see it again.
2. Transfer only the public file `Android/data/com.hatcherlabs.hatchai.personal/files/hatch-client.pem` from the phone's external app directory. Compare the entire fingerprint shown on the phone with `openssl x509 -in hatch-client.pem -noout -fingerprint -sha256` on the server. Enroll only devices you control.
3. Install the verified certificate in `/etc/hatchai/tls/devices` under a unique name ending in `.pem`. Set owner root, group hatchai and mode 0640. Enable and start the application service or restart it after changing certificates.
4. Verify that HTTPS without a client certificate is rejected. Permit only the chosen HTTPS port through the firewall. Choose **Reconectează**, generate a [single-use pairing code](server.md#local-trial) on the host and enter it on the phone. Remembering the device grants up to 30 days of access to anyone using that app. Leave it unchecked on shared devices.
5. Check a real chat, restart the application and verify access. On loss, revoke the pairing by ID, remove the corresponding public certificate and restart the service. Pair again with a fresh certificate after reinstalling the app.

Track expiry of the root, server and device certificates separately from pairing. Renew the server certificate under the same root before it expires. A change to the trusted root or address requires a new private build. Back up the journal and protect configuration and signing material separately. To roll back, close the dedicated firewall rule, stop the application and model services and keep the profile intact.

## Android background alerts

The private APK from version 0.4.0 creates a second Android Keystore identity specifically for the background job. Use a matching Personal Server version. Updating an existing APK in place preserves the original WebView identity and pairing.

1. Open the private app. Press Back from chat to see both fingerprints. Transfer the public `hatch-alerts.pem` from the same directory as `hatch-client.pem`. Verify its SHA-256 certificate fingerprint against **Notificări** on the phone.
2. Create `/etc/hatchai/tls/alerts` with owner root, group hatchai and mode 0750. If the owner certificate is `devices/phone.pem`, install the verified companion certificate at `alerts/phone.pem` with mode 0640 and the same ownership. Keep companion certificates out of the owner directory. Restart the service when idle.
3. Choose **Reconectează**, then **Setări → Activează notificările Android**. Allow notifications on Android. A newly eligible alert can trigger a generic notification after leaving the app. Check [delivery timing and privacy](proactive.md#android-delivery-and-pairing) before testing.
4. The companion certificate can only access `POST /alerts`, which also requires a valid count-only grant from the paired device. Revoking the grant stops polling access. On retirement remove both certificate files and revoke the pairing before reusing a device name.

## Windows enrollment

Use the installed Windows client version 0.3.0 or later. Close the app and clear any `HATCH_DESKTOP_SERVER` override. Use a dedicated self-signed CA that directly signs the server leaf with the server authentication extended key usage and the correct IP subject alternative name. Verify the public CA fingerprint with your server administrator over a trusted channel. Run this in Windows PowerShell as the intended user, substituting your own address and public certificate path.

```powershell
.\desktop\enroll.ps1 -Origin https://192.0.2.10:58443 -RootCertificate C:\private\ca.pem
```

The script generates a non-exportable three-year key in the current user's certificate store. The app reads the public CA, client certificate and address from `%APPDATA%\HatchAI\personal.json`. The app checks the server certificate in its own session. Windows system trust stays unchanged.

1. Copy only `%APPDATA%\HatchAI\windows-client.pem` to the server. Compare its SHA-256 certificate fingerprint with the script's output using `openssl x509 -in windows-client.pem -noout -fingerprint -sha256`.
2. Install the verified file as `/etc/hatchai/tls/devices/windows.pem` with owner root, group hatchai and mode 0640. Restart the service when idle.
3. Launch HatchAI normally, generate a fresh pairing code on the server for Windows and enter it in the app. Each remembered session grants full profile access for up to 30 days.
4. To retire the device, revoke its pairing and remove its public certificate from the server enrollment directory. Restart the service. Keep the local profile and key until you have verified any replacement.
