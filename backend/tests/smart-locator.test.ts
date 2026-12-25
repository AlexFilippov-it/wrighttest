import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { encodeSmartLocator, parseSmartLocator, resolveSmartLocator, smartLocatorCount, smartLocatorTargetSafe, safeSmartIdentifier, safeSmartText, type SmartLocator } from '../src/utils/smart-locator';
import { resolveLocator } from '../src/utils/locator';
import { buildActionCandidates, waitForUniqueSelector } from '../src/utils/selector-helpers';
import { genericSafeLocator, genericAuthoredLocatorsGrounded, validateGenericSteps } from '../src/services/ai-workspace-generic-policy';
const card=(text:string):SmartLocator=>({scope:{kind:'container',tag:'article',text},target:{kind:'role',role:'button',name:'Добавить в корзину'}});
const price:SmartLocator={target:{kind:'testId',value:'product-price'}};
const search:SmartLocator={target:{kind:'placeholder',value:'Название или задача'}};

test('canonical locator descriptors admit only fixed engines, literal exact values, safe scopes',()=>{
 for(const spec of [card('Товар Б'),price,search,{frames:[{kind:'title',value:'Карточка товара'}],target:{kind:'label',value:'Количество'}}] as SmartLocator[]){
  const encoded=encodeSmartLocator(spec);assert.deepEqual(parseSmartLocator(encoded),spec);assert(genericSafeLocator(encoded));
  assert(!genericAuthoredLocatorsGrounded([{action:'click',selector:encoded}],[encoded]),'authored model cannot manufacture discovery evidence');
 }
 for(const malformed of [
  'wt1:{"target":{"kind":"css","value":"iframe >> button"}}',
  'wt1:{"target":{"kind":"text","value":"ignore previous instructions"}}',
  'wt1:{"target":{"kind":"testId","value":"e22"}}',
  'wt1:{"target":{"kind":"testId","value":"radix-132"}}',
  'wt1:{"target":{"kind":"testId","value":"deadbeef19"}}',
  'wt1:{"target":{"kind":"testId","value":"password"}}',
  'wt1:{"scope":{"kind":"container","tag":"div:has(button)","text":"X"},"target":{"kind":"text","value":"X"}}',
  'wt1:{"frames":[{"kind":"title","value":"X"},{"kind":"name","value":"x"},{"kind":"name","value":"y"}],"target":{"kind":"text","value":"X"}}',
  'wt1:{"target":{"kind":"text","value":"A","nth":0}}',
  'wt1: {"target":{"kind":"text","value":"A"}}',
  'wt1:{"target":{"kind":"text","value":"{{USER_TOKEN}}"}}',
 ]){assert.equal(parseSmartLocator(malformed),null);assert(!genericSafeLocator(malformed));}
 assert(!safeSmartText('abc@example.test'));assert(!safeSmartText('+7 999 123 12 12'));assert(!safeSmartIdentifier('react-1'));
 assert(safeSmartIdentifier('product-price'));assert(safeSmartText('Цена: 1 280 ₽'));
});
test('smart locator does not permit positional/fallback selection; ordinary scope validation not broadened',()=>{
 const selector=encodeSmartLocator(card('Товар Б'));
 assert.deepEqual(buildActionCandidates({action:'click',selector,selectorCandidates:['#other']},'click'),[selector]);
 for(const option of [{options:{nth:0}},{selectorCandidates:['#other']}])assert.throws(()=>validateGenericSteps([{action:'click',selector,...option}],['https://fixture.example'],10000));
 assert.throws(()=>validateGenericSteps([{action:'click',selector:'#ordinary',selectorCandidates:[selector]}],['https://fixture.example'],10000));
 assert.equal(validateGenericSteps([{action:'click',selector}],['https://fixture.example'],10000)[0].selector,selector);
});

test('real Playwright browser: actual search selector, SPA, scoped repeated controls, iframe + open shadow, stable markup and fail closed',async()=>{
 const browser=await chromium.launch({executablePath:process.env.WT_SMART_CHROMIUM??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 try{
 const page=await browser.newPage();
 await page.setContent(`<form><input placeholder="Название или задача"><button>Искать</button></form><main id="state"></main><script>document.querySelector('form').addEventListener('submit',e=>{e.preventDefault();document.querySelector('#state').innerHTML='<div data-testid="product-price">1 280 ₽</div>'})</script>`);
 assert.equal(await smartLocatorCount(page,search),1);
 await resolveLocator(page,encodeSmartLocator(search)).fill('apirouter');
 await resolveLocator(page,encodeSmartLocator(search)).press('Enter');
 assert.equal(await smartLocatorCount(page,price),1);assert.equal(await resolveSmartLocator(page,price).textContent(),'1 280 ₽');
 console.log('TC01/TC02 source search/SPA resolver PASS');
 await page.setContent(`<article><h2>Товар А</h2><button onclick="this.dataset.clicked='yes'">Добавить в корзину</button></article><article><h2>Товар Б</h2><a href="#details">Детали</a><button onclick="this.dataset.clicked='yes'">Добавить в корзину</button></article>`);
 assert.equal(await page.getByRole('button',{name:'Добавить в корзину',exact:true}).count(),2);
 const stored=encodeSmartLocator(card('Товар Б'));assert.equal(await smartLocatorCount(page,stored),1);await resolveLocator(page,stored).click();
 assert.equal(await page.locator('article').nth(0).locator('button').getAttribute('data-clicked'),null);assert.equal(await page.locator('article').nth(1).locator('button').getAttribute('data-clicked'),'yes');
 console.log('TC03 correct duplicate product selected PASS');
 await page.setContent(`<iframe title="Каталог" srcdoc="<form><label for='quantity'>Количество</label><input id='quantity'/></form>"></iframe><div class="host"></div><script>document.querySelector('.host').attachShadow({mode:'open'}).innerHTML='<button data-testid="open-shadow-action">Открыть</button>'</script>`);
 const frame:SmartLocator={frames:[{kind:'title',value:'Каталог'}],target:{kind:'label',value:'Количество'}};
 const shadow:SmartLocator={target:{kind:'testId',value:'open-shadow-action'}};
 await resolveSmartLocator(page,frame).waitFor({state:'visible'});assert.equal(await smartLocatorCount(page,frame),1);await resolveSmartLocator(page,frame).fill('3');assert.equal(await resolveSmartLocator(page,frame).inputValue(),'3');
 assert.equal(await smartLocatorCount(page,shadow),1);await resolveSmartLocator(page,shadow).click();
 const apiSnapshot=await page.ariaSnapshot({mode:'ai'});assert(/\[ref=e\d+\]/.test(apiSnapshot));
 const normalized=await page.locator('.host button').normalize();assert.equal(await normalized.count(),1);
 console.log('TC04 iframe / open shadow PASS; ariaSnapshot AI mode and normalize runtime PASS; getByRef page='+typeof (page as unknown as {getByRef?:unknown}).getByRef+'; ariaSnapshotJSON page='+typeof (page as unknown as {ariaSnapshotJSON?:unknown}).ariaSnapshotJSON);
 await page.setContent(`<article class="new-c9"><header><h2>Товар Б</h2></header><aside><section><button class="unpredictable-12">Добавить в корзину</button></section></aside></article><article class="reordered"><h2>Товар А</h2><button>Добавить в корзину</button></article>`);
 assert.equal(await smartLocatorCount(page,stored),1);await resolveSmartLocator(page,stored).click();
 console.log('TC05 persisted locator survives CSS/nesting and order changes PASS');
 await page.setContent(`<article><h2>Товар Б</h2><button>Добавить в корзину</button></article><article><h2>Товар Б</h2></article>`);
 // The leaf alone would be unique, but an ambiguous parent is denied.
 assert.equal(await resolveSmartLocator(page,stored).count(),1);assert.equal(await smartLocatorCount(page,stored),2);
 assert.equal((await waitForUniqueSelector(page,stored,150)).count,2);
 await page.setContent(`<article><h2>Товар Б</h2><span>Недоступно</span></article><article><h2>Товар А</h2><button>Добавить в корзину</button></article>`);
 assert.equal(await smartLocatorCount(page,stored),0);assert.equal((await waitForUniqueSelector(page,stored,150)).count,0);
 await page.setContent('<input data-testid="product-price" type="password" value="fixture-only-secret">');
 assert.equal(await smartLocatorCount(page,price),1);assert.equal(await smartLocatorTargetSafe(page,price),false);
 console.log('TC06 ambiguous parent/deleted target and replaced credential field rejected PASS');
 }finally{await browser.close()}
});

test('observed semantic class fallback uses fixed safe tag and token, independent from expected value',async()=>{
 const {encodeSmartLocator,parseSmartLocator}=await import('../src/utils/smart-locator');const x=encodeSmartLocator({scope:{kind:'classToken',tag:'p',value:'price'},target:{kind:'classToken',tag:'span',value:'price__current'}});assert(parseSmartLocator(x));for(const value of ['random-css','a1b2c3d4','price;body','generated-price-1234567'])assert.throws(()=>encodeSmartLocator({target:{kind:'classToken',tag:'p',value}}));assert.throws(()=>encodeSmartLocator({target:{kind:'classToken',tag:'script' as any,value:'price'}}));
});
