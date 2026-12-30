const { X509Certificate } = require("node:crypto");
const { isIPv4 } = require("node:net");

function current(cert) {
  const now = Date.now();
  return Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo);
}

// This app-only root issues the server leaf directly. No system root installation.
function identity(config) {
  const target = new URL(config.origin);
  const root = new X509Certificate(config.ca);
  const device = new X509Certificate(config.device);
  if (
    target.origin !== config.origin ||
    target.protocol !== "https:" ||
    !isIPv4(target.hostname) ||
    !root.ca ||
    !current(root) ||
    !root.verify(root.publicKey) ||
    device.ca ||
    !current(device) ||
    !device.verify(device.publicKey)
  )
    throw Error("Invalid personal server identity");
  return {
    verify({ hostname, certificate }, done) {
      let ok = false;
      try {
        const leaf = new X509Certificate(certificate.data);
        ok =
          hostname === target.hostname &&
          !leaf.ca &&
          current(root) &&
          current(leaf) &&
          !!leaf.checkIP(target.hostname) &&
          leaf.keyUsage?.includes("1.3.6.1.5.5.7.3.1") &&
          leaf.checkIssued(root) &&
          leaf.verify(root.publicKey);
      } catch {}
      done(ok ? 0 : -2);
    },
    select(event, url, list, done) {
      event.preventDefault();
      let selected;
      try {
        if ((url === target.host || url === target.origin) && current(device))
          selected = list.find(
            (c) =>
              new X509Certificate(c.data).fingerprint256 ===
              device.fingerprint256,
          );
      } catch {}
      done(selected);
    },
  };
}
module.exports = { identity };
