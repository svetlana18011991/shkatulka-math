// Run from the repository root after changing products.json outside the CMS.
const fs = require('node:fs');
const path = require('node:path');
const {generateFiles} = require('../catalog-seo-data.js');
const products = JSON.parse(fs.readFileSync('products.json','utf8')).items;
for(const [file,content] of Object.entries(generateFiles(products))){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,content);
}
