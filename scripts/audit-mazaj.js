const fs=require('fs');
const vm=require('vm');
const html=fs.readFileSync('pro/index.html','utf8');
const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).filter(s=>s.trim());
let failed=false;
console.log('Inline scripts:',scripts.length);
scripts.forEach((s,i)=>{try{new vm.Script(s,{filename:'inline-'+(i+1)+'.js'});console.log('JS syntax OK:',i+1)}catch(e){failed=true;console.error('JS SYNTAX ERROR:',i+1,e.message)}});
const ids=[...html.matchAll(/\bid=["']([^"']+)["']/g)].map(m=>m[1]);
const dup=[...new Set(ids.filter((v,i)=>ids.indexOf(v)!==i))];
console.log('Duplicate HTML ids:',dup.length?dup:'none');
const views=new Set([...html.matchAll(/<section\b[^>]*\bid=["']([^"']+)["'][^>]*class=["'][^"']*\bview\b[^"']*["']/g)].map(m=>m[1]));
const nav=[...html.matchAll(/data-view=["']([^"']+)["']/g)].map(m=>m[1]);
const missingViews=[...new Set(nav.filter(v=>!views.has(v)))];
const orphanViews=[...views].filter(v=>!nav.includes(v));
console.log('Navigation views:',[...new Set(nav)].join(', '));
console.log('View sections:',[...views].join(', '));
console.log('Missing view targets:',missingViews.length?missingViews:'none');
console.log('Unlinked view sections:',orphanViews.length?orphanViews:'none');
const declared=new Set([...html.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(m=>m[1]));
for(const m of html.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g))declared.add(m[1]);
const handlers=[...html.matchAll(/\bonclick=["']\s*([A-Za-z_$][\w$]*)\s*\(/g)].map(m=>m[1]);
const missing=[...new Set(handlers.filter(h=>!declared.has(h)))];
console.log('Inline click handlers:',handlers.length,'unresolved names:',missing.length?missing:'none');
for(const id of ['loginEmail','loginPassword','loginButton','loginMsg','loginPanel','appLayout'])if(!ids.includes(id)){failed=true;console.error('Missing login element:',id)}
if(missing.some(x=>x!=='$')||missingViews.length||orphanViews.length||dup.length)failed=true;

const requiredViews=['home','sales','purchases','payments','balances','people','items','inventory','distribution','production','mixing','expenses','cash','settings','profits'];
for(const id of requiredViews)if(!views.has(id)){failed=true;console.error('Missing required app section:',id)}
for(const id of ['dashboardUsdRateInput','saveDashboardUsdRateBtn','dashboardUsdRate','sDistributionTrip'])if(!ids.includes(id)){failed=true;console.error('Missing required control:',id)}
for(const fn of ['saveDashboardExchangeRate','refreshDashboardExchangeRate','refreshDistributionSaleTrips','loadDistribution','addSale'])if(!declared.has(fn)){failed=true;console.error('Missing required function:',fn)}
const activity=fs.readFileSync('android/app/src/main/java/com/mazaj/accounting/MainActivity.java','utf8');
if(!activity.includes('https://hassanmhmoodddd-hub.github.io/Mazaj-accounting/pro/')){failed=true;console.error('Android app URL does not point to the full professional site')}
console.log('Required sections, vehicle sale selector, exchange-rate controls, and Android site URL: checked');

if(failed)process.exit(1);