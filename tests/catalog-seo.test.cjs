/* node --test tests/catalog-seo.test.cjs */
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {generateFiles}=require('../catalog-seo-data.js');
const root=path.join(__dirname,'..');
const repo='svetlana18011991/shkatulka-math';
const API='https://api.github.com/graphql';
const head='a'.repeat(40);
const publicProduct={title:'Дроби и проценты',description:'Практика <без HTML> & задания',grade:['5','6'],price:120,image:'/images/test.png',catalogAccess:'public'};
const duplicate={...publicProduct,price:0,grade:['7']};
const hidden={title:'Секретное задание',description:'Не должно быть в индексе',catalogAccess:'link:ef169a6c-fa80-4815-9b85-9c0e25f9a706',price:0,grade:['5']};
const original=[publicProduct,duplicate,hidden];
const hash=content=>crypto.createHash('sha1').update('blob '+Buffer.byteLength(content)+'\0').update(content).digest('hex');
const json=data=>new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
function payload(items) {
 return {query:'mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid committedDate file_0: file(path: "products.json") { oid } } } }',variables:{input:{branch:{repositoryNameWithOwner:repo,branchName:'main'},expectedHeadOid:head,message:{headline:'Update catalog'},fileChanges:{additions:[{path:'products.json',contents:Buffer.from(JSON.stringify({items})).toString('base64')},{path:'images/cover.png',contents:'YWJj'}],deletions:[]}}}};
}
function install(fetch) {
 const window={fetch,ShkatulkaCatalogSeo:{generateFiles},crypto:crypto.webcrypto};
 vm.runInNewContext(fs.readFileSync(path.join(root,'admin/catalog-seo-sync.js'),'utf8'),{window,TextEncoder,TextDecoder,atob,btoa,Response,Headers});
 return window.fetch;
}
function mock(oldFiles, failHash=false) {
 const state={writes:[],reads:0};
 return {state,fetch:async(url,options)=>{
   assert.equal(url,API);
   const payload=JSON.parse(options.body);
   if(payload.query.startsWith('query(')){
     state.reads++;
     assert.equal(payload.variables.sitemap,head+':sitemap.xml');
     if(failHash)return json({errors:[{message:'no data'}]});
     return json({data:{repository:{sitemap:{oid:hash(oldFiles['sitemap.xml'])},materials:{entries:Object.entries(oldFiles).filter(([p])=>p.startsWith('materials/')).map(([p,c])=>({name:p.split('/')[1],oid:hash(c)}))}}}});
   }
   state.writes.push(payload);
   return json({data:{createCommitOnBranch:{commit:{oid:'b'.repeat(40)}}}});
 }};
}
test('static directory includes public products, reconciles duplicate slugs, omits link-only entries and escapes content',()=>{
 const files=generateFiles(original);
 assert.equal(Object.keys(files).length,12);
 const all=files['materials/index.html'];
 assert.match(all,/Дроби и проценты/);
 assert.match(all,/&lt;без HTML&gt; &amp; задания/);
 assert.match(all,/product\.html\?id=drobi-i-procenty&amp;index=0/);
 assert.match(all,/product\.html\?id=drobi-i-procenty&amp;index=1/);
 assert.match(files['materials/besplatno.html'],/index=1/);
 assert.doesNotMatch(files['materials/besplatno.html'],/index=0/);
 assert.match(files['materials/10-klass.html'],/noindex, follow/);
 assert.doesNotMatch(files['sitemap.xml'],/10-klass.html/);
 for(const content of Object.values(files)){
   assert.doesNotMatch(content,/Секретное задание|ef169a6c|sekretnoe-zadanie|Не должно быть в индексе/);
 }
 assert.deepEqual(files,generateFiles(original));
});
test('editing public material adds only changed outputs to the original CMS commit',async()=>{
 const existing=generateFiles(original);
 const changed=[{...publicProduct,title:'Целые числа'},duplicate,hidden];
 const desired=generateFiles(changed);
 const service=mock(existing);
 const body=payload(changed),opts={method:'POST',headers:{authorization:'Bearer test-token'},body:JSON.stringify(body)};
 const response=await install(service.fetch)(API,opts);
 assert.equal((await response.json()).errors,undefined);
 assert.equal(service.state.reads,1);
 assert.equal(service.state.writes.length,1);
 const op=service.state.writes[0];
 assert.equal(op.variables.input.expectedHeadOid,head);
 const additions=op.variables.input.fileChanges.additions;
 assert.deepEqual(additions.slice(0,2),body.variables.input.fileChanges.additions);
 const actual=Object.fromEntries(additions.slice(2).map(f=>[f.path,Buffer.from(f.contents,'base64').toString('utf8')]));
 assert.deepEqual(actual,Object.fromEntries(Object.entries(desired).filter(([p,c])=>existing[p]!==c)));
});
test('switching a card to link-only removes it from all generated outputs in the same commit',async()=>{
 const existing=generateFiles(original);
 const changed=[{...publicProduct,catalogAccess:'link:hidden-key'},duplicate,hidden];
 const expected=generateFiles(changed);
 const service=mock(existing);
 await install(service.fetch)(API,{method:'POST',body:JSON.stringify(payload(changed))});
 const additions=service.state.writes[0].variables.input.fileChanges.additions;
 const merged={...existing,...Object.fromEntries(additions.slice(2).map(f=>[f.path,Buffer.from(f.contents,'base64').toString('utf8')]))};
 assert.deepEqual(merged,expected);
 assert.doesNotMatch(merged['materials/5-klass.html'],/Дроби и проценты/);
 assert.doesNotMatch(merged['sitemap.xml'],/index=0/);
});
test('unchanged catalog sends no additional generated files',async()=>{
 const service=mock(generateFiles(original));
 await install(service.fetch)(API,{method:'POST',body:JSON.stringify(payload(original))});
 assert.equal(service.state.writes[0].variables.input.fileChanges.additions.length,2);
});
test('failed hash lookup safely regenerates every output; other mutations pass through',async()=>{
 const service=mock(generateFiles(original),true);
 const fetch=install(service.fetch);
 await fetch(API,{method:'POST',body:JSON.stringify(payload(original))});
 assert.equal(service.state.writes[0].variables.input.fileChanges.additions.length,14);
 const foreign=payload(original);
 foreign.variables.input.branch.repositoryNameWithOwner='other/repo';
 await fetch(API,{method:'POST',body:JSON.stringify(foreign)});
 assert.deepEqual(service.state.writes[1],foreign);
 assert.equal(service.state.reads,1);
});
