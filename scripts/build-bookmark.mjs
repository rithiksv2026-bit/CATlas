// Build pwa/catlas-reader.js, which the phone bookmark loads into the portal page that the student is signed in to.
// CATLAS_API points a build at another deployment, e.g. CATLAS_API=http://localhost:3000.
import {build} from 'esbuild';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), source = path.join(root, 'bookmark', 'src');
const api = process.env.CATLAS_API || 'https://catalystcc.vercel.app';
const shim = name => path.join(source, 'shims', name);
const swaps = [[/^happy-dom$/, 'happyDom.ts'], [/vtopTransport\.js$/, 'vtopTransport.ts'], [/moodleTransport\.js$/, 'moodleTransport.ts'], [/domain\/crypto\.js$/, 'crypto.ts']];
await build({
  entryPoints: [path.join(source, 'reader.ts')], outfile: path.join(root, 'pwa', 'catlas-reader.js'), minify: true,
  bundle: true, format: 'iife', platform: 'browser', target: ['chrome116', 'safari16'], legalComments: 'none', charset: 'utf8',
  define: {'process.env.VERCEL': '""', __CATLAS_API__: JSON.stringify(api)},
  banner: {js: 'const Buffer={byteLength:value=>new TextEncoder().encode(value).length};'},
  plugins: [{name: 'browser-transport', setup(b) {
    for (const [filter, file] of swaps) b.onResolve({filter}, args => args.importer.includes(`${path.sep}shims${path.sep}`) ? undefined : {path: shim(file)});
    // A Node module here would mean that a server-only path leaked into the page.
    b.onResolve({filter: /^node:/}, args => ({errors: [{text: `${args.importer} imports ${args.path}`}]}));
  }}],
});
console.log(`Phone bookmark built for ${api}`);
