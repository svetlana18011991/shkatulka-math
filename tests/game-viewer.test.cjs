const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const zlib = require('node:zlib');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'game-viewer.js'), 'utf8');
const max = 3 * 1024 * 1024;
const prefix = (tag, bytes) => Buffer.concat([Buffer.from(tag),Buffer.from(bytes)]);
const fixture = '<!doctype html><meta charset="utf-8"><h1>Проверка</h1>';
const files = new Map([
  ['/game-files/game-free-a.bin',prefix('SMFREE01',fixture)],
  ['/game-files/game-free-b.bin',prefix('SMGZIP01',zlib.gzipSync(prefix('SMFREE01',fixture)))],
  ['/game-files/game-free-d.bin',prefix('SMFREE01',fixture)]
]);
const big=prefix('SMFREE01','x'.repeat(max+11));
files.set('/game-files/game-free-c.bin',prefix('SMCHNK01',JSON.stringify({size:big.length,count:2})));
for(let i=0;i<2;i++)files.set('/game-files/game-free-c.bin.part-00'+i,big.subarray(i*max,(i+1)*max));
const requests={};
const fakeFetch=async url=>{
 const path=new URL(url).pathname;
 requests[path]=(requests[path]||0)+1;
 const bytes=files.get(path);
 if(!bytes || (path.endsWith('d.bin') && requests[path]===1))return new Response(null,{status:503});
 const boundary=Math.floor(bytes.length/2);
 const body=new ReadableStream({start(c){c.enqueue(bytes.subarray(0,boundary));c.enqueue(bytes.subarray(boundary));c.close();}});
 return new Response(body,{status:200,headers:{'content-length':String(bytes.length)}});
};
const global={TextEncoder,TextDecoder,URL,AbortController,Uint8Array,Blob,Response,DecompressionStream,ReadableStream,fetch:fakeFetch,
 window:{},location:{origin:'https://example.test'},navigator:{},setTimeout,clearTimeout,console};
vm.createContext(global);
vm.runInContext(source.replace('window.SiteGameViewer = {open,preload};','window.SiteGameViewer = {open,preload,load,valid};'),global);
const {load,valid}=global.window.SiteGameViewer;
(async()=>{
 assert.equal(valid('/game-files/game-free-a.bin'),true);
 assert.equal(valid('/editor-files/paid.bin'),false);
 const run=async id=>{let progress=[];let html=await load('/game-files/game-free-'+id+'.bin',new AbortController().signal,x=>progress.push(x));assert.equal(progress.at(-1),100);return [html,progress]};
 const [a,p]=await run('a');assert.equal(a,fixture);assert.ok(p.some(n=>n>0&&n<99));console.log('PASS streaming and real progress');
 assert.equal((await run('b'))[0],fixture);console.log('PASS gzip');
 assert.equal((await run('c'))[0],'x'.repeat(max+11));console.log('PASS split package');
 assert.equal((await run('d'))[0],fixture);assert.equal(requests['/game-files/game-free-d.bin'],2);console.log('PASS automatic network retry');
 const controller=new AbortController();controller.abort();await assert.rejects(load('/game-files/game-free-a.bin',controller.signal,()=>{}));console.log('PASS cancellation');
 // Regression guards: direct isolated launch; nested data origin compatibility; fallback with safe sandbox.
 assert.match(source,/mode==='data'\?' allow-same-origin':''/);
 assert.match(source,/URL\.createObjectURL\(new Blob/);
 assert.match(source,/\['blob','srcdoc','data'\]/);
 assert.match(source,/\['data','blob','srcdoc'\]/);
 assert.doesNotMatch(source,/frame\.hidden\s*=\s*true/);
 console.log('PASS launch isolation guards');
})().catch(err=>{console.error(err);process.exitCode=1});
