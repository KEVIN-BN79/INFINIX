const net = require('net');
const { tr, err: msgErr } = require('./messages');

function testPing(server, timeoutMs = 2500) {
  return new Promise((resolve) => {
    if (!server || !server.server) {
      return resolve({ latency: -1, text: tr('pingError'), color: '#ef4444' });
    }
    // QUIC-based protocols have no TCP listener: a TCP probe would always report them as dead
    const proto = String(server.protocol || '').toLowerCase();
    if (proto === 'hysteria2' || proto === 'tuic') {
      return resolve({ latency: 0, text: 'UDP', color: '#64748b' });
    }

    const start = Date.now();
    const socket = new net.Socket();
    let isResolved = false;

    socket.setTimeout(timeoutMs);

    socket.connect(server.serverPort || 443, server.server, () => {
      if (!isResolved) {
        isResolved = true;
        const latency = Date.now() - start;
        socket.destroy();

        let color = '#10b981'; // Green
        if (latency >= 600) {
          color = '#f97316'; // Orange
        } else if (latency >= 250) {
          color = '#eab308'; // Yellow
        }

        resolve({
          latency,
          text: `${latency} ms`,
          color
        });
      }
    });

    socket.on('error', () => {
      if (!isResolved) {
        isResolved = true;
        socket.destroy();
        resolve({ latency: -1, text: tr('pingClosed'), color: '#ef4444' });
      }
    });

    socket.on('timeout', () => {
      if (!isResolved) {
        isResolved = true;
        socket.destroy();
        resolve({ latency: -1, text: tr('pingTimeout'), color: '#ef4444' });
      }
    });
  });
}

async function testAll(servers, onProgress, concurrency = 15) {
  if (!servers || servers.length === 0) return;

  const queue = [...servers];
  const workers = [];

  const worker = async () => {
    while (queue.length > 0) {
      const server = queue.shift();
      if (!server) break;
      const res = await testPing(server);
      server.latency = res.latency;
      server.latencyText = res.text;
      server.latencyColor = res.color;
      if (onProgress) {
        onProgress(server);
      }
    }
  };

  const count = Math.min(concurrency, servers.length);
  for (let i = 0; i < count; i++) {
    workers.push(worker());
  }

  await Promise.all(workers);
}

module.exports = {
  testPing,
  testAll
};
