const assert = require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {test}=require('node:test');
const vm=require('node:vm');
const ts=require('typescript');
const source=readFileSync('src/main.ts','utf8');
const parsed=ts.createSourceFile('main.ts',source,ts.ScriptTarget.Latest,true);
const fn=(name)=>parsed.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name).getText(parsed);
function evaluate(code, globals={}) {
 const {outputText}=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}});
 const ctx={exports:{},...globals};vm.runInNewContext(outputText,ctx);return ctx;
}
const product={sku:'BLT-001',name:'Bolt',qty:5,slot:0,price:12.5};
for(const admin of [true,false]) test(`${admin?'admin':'cashier'} sees appropriate price controls in catalog and cart`,()=>{
 const context=evaluate(fn('productPriceControl'),{isAdmin:()=>admin,currency:n=>`₱${n.toFixed(2)}`,esc:s=>s});
 for(const cart of [true,false]){
  const html=context.productPriceControl(product,cart);assert.match(html,/₱12\.50/);assert.equal(html.includes('data-edit-price'),admin);assert.equal(html.includes('<button'),admin);assert.doesNotMatch(html,/<input/);
 }
});
for(const admin of [true,false]) test(`${admin?'admin':'cashier'} inventory card edit visibility`,()=>{
 const els={inventoryProductCount:{},inventoryProductCatalog:{}};
 const ctx=evaluate(fn('renderInventoryProducts'),{isAdmin:()=>admin,$:s=>els[s.slice(1)],items:[product],esc:s=>s,currency:n=>`₱${n.toFixed(2)}`,LOW:10,SLOTS:12,COLS:4});
 ctx.renderInventoryProducts();assert.equal(els.inventoryProductCatalog.innerHTML.includes('data-edit-product'),admin);assert.match(els.inventoryProductCatalog.innerHTML,/₱12\.50/);
});
test('cashier cannot open the edit modal even when calling handler directly',()=>{
 const ctx=evaluate(fn('openProductEditor'),{isAdmin:()=>false,$:()=>{throw Error('UI should not be touched');}});ctx.openProductEditor('BLT-001','details');
});
test('product edit sends RPC and confirms returned values before mutating UI',()=>{
 assert.match(source,/if \(!isAdmin\(\) \|\| productEditPending\) return;/);
 assert.match(source,/supabase\.rpc\('admin_update_product_details',/);
 assert.match(source,/Number\(data\.selling_price\) !== price/);
 assert.doesNotMatch(source,/data-price-sku/);
 assert.match(source,/await loadProductsFromSupabase\(\)/);
});
test('database migration enforces protected metadata, not stock quantity, and restricts RPC execute',()=>{
 const sql=readFileSync('supabase/migrations/20261203000000_admin_product_details.sql','utf8');
 assert.match(sql,/BEFORE INSERT OR UPDATE ON public\.products/);
 assert.match(sql,/NEW\.selling_price IS DISTINCT FROM OLD\.selling_price/);
 assert.match(sql,/NEW\.name IS DISTINCT FROM OLD\.name/);
 assert.match(sql,/p\.role = 'admin' AND p\.active IS TRUE/);
 assert.doesNotMatch(sql,/NEW\.stock_quantity IS DISTINCT FROM OLD\.stock_quantity/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.admin_update_product_details\(text, text, numeric\) TO authenticated/);
});
