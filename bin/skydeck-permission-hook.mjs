/**
 * The window's PermissionRequest hook (S2 8.2.10, 15.3): `node skydeck-permission-hook.mjs
 * <server.sock>`. Sends the request on stdin to the server and prints its reply. It waits, unlike
 * bin/skydeck-hook. A socket that is not the user's, in a directory others can reach, an error or
 * a reply that is not a JSON object prints `{}`: Claude Code then shows its own dialog. It always
 * exits 0.
 */
import { lstatSync } from 'node:fs';
import { request } from 'node:http';
import { dirname } from 'node:path';

const NO_DECISION = '{}';

/** @param {string} path */
function ownSocket(path) {
  try {
    const uid = process.getuid?.();
    const dir = lstatSync(dirname(path));
    const socket = lstatSync(path);
    return (
      dir.isDirectory() &&
      dir.uid === uid &&
      (dir.mode & 0o077) === 0 &&
      socket.isSocket() &&
      socket.uid === uid
    );
  } catch {
    return false;
  }
}

/** @param {string} text */
function decisionOf(text) {
  try {
    const value = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? JSON.stringify(value)
      : NO_DECISION;
  } catch {
    return NO_DECISION;
  }
}

let done = false;
/** @param {string} text */
function finish(text) {
  if (done) return;
  done = true;
  process.stdout.write(`${text}\n`);
}

process.stdout.on('error', () => {});
const socketPath = process.argv[2];
if (socketPath === undefined || !ownSocket(socketPath)) {
  finish(NO_DECISION);
} else {
  const req = request({
    socketPath,
    path: '/hook/permission',
    method: 'POST',
    agent: false,
    headers: { 'Content-Type': 'application/json' },
  });
  req.on('response', (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => (text += chunk));
    res.on('end', () => finish(res.statusCode === 200 ? decisionOf(text) : NO_DECISION));
    res.on('error', () => finish(NO_DECISION));
    res.on('close', () => finish(NO_DECISION));
  });
  req.on('error', () => finish(NO_DECISION));
  process.stdin.on('error', () => {
    req.destroy();
  });
  process.stdin.pipe(req);
}
