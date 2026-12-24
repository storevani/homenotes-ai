import assert from 'node:assert/strict';
import { chromium, devices, webkit } from 'playwright';
const base=process.env.BASE, nonce=process.env.HOMENOTES_TEST_NONCE;
if (!nonce || !/^http:\/\/127\.0\.0\.1:\d+$/.test(base || '')) throw Error('Isolated harness required');
const health=await fetch(base+'/api/health');
assert.equal(health.headers.get('x-homenotes-test-instance'),nonce);
assert.equal((await (await fetch(base+'/api/setup-status')).json()).needsSetup,true);
const browser=await chromium.launch({headless:true});
const loginMobile=async page=>{
  await page.goto(base);
  await page.getByPlaceholder('Tên đăng nhập').fill('browser-test');
  await page.locator('input[type=password]').fill('Browser-test-only-123!');
  await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();
};
const testMobile=async (engine, device, label, tablet=false)=>{
  const context=await engine.newContext({...devices[device],serviceWorkers:'block'});
  try {
    await context.route('**/*', route=>new URL(route.request().url()).origin===base ? route.continue() : route.abort());
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await loginMobile(page);
    const list=page.locator('section[aria-labelledby="hn-note-list-heading"]');
    const pane=page.getByRole('main',{name:'Ghi chú đang mở'});
    const menu=page.getByRole('button',{name:'Mở menu',exact:true});
    const title=page.getByRole('textbox',{name:'Tiêu đề ghi chú'});
    const source=page.locator('.cm-content');
    const scroller=page.locator('.cm-scroller');
    const back=page.getByRole('button',{name:'Danh sách',exact:true});
    const listNote=name=>list.locator('article').getByRole('button',{name:new RegExp('^'+name)});
    const noOverflow=()=>page.evaluate(()=>{
      const width=document.documentElement.clientWidth;
      return document.documentElement.scrollWidth<=width+1 &&
        [...document.querySelectorAll('.hn-list-header, .hn-editor-header')]
          .every(element=>!element.getClientRects().length || element.scrollWidth<=element.clientWidth+1);
    });
    await list.waitFor();
    await list.getByRole('button',{name:'Tìm kiếm',exact:true}).tap();
    await page.getByRole('dialog',{name:'Command Palette'}).getByRole('button',{name:'Đóng'}).tap();
    assert.ok(await noOverflow(),`${label}: list overflow`);
    await page.getByRole('button',{name:'Tạo ghi chú mới',exact:true}).tap();
    await title.fill(label);
    await source.tap();
    await page.keyboard.insertText('## Bản nháp cảm ứng\n\nGiữ nội dung khi quay lại danh sách.');
    assert.ok(!(await list.isVisible()));
    assert.ok((await back.boundingBox()).height>=44);
    assert.ok((await scroller.boundingBox()).height>=220,`${label}: writing space`);
    assert.ok(await noOverflow(),`${label}: editor overflow`);
    if (!tablet) {
      await page.evaluate(()=>{
        Object.defineProperty(visualViewport,'height',{configurable:true,value:360});
        visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.waitForFunction(()=>document.querySelector('.hn-workspace')?.clientHeight===360);
      assert.ok((await scroller.boundingBox()).height>=150,`${label}: writing space with simulated keyboard`);
      await page.evaluate(()=>{
        Reflect.deleteProperty(visualViewport,'height');
        visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.waitForFunction(()=>!document.querySelector('.hn-workspace.hn-keyboard'));
      const details=page.getByRole('button',{name:'Chi tiết',exact:true});
      await details.tap();
      await page.getByRole('button',{name:'Tăng cỡ chữ'}).tap();
      assert.equal(await page.evaluate(()=>localStorage.getItem('hn-writing-font')),'17');
      await page.getByRole('heading',{name:'Lịch sử',exact:true}).waitFor();
      assert.ok(await noOverflow(),`${label}: details overflow`);
      await details.tap();
      await page.getByRole('complementary',{name:'Chi tiết ghi chú'}).waitFor({state:'hidden'});
      const toolbar=page.getByRole('toolbar',{name:'Markdown toolbar'});
      await toolbar.locator('button').last().scrollIntoViewIfNeeded();
      assert.ok(await toolbar.evaluate(element=>element.scrollLeft>0),`${label}: toolbar scroll`);
    }
    await back.tap();
    await page.waitForFunction(()=>document.activeElement?.id==='hn-note-list-heading');
    assert.ok(!(await pane.isVisible()));
    await listNote(label).tap();
    await title.waitFor();
    assert.match(await source.innerText(),/Giữ nội dung/);
    // showNote focuses the compact editor on the next animation frame.
    // Confirm that handoff before moving keyboard focus to the drawer opener.
    await page.waitForFunction(()=>document.activeElement?.matches('.hn-editor-pane'));
    await back.tap();
    await page.waitForFunction(()=>document.activeElement?.id==='hn-note-list-heading');
    await menu.focus();
    assert.ok(await menu.evaluate(element=>element===document.activeElement));
    await page.keyboard.press('Enter');
    const drawer=page.getByRole('dialog',{name:'Điều hướng ghi chú'});
    const close=drawer.getByRole('button',{name:'Đóng menu'});
    assert.ok(await close.evaluate(element=>element===document.activeElement));
    await page.keyboard.press('Shift+Tab');
    assert.ok(await drawer.evaluate(element=>element.contains(document.activeElement)));
    assert.ok(!(await close.evaluate(element=>element===document.activeElement)));
    await page.keyboard.press('Escape');
    await drawer.waitFor({state:'hidden'});
    assert.ok(await menu.evaluate(element=>element===document.activeElement));
    await menu.tap();
    await drawer.getByRole('button',{name:'Yêu thích',exact:true}).tap();
    await drawer.waitFor({state:'hidden'});
    await list.getByRole('heading',{name:'Yêu thích',exact:true}).waitFor();
    assert.ok(!(await pane.isVisible()));
    await menu.tap();
    await drawer.getByRole('button',{name:'Tạo ghi chú mới',exact:true}).tap();
    await drawer.waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.querySelector('input[aria-label="Tiêu đề ghi chú"]')?.value==='Ghi chú mới');
    await page.getByRole('tab',{name:'Đọc',exact:true}).tap();
    await page.locator('.hn-preview').waitFor();
    const portrait=page.viewportSize();
    await page.setViewportSize({width:portrait.height,height:portrait.width});
    await page.locator('.hn-preview').waitFor();
    assert.ok(await noOverflow(),`${label}: landscape overflow`);
    assert.equal(await list.isVisible(),tablet);
    if (tablet) {
      const splitTab=page.getByRole('tab',{name:'Chia đôi'});
      if (portrait.height>=1150) {
        await splitTab.tap();
        await page.getByRole('separator',{name:'Tỷ lệ chia đôi'}).waitFor();
        assert.ok(await source.isVisible());
        assert.ok(await page.locator('.hn-preview').isVisible());
      } else await splitTab.waitFor({state:'hidden'});
    }
    assert.deepEqual(errors,[],`${label}: uncaught page errors`);
    console.log(`RESPONSIVE PASS: ${label} (${portrait.width} × ${portrait.height}, landscape too)`);
  } finally { await context.close(); }
};
try {
  const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
  await context.route('**/*', route=>new URL(route.request().url()).origin===base ? route.continue() : route.abort());
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  // Provision a disposable fixture through the verified loopback API;
  // browser interaction tests begin at the login form.
  const setup=await fetch(base+'/api/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'browser-test',password:'Browser-test-only-123!'})});
  assert.equal(setup.status,200,'fixture setup');
  await page.goto(base);
  await page.getByRole('button',{name:'Đăng nhập',exact:true}).waitFor();
  // A theme saved before the redesign keeps its closest accent.
  await page.evaluate(()=>{localStorage.setItem('hn-theme','anime-girl'); localStorage.removeItem('hn-accent');});
  await page.reload();
  await page.getByRole('button',{name:'Đăng nhập',exact:true}).waitFor();
  await page.waitForFunction(()=>document.documentElement.classList.contains('accent-plum') && localStorage.getItem('hn-theme')==='light' && localStorage.getItem('hn-accent')==='plum');
  await page.getByPlaceholder('Tên đăng nhập').fill('browser-test');
  await page.locator('input[type=password]').fill('Browser-test-only-123!');
  const loginResponse=page.waitForResponse(r=>r.url()===base+'/api/login'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();
  assert.equal((await loginResponse).status(),200,'browser login');
  await page.getByRole('button',{name:'Cài đặt',exact:true}).click();
  const settings=page.getByRole('dialog',{name:'Cài đặt'});
  for (const [name,cssClass,accent] of [['Xanh lá','accent-green','#17704a'],['Cam đất','accent-orange','#ad4313'],['Xanh dương',null,'#2456d6']]) {
    await settings.getByRole('button',{name}).click();
    await page.waitForFunction(([className,color])=>(!className || document.documentElement.classList.contains(className)) && getComputedStyle(document.documentElement).getPropertyValue('--hn-accent').trim()===color,[cssClass,accent]);
  }
  await settings.getByRole('tab',{name:'Tối',exact:true}).click();
  await page.waitForFunction(()=>document.documentElement.classList.contains('dark') && localStorage.getItem('hn-theme')==='dark');
  await settings.getByRole('tab',{name:'Theo hệ thống'}).click();
  for (const [tab,entry] of [['Đồng bộ','Bản sao trên thiết bị'],['Dữ liệu','Sao lưu và khôi phục'],['Tài khoản','Bảo mật và 2FA']]) {
    await settings.getByRole('tab',{name:tab,exact:true}).click();
    await settings.getByRole('button',{name:entry,exact:true}).waitFor();
  }
  await settings.getByRole('button',{name:'Đóng'}).click();
  const create=page.getByRole('button',{name:'Tạo ghi chú mới',exact:true});
  await create.click();
  const editor=page.locator('.cm-content');
  await editor.waitFor();
  await editor.click();
  await page.keyboard.insertText('Alpha');
  await page.getByRole('button',{name:'Hoàn tác',exact:true}).click();
  assert.equal((await editor.innerText()).trim(),'');
  await page.getByRole('button',{name:'Làm lại',exact:true}).click();
  assert.equal((await editor.innerText()).trim(),'Alpha');
  const title=page.getByRole('textbox',{name:'Tiêu đề ghi chú',exact:true});
  await title.fill('Browser A');
  await create.click();
  await page.waitForFunction(()=>document.querySelector('.cm-content')?.textContent?.trim()==='' && document.querySelector('input[aria-label="Tiêu đề ghi chú"]')?.value==='Ghi chú mới');
  await title.fill('Browser B');
  await page.getByRole('button',{name:'Hoàn tác',exact:true}).click();
  assert.equal((await editor.innerText()).trim(),'');
  const fence=String.fromCharCode(96).repeat(3);
  await editor.click();
  await page.keyboard.insertText(fence+'\n- [ ] fake\n'+fence+'\n\n- [ ] real');
  // Writing mode renders Markdown in place; ticking a box edits one character.
  await title.click();
  const live=page.getByRole('checkbox',{name:'Đánh dấu đã xong'});
  await live.waitFor(); await live.click();
  await page.getByRole('checkbox',{name:'Đánh dấu chưa xong'}).waitFor();
  await page.getByRole('tab',{name:'Chia đôi',exact:true}).click();
  assert.equal((await editor.innerText()).split('\n').filter(Boolean).at(-1),'- [x] real');
  await page.getByRole('button',{name:'Hoàn tác',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.cm-content')?.textContent?.includes('- [ ] real'));
  await page.locator('.hn-preview input[data-hn-task-line="5"]:not(:checked)').waitFor();
  const box=page.locator('.hn-preview input[data-hn-task-line="5"]');
  await box.waitFor(); await box.check();
  await page.waitForFunction(()=>document.querySelector('.cm-content')?.textContent?.includes('- [x] real'));
  assert.ok((await editor.innerText()).includes('- [ ] fake'));
  // Use the actual note selection buttons, not their action menus.
  const choose = name => page.locator('article').getByRole('button',{name:new RegExp('^'+name)});
  const noteResponsePath=/\/api\/notes\/\d+$/;
  const versionsPath=/\/api\/notes\/\d+\/versions$/;
  const scroller=page.locator('.cm-scroller');
  const openingStatus=page.getByText('Đang mở ghi chú…',{exact:true});
  const layout=async()=>{
    const {y,height}=await scroller.boundingBox();
    return {top:y,height};
  };
  let releaseNote, releaseVersions;
  const holdNote=new Promise(resolve=>{releaseNote=resolve;});
  const holdVersions=new Promise(resolve=>{releaseVersions=resolve;});
  await page.route(noteResponsePath,async route=>{
    if (route.request().method()!=='GET') return route.continue();
    await holdNote;
    return route.continue();
  });
  await page.route(versionsPath,async route=>{
    await holdVersions;
    return route.continue();
  });
  const beforeOpen=await layout();
  await choose('Browser A').click();
  await openingStatus.waitFor();
  assert.equal(await title.inputValue(),'Browser B');
  assert.match(await editor.innerText(),/- \[x\] real/);
  assert.deepEqual(await layout(),beforeOpen,'slow note request must not move editor');
  releaseNote();
  await page.waitForFunction(()=>document.querySelector('input[aria-label="Tiêu đề ghi chú"]')?.value==='Browser A');
  await openingStatus.waitFor({state:'hidden'});
  assert.equal((await editor.innerText()).trim(),'Alpha');
  assert.deepEqual(await layout(),beforeOpen,'loading history must not move editor');
  const versionsFinished=page.waitForResponse(response=>versionsPath.test(response.url()));
  releaseVersions();
  assert.ok((await versionsFinished).ok());
  assert.deepEqual(await layout(),beforeOpen,'finishing history load must not move editor');
  await page.unroute(noteResponsePath);
  await page.unroute(versionsPath);
  // Delay a genuine attachment response after the isolated server commits it.
  let uploaded, release;
  const gotUpload=new Promise(r=>uploaded=r), hold=new Promise(r=>release=r);
  const uploadPath=/\/api\/notes\/\d+\/attachments$/;
  await page.route(uploadPath,async route=>{
    if(route.request().method()!=='POST') return route.continue();
    const response=await route.fetch();
    assert.ok(response.ok());
    uploaded(); await hold; await route.fulfill({response});
  });
  await page.getByTestId('note-attachment-upload').setInputFiles({name:'fixture.txt',mimeType:'text/plain',buffer:Buffer.from('fixture')});
  await gotUpload;
  await choose('Browser B').click();
  await page.waitForFunction(()=>document.querySelector('input[aria-label="Tiêu đề ghi chú"]')?.value==='Browser B');
  const finished=page.waitForResponse(r=>uploadPath.test(r.url())&&r.request().method()==='POST');
  release(); await finished;
  await page.getByText('File đã tải vào ghi chú gốc; không chèn vào ghi chú đang mở.',{exact:true}).waitFor();
  assert.ok(!(await editor.innerText()).includes('fixture.txt'));
  await page.unroute(uploadPath);
  // Delay a real metadata acknowledgement while its note is left.
  let updated, releaseMeta;
  const gotMeta=new Promise(r=>updated=r), holdMeta=new Promise(r=>releaseMeta=r);
  const metadataPath=/\/api\/notes\/\d+$/;
  await page.route(metadataPath,async route=>{
    if(route.request().method()!=='PUT' || !('is_pinned' in (route.request().postDataJSON() || {}))) return route.continue();
    const response=await route.fetch();
    assert.ok(response.ok());
    updated(); await holdMeta; await route.fulfill({response});
  });
  await page.getByRole('button',{name:'Thao tác Browser B',exact:true}).click();
  await page.getByRole('menuitem',{name:'Ghim',exact:true}).click();
  await gotMeta;
  await choose('Browser A').click();
  await page.waitForFunction(()=>document.querySelector('input[aria-label="Tiêu đề ghi chú"]')?.value==='Browser A');
  const metaFinished=page.waitForResponse(r=>metadataPath.test(r.url())&&r.request().method()==='PUT'&&'is_pinned' in (r.request().postDataJSON()||{}));
  releaseMeta(); await metaFinished;
  await page.waitForTimeout(200);
  assert.equal(await title.inputValue(),'Browser A');
  await page.unroute(metadataPath);
  await choose('Browser B').click();
  await page.waitForFunction(()=>document.querySelector('input[aria-label="Tiêu đề ghi chú"]')?.value==='Browser B');
  // UX-8: actual split geometry, keyboard resize and persisted settings.
  const divider=page.getByRole('separator',{name:'Tỷ lệ chia đôi'});
  await divider.focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await divider.getAttribute('aria-valuenow'),'55');
  await divider.dblclick();
  assert.equal(await divider.getAttribute('aria-valuenow'),'50');
  const bounds=await divider.boundingBox();
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
  await page.mouse.down(); await page.mouse.move(bounds.x+70,bounds.y+bounds.height/2,{steps:5}); await page.mouse.up();
  assert.ok(Number(await divider.getAttribute('aria-valuenow'))>50);
  await page.getByRole('button',{name:'Chi tiết',exact:true}).click();
  await page.getByRole('button',{name:'Tăng cỡ chữ',exact:true}).click();
  assert.equal(await page.evaluate(()=>localStorage.getItem('hn-writing-font')),'15');
  await page.getByRole('button',{name:'Menu thao tác'}).click();
  await page.getByRole('menuitem',{name:'Tìm trong ghi chú'}).click();
  await page.getByRole('textbox',{name:'Nội dung cần tìm'}).fill('real');
  await page.locator('.hn-find-current').waitFor();
  await page.locator('.hn-preview mark.hn-search-hit').waitFor();
  assert.equal((await page.locator('.hn-find-current').innerText()).toLowerCase(),'real');
  await page.getByRole('button',{name:'Đóng tìm trong ghi chú'}).click();
  await editor.click(); await page.keyboard.press('Control+End');
  await page.keyboard.insertText('\n\n'+Array.from({length:24},(_,i)=>'## Outline section '+i+'\n\n'+Array.from({length:8},(_,j)=>'Paragraph '+i+'-'+j+'\n').join('\n')).join('\n\n'));
  const heading=page.getByRole('navigation',{name:'Mục lục ghi chú'}).getByRole('button',{name:'Outline section 12',exact:true});
  await heading.click();
  await page.waitForFunction(()=>document.querySelector('nav[aria-label="Mục lục ghi chú"] [aria-current="location"]')?.textContent==='Outline section 12');
  await page.waitForFunction(()=>{
    const preview=document.querySelector('.hn-preview')?.parentElement, source=document.querySelector('.cm-scroller');
    return preview && source && preview.scrollTop>0 && source.scrollTop>0;
  });
  await page.getByRole('button',{name:'Chi tiết',exact:true}).click();
  await page.setViewportSize({width:1024,height:768});
  assert.ok(await choose('Browser B').isVisible());
  await divider.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Thu gọn danh sách ghi chú'}).click();
  await divider.waitFor();
  await page.setViewportSize({width:390,height:844});
  await divider.waitFor({state:'hidden'});
  await page.getByRole('tab',{name:'Đọc',exact:true}).click();
  assert.ok(await page.locator('.hn-preview').isVisible());
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
  await page.getByRole('button',{name:'Danh sách',exact:true}).click();
  await choose('Browser B').waitFor();
  await page.getByRole('button',{name:'Mở menu',exact:true}).click();
  await page.getByRole('dialog',{name:'Điều hướng ghi chú'}).waitFor();
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('dialog',{name:'Điều hướng ghi chú'}).waitFor({state:'hidden'});
  // CSS hides the drawer first; wait until the app itself has switched layout.
  await page.getByRole('button',{name:'Thu gọn sidebar'}).waitFor();
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.getByRole('button',{name:'Mở menu',exact:true}).getAttribute('aria-expanded'),'false');
  // Trash: restore and delete from a row, then empty the rest after a counted confirmation.
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(async()=>{
    const csrf=(await (await fetch('/api/me')).json()).csrfToken;
    const post=(path,body)=>fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)}).then(r=>r.json());
    for (const title of ['Rác khôi phục','Rác xóa lẻ','Rác một','Rác hai']) await post(`notes/${(await post('notes',{title,content:'x'})).id}/trash`,{});
  });
  await page.getByRole('button',{name:'Thùng rác',exact:true}).click();
  const row=title=>page.getByRole('article').filter({hasText:title});
  const rowAction=async(title,action)=>{
    await row(title).hover();
    await page.getByRole('button',{name:'Thao tác '+title,exact:true}).click();
    await page.getByRole('menuitem',{name:action,exact:true}).click();
  };
  await rowAction('Rác khôi phục','Khôi phục');
  await row('Rác khôi phục').waitFor({state:'detached'});
  await rowAction('Rác xóa lẻ','Xóa vĩnh viễn');
  await page.getByRole('dialog').getByText('Ghi chú “Rác xóa lẻ”').waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'Xóa vĩnh viễn'}).click();
  await row('Rác xóa lẻ').waitFor({state:'detached'});
  const left=await page.evaluate(async()=>(await (await fetch('/api/trash')).json()).length);
  const emptyTrash=page.getByRole('button',{name:'Dọn sạch thùng rác'});
  await emptyTrash.click();
  await page.getByRole('dialog').getByText(`${left} ghi chú trong thùng rác`).waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'Hủy'}).click();
  assert.equal(await row('Rác một').count(),1);
  await emptyTrash.click();
  if (process.env.HOMENOTES_SHOT) await page.screenshot({path:process.env.HOMENOTES_SHOT});
  await page.getByRole('dialog').getByRole('button',{name:'Xóa tất cả'}).click();
  await page.getByText('Chưa có ghi chú nào ở đây').waitFor();
  assert.equal(await emptyTrash.count(),0);
  assert.deepEqual(await page.evaluate(async()=>[(await (await fetch('/api/trash')).json()).length,(await (await fetch('/api/notes')).json()).some(n=>n.title==='Rác khôi phục')]),[0,true]);
  await context.close();
  console.log('BROWSER EDITOR PASS');
  await testMobile(browser,'iPhone SE','Chromium iPhone SE');
  await testMobile(browser,'iPad Mini','Chromium iPad Mini',true);
  if (process.env.HOMENOTES_TEST_WEBKIT==='1') {
    const safariEngine=await webkit.launch({headless:true});
    try {
      await testMobile(safariEngine,'iPhone 13','WebKit iPhone 13');
      await testMobile(safariEngine,'iPad Pro 11','WebKit iPad Pro',true);
    } finally { await safariEngine.close(); }
  }
} finally { await browser.close(); }
