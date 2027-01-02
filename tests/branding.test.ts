import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
const read=(p:string)=>readFileSync(p,'utf8');
describe('CATlas branding assets',()=>{
  it('uses one current icon across the manifest, header and notifications',()=>{
    const m=JSON.parse(read('pwa/manifest.webmanifest'));
    expect(m.id).toBe('/');
    expect(m.icons.map((i:{src:string})=>i.src)).toEqual(['/icons/catlas-eye-192.png','/icons/catlas-eye-512.png','/icons/catlas-eye-maskable-192.png','/icons/catlas-eye-maskable-512.png']);
    expect(m.icons.map((i:{purpose:string})=>i.purpose)).toEqual(['any','any','maskable','maskable']);
    expect(read('index.html')).toContain('/icons/catlas-eye.svg');
    expect(read('src/ui/App.tsx')).toContain('/icons/catlas-eye.svg');
    expect(read('scripts/offline-worker.js')).toContain('/icons/catlas-eye-192.png');
    // Browsers and installed apps keep an icon by its address, and the old names showed two earlier logos.
    for(const file of ['pwa/manifest.webmanifest','index.html','public/index.html','scripts/offline-worker.js','src/ui/App.tsx','src/ui/components/InstallApp.tsx'])expect(read(file)).not.toMatch(/icons\/(catlas-atlas|catalystcc|catlas[-.](?!eye))/);
    expect(read('pwa/icons/catlas.svg')).toBe(read('pwa/icons/catlas-atlas.svg'));
  });
  it('has every new icon at its stated size, and a favicon',()=>{
    for(const [name,size] of [['32',32],['180',180],['192',192],['512',512],['maskable-192',192],['maskable-512',512],['badge',96]] as const){
      const p=readFileSync(`pwa/icons/catlas-eye-${name}.png`);
      expect(p.readUInt32BE(16)).toBe(size);expect(p.readUInt32BE(20)).toBe(size);
    }
    expect(readFileSync('pwa/favicon.ico').subarray(0,4)).toEqual(Buffer.from([0,0,1,0]));
  });
  it('contains valid lossless raster icons in every required size and legacy alias',()=>{
    for(const size of [32,180,192,512]){
      const p=readFileSync('pwa/icons/catlas-atlas-'+size+'.png');
      expect(p.subarray(0,8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));
      expect(p.readUInt32BE(16)).toBe(size);expect(p.readUInt32BE(20)).toBe(size);
      const data:Buffer[]=[];for(let i=8;i<p.length;){const n=p.readUInt32BE(i);if(p.toString('ascii',i+4,i+8)==='IDAT')data.push(p.subarray(i+8,i+8+n));i+=12+n;}
      const raw=inflateSync(Buffer.concat(data));expect(raw.length).toBe(size*(size*3+1));
      for(const alias of ['catlas','catalystcc'])expect(readFileSync('pwa/icons/'+alias+'-'+size+'.png').equals(p)).toBe(true);
    }
  });
  it('is always dark, starts without a splash and loads nothing from another site',()=>{
    const html=read('index.html');
    expect(html).toContain('<meta name="color-scheme" content="dark" />');
    for(const file of ['index.html','src/ui/styles.css','src/ui/context/AppContext.tsx','extension/popup.css'])expect(read(file)).not.toMatch(/prefers-color-scheme|color-scheme: light/);
    expect(html).not.toMatch(/https?:/);
    expect(html).toContain('<div id="root"></div>');
  });
});

describe('Classroom guide and workspace layout',()=>{
  it('uses the classroom buddy portrait instead of the old toothless assets',()=>{
    const s=read('src/ui/screens/RoomsScreen.tsx');
    expect(s).toContain('classroom-buddy.jpg');expect(s).toContain('width={590} height={428}');
    expect(s).toContain('classroom-tips-copy');expect(s).not.toContain('toothless-classroom.webp');expect(s).not.toContain('toothless-tips.webp');
    const b=readFileSync('src/ui/assets/classroom-buddy.jpg');
    expect(b.subarray(0,3)).toEqual(Buffer.from([0xff,0xd8,0xff]));
  });
  it('keeps classroom actions and shared workspace responsive',()=>{
    expect(read('src/ui/styles.css')).toContain('.classroom-tips-portrait');
    expect(read('src/ui/App.tsx')).toContain("page==='settings' && isAuthenticated");
  });
});
