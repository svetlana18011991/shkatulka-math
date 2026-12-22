// Run from the repository root: node scripts/update-sitemap.cjs
// Keep all non-catalog URLs, replace product entries from the current product list.
const fs = require('node:fs');
function slugify(text) {
    const map = {'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'e','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'c','ч':'ch','ш':'sh','щ':'sch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya'};
    let slug = String(text || 'material').trim().toLowerCase().split('').map(ch => map[ch] !== undefined ? map[ch] : ch).join('');
    return slug.replace(/[^a-z0-9]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'material';
  }
function generateSitemap(xml, products) {
  const clean = xml.replace(/\s*<url>\s*<loc>https:\/\/shkatulka\.sistema-math\.ru\/product\.html\?[^<]*<\/loc>[\s\S]*?<\/url>/g, '');
  const counts = new Map();
  products.forEach(p => {
    const slug = slugify(p.title);
    counts.set(slug, (counts.get(slug) || 0) + 1);
  });
  const entries = products.flatMap((p, index) => {
    if (String(p.catalogAccess || '').startsWith('link:') || !String(p.title || '').trim()) return [];
    const slug = slugify(p.title);
    const url = 'https://shkatulka.sistema-math.ru/product.html?id=' + encodeURIComponent(slug)
      + (counts.get(slug) > 1 ? '&amp;index=' + index : '');
    return ['  <url><loc>' + url + '</loc></url>'];
  });
  return clean.replace(/\s*<\/urlset>\s*$/, '\n' + entries.join('\n') + '\n</urlset>\n');
}
if (require.main === module) {
  const products = JSON.parse(fs.readFileSync('products.json', 'utf8'));
  const current = fs.readFileSync('sitemap.xml', 'utf8');
  fs.writeFileSync('sitemap.xml', generateSitemap(current, products.items || products));
}
module.exports = {generateSitemap};
