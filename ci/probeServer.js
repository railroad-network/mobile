/* eslint-env node */
const net = require('net');
const zlib = require('zlib');

const MIB = 1024 * 1024;
const bombs = new Map(
  [17, 400].map(mib => [mib, zlib.gzipSync(Buffer.alloc(mib * MIB))]),
);

function head(status, headers = []) {
  return [`HTTP/1.1 ${status} X`, ...headers, 'Connection: close', '', ''].join(
    '\r\n',
  );
}

function answer(socket, path, body) {
  const [, route, argument, declared = '0'] = path.split('/');
  if (route === 'echo') {
    socket.write(head(200, [`Content-Length: ${body.length}`]));
    socket.end(body);
  } else if (route === 'redirect') {
    socket.end(
      head(argument, ['Location: http://10.0.2.2:47612/', 'Content-Length: 0']),
    );
  } else if (route === 'chunked') {
    socket.write(head(200, ['Transfer-Encoding: chunked']));
    const chunk = Buffer.concat([
      Buffer.from('100000\r\n'),
      Buffer.alloc(MIB),
      Buffer.from('\r\n'),
    ]);
    for (let i = 0; i < Number(argument); i++) {
      socket.write(chunk);
    }
    socket.end('0\r\n\r\n');
  } else if (route === 'gzip') {
    const zipped = bombs.get(Number(argument));
    socket.write(
      head(200, ['Content-Encoding: gzip', `Content-Length: ${zipped.length}`]),
    );
    socket.end(zipped);
  } else if (route === 'status') {
    socket.end(head(argument, [`Content-Length: ${declared}`]));
  } else if (route === 'cookie') {
    socket.end(
      head(200, [
        'Set-Cookie: a="; Max-Age=9999999',
        'Set-Cookie: b=" x "; Max-Age=9999999',
        'Set-Cookie: session=1; Max-Age=9999999',
        'Content-Length: 0',
      ]),
    );
  } else if (route === 'length') {
    socket.end(head(200, [`Content-Length: ${argument}`]) + 'x');
  } else if (route === 'cache-control') {
    socket.end(head(200, ['Cache-Control: max-age="1', 'Content-Length: 0']));
  } else if (route === 'refusal') {
    const text = 'signer is not a paired mobile';
    socket.end(
      head(401, [
        'RRN_HOSTILE header name: 1',
        `Content-Length: ${text.length}`,
      ]) + text,
    );
  } else {
    socket.end(head(404, ['Content-Length: 0']));
  }
}

function onWholeRequests(port, onRequest) {
  net
    .createServer(socket => {
      socket.on('error', () => {});
      let received = Buffer.alloc(0);
      socket.on('data', data => {
        received = Buffer.concat([received, data]);
        const end = received.indexOf('\r\n\r\n');
        if (end < 0) {
          return;
        }
        const headers = received.subarray(0, end).toString('latin1');
        const length = Number(
          /content-length: *(\d+)/i.exec(headers)?.[1] ?? 0,
        );
        const body = received.subarray(end + 4);
        if (body.length >= length) {
          socket.removeAllListeners('data');
          if (/\r\ncookie:/i.test(headers)) {
            console.log('COOKIE sent back');
          }
          onRequest(socket, headers.split(' ')[1], body);
        }
      });
    })
    .listen(port, '127.0.0.1');
}

onWholeRequests(47611, (socket, path, body) => {
  console.log(`A ${path}`);
  answer(socket, path, body);
});
onWholeRequests(47612, (socket, path) => {
  console.log(`REACHED ${path}`);
  socket.end(head(200, ['Content-Length: 0']));
});
