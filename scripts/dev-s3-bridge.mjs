#!/usr/bin/env node
// Exposes an S3 endpoint that is only bound to loopback on a remote host (the NAS) on a local port,
// for hosts whose sshd refuses TCP forwarding: each connection is an `ssh <host> nc` exec channel.
// Usage: node scripts/dev-s3-bridge.mjs [localPort=19000] [sshHost=nas] [remotePort=9000]
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const [localPort = "19000", host = "nas", remotePort = "9000"] = process.argv.slice(2);
const control = ["-o", "ControlMaster=auto", "-o", `ControlPath=${path.join(os.tmpdir(), `oa-s3-bridge-${host}.sock`)}`, "-o", "ControlPersist=10m"];

net
  .createServer((socket) => {
    const ssh = spawn("ssh", [...control, host, "nc", "127.0.0.1", remotePort], { stdio: ["pipe", "pipe", "inherit"] });
    socket.pipe(ssh.stdin);
    ssh.stdout.pipe(socket);
    socket.on("error", () => ssh.kill());
    socket.on("close", () => ssh.kill());
    ssh.on("exit", () => socket.destroy());
  })
  .listen(Number(localPort), "127.0.0.1", () => console.log(`s3 bridge: 127.0.0.1:${localPort} -> ${host}:127.0.0.1:${remotePort}`));
