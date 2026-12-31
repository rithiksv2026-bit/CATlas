// Build CATlas Connect (extension/dist) and the download that the site offers (pwa/catlas-connect.zip).
// CATLAS_API and CATLAS_ORIGINS point a build at another deployment, e.g. CATLAS_API=http://localhost:3000.
import {build} from 'esbuild';
import {cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32, deflateRawSync} from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'extension'), out = path.join(source, process.env.CATLAS_EXTENSION_OUT || 'dist');
const api = process.env.CATLAS_API || 'https://catalystcc.vercel.app';
const origins = (process.env.CATLAS_ORIGINS || `${api},https://catalystcc.pages.dev`).split(',');
const shim = name => path.join(source, 'src', 'shims', name);
const swaps = [[/^happy-dom$/, 'happyDom.ts'], [/vtopTransport\.js$/, 'vtopTransport.ts'], [/moodleTransport\.js$/, 'moodleTransport.ts'], [/domain\/crypto\.js$/, 'crypto.ts']];

rmSync(out, {recursive: true, force: true});
mkdirSync(path.join(out, 'icons'), {recursive: true});
const options = {
  bundle: true, format: 'iife', platform: 'browser', target: ['chrome116', 'safari16'], legalComments: 'none', charset: 'utf8',
  define: {'process.env.VERCEL': '""', __CATLAS_API__: JSON.stringify(api), __CATLAS_ORIGINS__: JSON.stringify(origins)},
  banner: {js: 'const Buffer={byteLength:value=>new TextEncoder().encode(value).length};'},
  plugins: [{name: 'browser-transport', setup(b) {
    for (const [filter, file] of swaps) b.onResolve({filter}, args => args.importer.includes(`${path.sep}shims${path.sep}`) ? undefined : {path: shim(file)});
    // A Node module in the extension would mean that a server-only path leaked into it.
    b.onResolve({filter: /^node:/}, args => ({errors: [{text: `${args.importer} imports ${args.path}`}]}));
  }}],
};
const entry = name => path.join(source, 'src', name + '.ts');
await build({...options, entryPoints: ['background', 'bridge', 'moodle', 'offscreen', 'popup', 'vtop'].map(entry), outdir: out});
// The phone bookmark loads this file from CATlas into the portal page that the student is signed in to.
await build({...options, entryPoints: [entry('reader')], minify: true, outfile: path.join(root, process.env.CATLAS_EXTENSION_OUT ? 'public/dist' : 'pwa', 'catlas-reader.js')});
// The Android app runs this file in its own portal window. The first line lets the app tell it from an error page.
await build({...options, banner: {js: '/*catlas-app-reader:1*/' + options.banner.js}, entryPoints: [entry('app')], minify: true, outfile: path.join(root, process.env.CATLAS_EXTENSION_OUT ? 'public/dist' : 'pwa', 'catlas-app-reader.js')});
const manifest = JSON.parse(readFileSync(path.join(source, 'manifest.json'), 'utf8'));
manifest.host_permissions = [...new Set([...manifest.host_permissions, ...origins.map(origin => origin.replace(/:\d+$/, '') + '/*')])];
manifest.content_scripts.find(script => script.js[0] === 'bridge.js').matches = origins.map(origin => origin.replace(/:\d+$/, '') + '/*');
manifest.content_security_policy.extension_pages = manifest.content_security_policy.extension_pages.replace('connect-src https://catalystcc.vercel.app', `connect-src ${api}`);
writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
for (const file of ['popup.html', 'popup.css', 'offscreen.html']) cpSync(path.join(source, file), path.join(out, file));
for (const size of [16, 48, 128]) cpSync(path.join(source, 'icons', `${size}.png`), path.join(out, 'icons', `${size}.png`));

/** Minimal ZIP writer with fixed timestamps, so that the same source always gives the same file. */
function zip(files) {
  const parts = [], directory = [];
  let offset = 0;
  for (const [name, data] of files) {
    const title = Buffer.from(name), packed = deflateRawSync(data, {level: 9}), head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); head.writeUInt16LE(0x800, 2); head.writeUInt16LE(8, 4); head.writeUInt16LE(0, 6); head.writeUInt16LE(0x5c21, 8);
    head.writeUInt32LE(crc32(data), 10); head.writeUInt32LE(packed.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(title.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), head, title, packed);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, tail, title]));
    offset += 30 + title.length + packed.length;
  }
  const index = Buffer.concat(directory), end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6); end.writeUInt32LE(index.length, 8); end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, index, Buffer.from('PK\x05\x06', 'latin1'), end]);
}
const names = readdirSync(out, {recursive: true, withFileTypes: true}).filter(entry => entry.isFile())
  .map(entry => path.relative(out, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')).sort();
if (!process.env.CATLAS_EXTENSION_OUT) writeFileSync(path.join(root, 'pwa', 'catlas-connect.zip'), zip(names.map(name => ['catlas-connect/' + name, readFileSync(path.join(out, name))])));
console.log(`CATlas Connect ${manifest.version} built for ${api} (${names.length} files)`);
