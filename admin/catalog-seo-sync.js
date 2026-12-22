/* Add SEO outputs to the same authenticated CMS commit as products.json.
 * Existing large-media adapter remains responsible for uploading large files.
 */
(function () {
  'use strict';
  const nativeFetch=window.fetch.bind(window);
  const api='https://api.github.com';
  const endpoint=api+'/graphql';
  const repo='svetlana18011991/shkatulka-math';
  const aliasPattern=/\bfile_\d+\s*:\s*file\s*\(\s*path\s*:\s*"(?:[^"\\]|\\.)*"\s*\)\s*\{\s*oid\s*\}/g;
  const mutation='mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oidcommittedDate}}}';
  function decode(value) {
    return new TextDecoder().decode(Uint8Array.from(atob(value.replace(/\s+/g,'')),c=>c.charCodeAt(0)));
  }
  function encode(value) {
    const bytes=new TextEncoder().encode(value);
    let binary='';
    for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.slice(i,i+16384));
    return btoa(binary);
  }
  function products(value) {
    const data=JSON.parse(decode(value));
    if(!Array.isArray(data.items))throw Error('Не удалось прочитать список товаров.');
    return data.items;
  }
  function findRequest(resource,options) {
    if(String(resource)!==endpoint||String(options?.method||'GET').toUpperCase()!=='POST'||typeof options.body!=='string')return null;
    try {
      const body=JSON.parse(options.body),input=body.variables?.input;
      if(body.query.replace(aliasPattern,'').replace(/\s+/g,'')!==mutation||
        input?.branch?.repositoryNameWithOwner!==repo||input.branch.branchName!=='main'||
        !/^[a-f\d]{40}$/.test(input.expectedHeadOid)||!Array.isArray(input.fileChanges?.additions))return null;
      const file=input.fileChanges.additions.find(f=>f.path==='products.json');
      return file&&typeof file.contents==='string'?{body,input,file}:null;
    } catch {return null;}
  }
  async function currentHashes(request,options) {
    try {
      // Read only the current sitemap blob and the small generated directory.
      // Compare actual Git blob IDs rather than assuming a previous save generated them.
      const [owner,name]=repo.split('/');
      const head=request.input.expectedHeadOid;
      const response=await nativeFetch(endpoint,{
        ...options,method:'POST',
        body:JSON.stringify({
          query:'query($owner:String!,$name:String!,$sitemap:String!,$dir:String!){repository(owner:$owner,name:$name){sitemap:object(expression:$sitemap){oid} materials:object(expression:$dir){... on Tree{entries{name oid}}}}}',
          variables:{owner,name,sitemap:head+':sitemap.xml',dir:head+':materials'}
        })
      });
      if(!response.ok)return {};
      const data=await response.json();
      const repository=data.data?.repository;
      if(data.errors?.length||!repository)return {};
      const hashes={};
      if(repository.sitemap?.oid)hashes['sitemap.xml']=repository.sitemap.oid;
      for(const entry of repository.materials?.entries||[])hashes['materials/'+entry.name]=entry.oid;
      return hashes;
    } catch(error) {
      if(error.name==='AbortError')throw error;
      return {};
    }
  }
  async function blobHash(value) {
    if(!window.crypto?.subtle)return '';
    const bytes=new TextEncoder().encode(value);
    const prefix=new TextEncoder().encode('blob '+bytes.length+'\0');
    const blob=new Uint8Array(prefix.length+bytes.length);
    blob.set(prefix);blob.set(bytes,prefix.length);
    const digest=await window.crypto.subtle.digest('SHA-1',blob);
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  }
  window.fetch=async function(resource,options) {
    const request=findRequest(resource,options);
    if(!request)return nativeFetch(resource,options);
    try {
      const generated=window.ShkatulkaCatalogSeo.generateFiles(products(request.file.contents));
      const hashes=await currentHashes(request,options);
      const additions=request.input.fileChanges.additions;
      const byPath=new Map(additions.map(f=>[f.path,f]));
      for(const [path,html] of Object.entries(generated)){
        if(hashes[path]&&hashes[path]===await blobHash(html)&&!byPath.has(path))continue;
        if(byPath.has(path))byPath.get(path).contents=encode(html);
        else additions.push({path,contents:encode(html)});
      }
      return nativeFetch(resource,{...options,body:JSON.stringify(request.body)});
    } catch(error) {
      if(error.name==='AbortError')throw error;
      return new Response(JSON.stringify({errors:[{message:'Не удалось обновить SEO-каталог: '+error.message}]}),{status:200,headers:{'Content-Type':'application/json'}});
    }
  };
})();
