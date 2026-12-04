import assert from 'node:assert/strict';
import { networkInterfaces } from 'node:os';
import { spawn } from 'node:child_process';
import { createConnection, createServer } from 'node:net';

function nonLoopbackAddress() {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  throw new Error('A non-loopback IPv4 interface is required to verify listener isolation.');
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  await new Promise((resolve) => server.close(resolve));
  return address.port;
}

function connect(host, port, timeout = 500) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Timed out connecting to ${host}:${port}`));
    }, timeout);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve();
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function waitForLoopback(port, child, output) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited before listening (${child.exitCode}).\n${output.value}`);
    }
    try {
      await connect('127.0.0.1', port, 100);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`Server did not listen on 127.0.0.1:${port}.\n${output.value}`);
}

async function stop(child) {
  if (child.exitCode !== null || child.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 2_000))
  ]);
}

async function verify(name, args, extraEnvironment = {}) {
  const port = await freePort();
  const output = { value: '' };
  const child = spawn('pnpm', args(port), {
    cwd: process.cwd(),
    detached: true,
    env: { ...process.env, HOST: '0.0.0.0', PORT: String(port), ...extraEnvironment },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (chunk) => {
    output.value += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output.value += chunk;
  });

  try {
    await waitForLoopback(port, child, output);
    const externalAddress = nonLoopbackAddress();
    let externallyReachable = false;
    try {
      await connect(externalAddress, port);
      externallyReachable = true;
    } catch {
      // A loopback-only listener must reject the workstation's non-loopback address.
    }
    assert.equal(externallyReachable, false, `${name} accepted a connection on ${externalAddress}:${port}`);
    console.log(`✓ ${name} is reachable on 127.0.0.1 only`);
  } finally {
    await stop(child);
  }
}

await verify('development server', (port) => ['run', 'dev', '--port', String(port)]);
await verify('preview server', (port) => ['run', 'preview', '--port', String(port)]);
await verify('production server', () => ['start']);
