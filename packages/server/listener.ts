import { createServer, type RequestListener } from "node:http";
import { createServer as https } from "node:https";
import { TLSSocket } from "node:tls";
import { X509Certificate, constants } from "node:crypto";
import { isIPv4 } from "node:net";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export type PrivateListener = {
  address: string;
  key: Buffer;
  cert: Buffer;
  devices: Buffer[];
};

export function privateListener(
  directory: string | undefined,
  address: string | undefined,
  origin: string | undefined,
  port: number,
) {
  if (!directory && !address) return;
  if (
    !directory ||
    !address ||
    !isIPv4(address) ||
    !origin ||
    !origin.startsWith("https://") ||
    new URL(origin).origin !== origin ||
    Number(new URL(origin).port || 443) !== port
  )
    throw Error(
      "Set a TLS directory, IPv4 bind address and matching HTTPS origin and port",
    );
  const peers = join(directory, "devices");
  const devices = readdirSync(peers)
    .filter((name) => name.endsWith(".pem"))
    .map((name) => readFileSync(join(peers, name)));
  if (!devices.length)
    throw Error("Enroll a device certificate before serving");
  return {
    address,
    key: readFileSync(join(directory, "server.key")),
    cert: readFileSync(join(directory, "server.pem")),
    devices,
  };
}

// Transport authorization is independent of pairing. Scope every application
// credential to the presenting certificate, including remembered devices.
export function listener(
  tls: PrivateListener | undefined,
  handle: RequestListener,
) {
  const limits = {
    maxHeaderSize: 8192,
    requestTimeout: 15000,
    headersTimeout: 10000,
  };
  if (!tls) return createServer(limits, handle);
  const enrolled = new Set(
    tls.devices.map((pem) => {
      const cert = new X509Certificate(pem);
      if (
        cert.ca ||
        !cert.verify(cert.publicKey) ||
        pem.includes("PRIVATE KEY")
      )
        throw Error("Expected a self-signed public device certificate");
      return cert.fingerprint256;
    }),
  );
  return https(
    {
      ...limits,
      key: tls.key,
      cert: tls.cert,
      ca: tls.devices,
      minVersion: "TLSv1.2",
      requestCert: true,
      rejectUnauthorized: true,
      secureOptions: constants.SSL_OP_NO_TICKET,
      handshakeTimeout: 10000,
    },
    (req, res) => {
      const socket = req.socket;
      if (
        !(socket instanceof TLSSocket) ||
        !socket.authorized ||
        !enrolled.has(socket.getPeerCertificate()?.fingerprint256)
      ) {
        res.writeHead(403);
        res.end();
        return;
      }
      handle(req, res);
    },
  );
}
export function deviceScope(origin: string, socket: unknown) {
  return socket instanceof TLSSocket
    ? origin + "#" + socket.getPeerCertificate().fingerprint256
    : origin;
}
