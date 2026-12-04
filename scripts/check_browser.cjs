// Usage: PLAYWRIGHT_PATH=/tmp/cleangs-qa/node_modules/playwright node scripts/check_browser.cjs
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..'),origin='http://127.0.0.1:8770';
(async()=>{
 const {parsePly,exportPly}=await import(pathToFileURL(path.join(root,'docs/cleanup/ply.mjs')));
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:1280,height:1000},colorScheme:'light',acceptDownloads:true});
  const page=await context.newPage(),errors=[],requests=[];page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>requests.push(r.url()));
  await page.goto(origin+'/clean-gs/');await page.evaluate(()=>document.fonts.ready);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(0, 0, 0)');
  assert.equal(await page.locator('.authors span').count(),3);
  await page.waitForFunction(()=>document.querySelector('#bibtex').textContent.includes('@misc'));
  assert.equal(await page.locator('#bibtex').textContent(),fs.readFileSync(path.join(root,'assets/bibtex.md'),'utf8'));
  assert(!requests.some(url=>url.endsWith('.ply')||url.includes('pilot/')));
  await page.keyboard.press('Tab');assert.equal(await page.locator(':focus').textContent(),'Skip to interactive demo');
  const start=Date.now();await page.locator('#load').click();
  await page.waitForFunction(()=>document.querySelector('#comparison').dataset.parity==='true',{},{timeout:90000});
  await page.waitForFunction(()=>!document.querySelector('#clean').disabled);
  assert.match(await page.locator('#summary').textContent(),/362 registered views.*138 eligible.*11 candidates.*165 triples.*8 on/);
  assert.match(await page.locator('#choice').textContent(),/Browser selection.*frame_00070.png.*frame_00013.png.*frame_1_00076.png/);
  const selectionMilliseconds=Date.now()-start;
  const cleanupStart=Date.now();await page.locator('#clean').click();
  await page.waitForFunction(()=>!document.querySelector('#download').disabled,{},{timeout:90000});
  assert.match(await page.locator('#counts').textContent(),/331,606Original134,483Kept197,123Removed/);
  assert.match(await page.locator('#preview-status').textContent(),/comparison slider/);
  const pixels=await page.locator('#viewer').evaluate(canvas=>{const gl=canvas.getContext('webgl2'),data=new Uint8Array(canvas.width*canvas.height*4);gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,data);let nonblack=0;for(let i=0;i<data.length;i+=4)if(data[i]+data[i+1]+data[i+2]>30)nonblack++;return {nonblack,error:gl.getError()};});
  assert.equal(pixels.error,0);assert(pixels.nonblack>5000);
  const cleanupMilliseconds=Date.now()-cleanupStart;
  const out=path.join(root,'build/cleanup/qa');fs.mkdirSync(out,{recursive:true});
  const pending=page.waitForEvent('download');await page.locator('#download').click();const download=await pending;const downloaded=path.join(out,'cleaned.ply');await download.saveAs(downloaded);
  const bytes=fs.readFileSync(downloaded),original=fs.readFileSync(path.join(root,'assets/nfb-roses/3dgs/Rose-Orig.ply'));
  const ab=original.buffer.slice(original.byteOffset,original.byteOffset+original.byteLength),ply=parsePly(ab),keep=new Uint8Array(fs.readFileSync(path.join(root,'build/cleanup/keep.bin')));
  const expected=Buffer.from(exportPly(ply,keep));assert.equal(Buffer.compare(bytes,expected),0,'Browser export must match every expected original vertex byte.');
  await page.screenshot({path:path.join(out,'desktop.png'),fullPage:true});
  await page.locator('#zoom').selectOption('6');await page.waitForFunction(()=>!document.querySelector('#download').disabled);await page.locator('#preview-camera').selectOption('frame_00013.png');await page.waitForFunction(()=>!document.querySelector('#download').disabled);
  await page.locator('#split').fill('25');await page.locator('#split').dispatchEvent('input');assert.equal(await page.locator('#divider').evaluate(x=>x.style.left),'25%');
  await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'mobile.png'),fullPage:true});
  // Vote settings affect real computation; changing them invalidates the previous download.
  await page.locator('#votes').selectOption('3');assert(await page.locator('#download').isDisabled());await page.locator('#clean').click();await page.waitForFunction(()=>!document.querySelector('#download').disabled,{},{timeout:90000});assert.match(await page.locator('#counts').textContent(),/122,636Kept/);
  await page.locator('#selection-details summary').click();
  for(const input of await page.locator('.weight').all())await input.fill('0');await page.locator('#select').click();assert.match(await page.locator('#choice').textContent(),/positive weight/);assert(await page.locator('#clean').isDisabled());
  await page.locator('#reference').click();await page.waitForFunction(()=>!document.querySelector('#clean').disabled);
  // Local folder + separate PLY/alignment files run cleanup without dataset network reads.
  const before=requests.length;await page.locator('#folder').setInputFiles(path.join(root,'assets/nfb-roses/colmap'));await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('View scores computed'),{},{timeout:90000});
  await page.locator('.inputs summary').click();await page.locator('#ply-file').setInputFiles(path.join(root,'assets/nfb-roses/3dgs/Rose-Orig.ply'));await page.locator('#alignment-file').setInputFiles(path.join(root,'build/cleanup/alignment.json'));
  await page.locator('#votes').selectOption('2');await page.locator('#clean').click();await page.waitForFunction(()=>!document.querySelector('#download').disabled,{},{timeout:90000});assert.match(await page.locator('#counts').textContent(),/134,483Kept/);
  assert(requests.slice(before).every(url=>!url.includes('/pilot/')&&!url.includes('pilot-reference')&&!url.includes('pilot-gaussians')&&!url.includes('pilot-alignment')));
  // Invalid alignment gets a useful error; no stale output/download remains.
  await page.locator('#alignment-file').setInputFiles({name:'alignment.json',mimeType:'application/json',buffer:Buffer.from('[1,2]')});await page.locator('#clean').click();await page.waitForFunction(()=>document.querySelector('#cleanup-status').textContent.includes('4×4'));assert(await page.locator('#download').isDisabled());
  await page.locator('#load').click();await page.locator('#cancel').click();assert.equal(await page.locator('#results').isVisible(),false);
  await page.route('**/pilot/sparse/0/images.bin',r=>r.fulfill({body:Buffer.alloc(3)}));await page.locator('#load').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Truncated'));assert(await page.locator('#load').isEnabled());await page.unroute('**/pilot/sparse/0/images.bin');
  await page.route('**/pilot-manifest.json',r=>r.fulfill({status:404,body:''}));await page.locator('#load').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('open a scene folder'));
  assert.deepEqual(errors,[]);assert(requests.every(url=>url.startsWith(origin+'/')||url.startsWith('blob:')));
  const report={passed:true,selectionMilliseconds,cleanupAndPreviewMilliseconds:cleanupMilliseconds,counts:{original:331606,kept:134483,removed:197123},nativeCUDAParity:false,exportBytes:bytes.length,exportSha256:crypto.createHash('sha256').update(bytes).digest('hex'),renderPixels:pixels.nonblack,
   checks:['authors and exact supplied BibTeX','subpath and local-only assets','lazy PLY loading','keyboard focus','view selection and Python parity','full Gaussian filtering','byte-for-byte browser export','WebGL nonblank preview','camera and FOV controls','comparison slider','mobile no overflow','three-vote recomputation','zero weights and stale-result prevention','local folder cleanup without dataset fetches','invalid alignment','cancel/reload','corrupt COLMAP','missing sample fallback'],errors};
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
