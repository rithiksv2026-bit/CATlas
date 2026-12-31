// Network for the Android test. The emulator uses this as its HTTP proxy, so the release build of the app can run unchanged:
// CATlas goes to the local server and the portals go to the fictional ones. With the file `real` present, VTOP is left alone.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import {existsSync, readFileSync} from 'node:fs';

const [cert, key, port, site, portals, real] = process.argv.slice(2);
// The local server is reached over plain HTTP and compares the page's origin with that, so the scheme is translated with it.
const front = https.createServer({cert: readFileSync(cert), key: readFileSync(key)}, (req, res) => {
  const up = http.request({host: '127.0.0.1', port: Number(site), method: req.method, path: req.url, headers: {...req.headers, ...(req.headers.origin === 'https://catalystcc.vercel.app' ? {origin: 'http://catalystcc.vercel.app'} : {})}}, answer => {
    res.writeHead(answer.statusCode, answer.headers); answer.pipe(res);
  });
  up.on('error', () => res.writeHead(502).end());
  req.pipe(up);
}).listen(0, '127.0.0.1');
const route = host => host === 'catalystcc.vercel.app' ? front.address().port
  : /^(?:vtopcc|lms|vitolcc[12]?)\.vit\.ac\.in$/.test(host) && !(host.startsWith('vtopcc') && existsSync(real)) ? Number(portals) : undefined;
http.createServer((_req, res) => res.writeHead(400).end()).on('connect', (req, client, head) => {
  const [host, wanted] = req.url.split(':'), local = route(host);
  const up = net.connect(local ?? Number(wanted), local ? '127.0.0.1' : host, () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
  up.on('error', () => client.destroy()); client.on('error', () => up.destroy());
}).listen(Number(port), '0.0.0.0', () => console.log('proxy ready'));
