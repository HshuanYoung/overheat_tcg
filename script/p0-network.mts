import { createConnection, createServer, type Socket } from 'node:net';
import { performance } from 'node:perf_hooks';

const loopback = '127.0.0.1';
const minimumPort = 10_000;
const queueLimit = 4 * 1024 * 1024;

// Each chunk is due relative to its arrival, even if earlier chunks are still
// waiting. Queue the TCP half-close behind the last chunk in the same direction.
function forward(source: Socket, destination: Socket, delayMs: number) {
  const queue: { due: number; data: Buffer | null }[] = [];
  let bytes = 0;
  let timer: NodeJS.Timeout | undefined;
  let blocked = false;
  let stopped = false;

  function flush() {
    if (stopped || blocked || timer) return;
    while (queue.length) {
      const remaining = queue[0].due - performance.now();
      if (remaining > 0) {
        timer = setTimeout(() => {
          timer = undefined;
          flush();
        }, Math.ceil(remaining));
        break;
      }
      const { data } = queue.shift()!;
      if (data === null) {
        destination.end();
        return;
      }
      bytes -= data.length;
      if (!destination.write(data)) {
        blocked = true;
        source.pause();
        return;
      }
    }
    if (bytes < queueLimit && source.isPaused()) source.resume();
  }
  function enqueue(data: Buffer | null) {
    if (stopped) return;
    queue.push({ due: performance.now() + delayMs, data });
    bytes += data?.length ?? 0;
    if (bytes >= queueLimit) source.pause();
    flush();
  }
  source.on('data', enqueue);
  source.once('end', () => enqueue(null));
  destination.on('drain', () => {
    blocked = false;
    flush();
  });
  return () => {
    stopped = true;
    clearTimeout(timer);
    queue.length = 0;
  };
}

/** Test-only, IPv4 loopback on both ends. No external address can be supplied. */
export async function createImpairmentProxy({ targetPort, delayMs }: { targetPort: number; delayMs: number }) {
  if (!Number.isInteger(targetPort) || targetPort < minimumPort || targetPort > 65535) {
    throw new RangeError('Expected a loopback target port in 10000–65535');
  }
  if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 2_147_483_647) {
    throw new RangeError('Expected a nonnegative delay within the Node timer range');
  }
  const active = new Set<() => void>();
  const server = createServer({ allowHalfOpen: true }, client => {
    const upstream = createConnection({ host: loopback, port: targetPort, allowHalfOpen: true });
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    const stopRequest = forward(client, upstream, delayMs);
    const stopResponse = forward(upstream, client, delayMs);
    function disconnect() {
      if (!active.delete(disconnect)) return;
      stopRequest();
      stopResponse();
      client.destroy();
      upstream.destroy();
    }
    active.add(disconnect);
    let closed = 0;
    for (const socket of [client, upstream]) {
      socket.on('error', disconnect);
      socket.once('close', () => {
        // A clean FIN in one direction may still have a delayed reply.
        if (!socket.readableEnded || !socket.writableFinished || ++closed === 2) disconnect();
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: loopback, port: 0, exclusive: true }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string' || address.port < minimumPort || address.port === targetPort) {
    server.close();
    throw new Error('Failed to allocate a separate high loopback port');
  }

  function cut() {
    for (const disconnect of active) disconnect();
  }
  let closing: Promise<void> | undefined;
  function close() {
    return closing ??= new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      cut();
    });
  }
  return { port: address.port, cut, close };
}
