import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { setTimeout as wait } from 'node:timers/promises';
import { acquireFreeLoopbackPort, stopTestChild } from './test-isolation.mjs';

const data = await mkdtemp(join(tmpdir(), 'hn-joplin-'));
const secret = randomBytes(24).toString('hex');
const folder = 'a'.repeat(32), note = 'b'.repeat(32);
const nested = '1'.repeat(32), exported = '2'.repeat(32);
const tag = 'c'.repeat(32), relation = 'd'.repeat(32), resource = 'e'.repeat(32), withFile = 'f'.repeat(32);
const files = new Map();
let stamp = 0, writes = 0, encrypted = false;
function put(name, content) { files.set(name, { content, updated_time: ++stamp }); }
put(folder+'.md', `Sổ thử\n\nid: ${folder}\nparent_id: \ntype_: 2`);
put(nested+'.md', `Nested\n\nid: ${nested}\nparent_id: ${folder}\ntype_: 2`);
put(exported+'.md', `Export: title\n\nMột\n\nHai\n\nid: ${exported}\nparent_id: ${nested}\ntype_: 1`);
put(tag+'.md', `important\n\nid: ${tag}\ntype_: 5`);
put(relation+'.md', `id: ${relation}\nnote_id: ${note}\ntag_id: ${tag}\ntype_: 6`);
put(withFile+'.md', `Attachment\n\n[file](:/${resource})\n\nid: ${withFile}\nparent_id: ${folder}\ntype_: 1`);
put(resource+'.md', `sample.txt\n\nid: ${resource}\nmime: text/plain\ntype_: 4`);
put('.resource/'+resource, 'synthetic only');
put(note+'.md', `Từ Joplin\n\nMột\n\nHai\n\nid: ${note}\nparent_id: ${folder}\nis_todo: 1\ntype_: 1`);
const mock = createServer(async (req,res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = value => res.end(JSON.stringify(value));
  const chunks = [];
  for await (const part of req) chunks.push(part);
  const body = Buffer.concat(chunks);
  if (url.pathname === '/api/sessions' && JSON.parse(body).password === secret) return send({id:secret,user_id:'test'});
  if (req.headers['x-api-auth'] !== secret) {res.writeHead(403);return res.end();}
  if (url.pathname === '/api/items/root:/info.json:/content') return send({version:3,e2ee:{value:encrypted}});
  if (url.pathname === '/api/items/root:/:/children') {
    const list = [...files].map(([name,item])=>({name,updated_time:item.updated_time}));
    const offset = Number(url.searchParams.get('cursor'));
    return send({items:list.slice(offset,offset+2),cursor:String(offset+2),has_more:offset+2<list.length});
  }
  const name = url.pathname.match(/^\/api\/items\/root:\/(.*):\/content$/)?.[1];
  if (req.method==='DELETE' && url.pathname===`/api/items/root:/${relation}.md:`) { files.delete(relation+'.md');return send({}); }
  if (req.method === 'PUT' && name) { writes++; put(name, body.toString()); return send({}); }
  if (files.has(name)) return res.end(files.get(name).content);
  res.writeHead(404);res.end();
});
await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve));
const port = await acquireFreeLoopbackPort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(join(process.env.CARGO_TARGET_DIR || 'server-rust/target','debug/homenotes-server'),[],{
  env:{PATH:process.env.PATH,DATA_DIR:data,PORT:String(port),HOST:'127.0.0.1',NODE_ENV:'test',HOMENOTES_TEST_NONCE:secret,
    JOPLIN_SERVER_URL:`http://127.0.0.1:${mock.address().port}`},stdio:'inherit',
});
const headers = {'Content-Type':'application/json'};
async function api(path, body, status=200, method=body?'POST':'GET') {
  const result = await fetch(base+'/api/'+path,{headers,method,body:JSON.stringify(body)});
  if (result.headers.get('set-cookie')) headers.Cookie=result.headers.get('set-cookie').split(';')[0];
  const value = await result.json();
  assert.equal(result.status,status,`${path}: ${value.error}`);
  return value;
}
try {
  for (let count=0;count<60;count++) {
    const health = await fetch(base+'/api/health').catch(()=>null);
    if (health) {assert.equal(health.headers.get('x-homenotes-test-instance'),secret);break;}
    assert(count<59);await wait(100);
  }
  const credentials={username:'joplin-test',password:secret};
  await api('joplin',undefined,401);
  await api('setup',credentials);
  const login=await api('login',credentials);
  await api('joplin',{action:'preview'},403);
  headers['X-CSRF-Token']=login.csrfToken;
  const original=await api('notes',{title:'Local',content:'local text',tags:['home']},201);
  const wrapper=await api('notebooks',{title:'Joplin Export'},201);
  const parent=await api('notebooks',{title:'Sổ thử',parent_id:wrapper.id},201);
  const child=await api('notebooks',{title:'Nested',parent_id:parent.id},201);
  const markdown="---\ntitle: 'Export: title'\nupdated: 2026-01-01 11:11:11\ncreated: 2025-01-01 11:11:11\n---\n\nMột\r\n\r\nHai\r\n";
  const prior=await api('notes',{title:'Export title',content:markdown,notebook_id:child.id},201);
  const different=await api('notes',{title:'Export: title',content:'different',notebook_id:child.id},201);
  const untouched=await api('notes',{title:'Local reference',content:`[local](:/${resource})`},201);
  const browser=await chromium.launch({headless:true});
  try {
    const context=await browser.newContext({viewport:{width:375,height:720},serviceWorkers:'block'});
    await context.addCookies([{name:'hn_session',value:headers.Cookie.split('=')[1],url:base}]);
    const page=await context.newPage();
    page.setDefaultTimeout(7000);
    await page.goto(base);
    await page.getByRole('button',{name:'Mở menu'}).click();
    await page.getByRole('button',{name:'Joplin: chưa kết nối'}).click();
    const panel=page.getByRole('dialog',{name:'Đồng bộ Joplin'});
    await panel.locator('input[type=email]').fill('test@example.org');
    await panel.locator('input[type=password]').fill(secret);
    await panel.getByRole('button',{name:'Kết nối Joplin'}).click();
    await panel.getByRole('button',{name:'Xem trước'}).click();
    await panel.getByText('Xem trước · chưa ghi dữ liệu').waitFor();
    assert(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth+1));
  } finally {await browser.close();}
  assert(!JSON.stringify(await api('joplin')).includes(secret));
  const preview=await api('joplin',{action:'preview'});
  assert(preview.pull>=2 && preview.push>=2);
  assert.equal(writes,0);
  assert.equal((await api('notes/'+prior.id)).content,markdown);
  assert(!(await api('notes')).some(item=>item.title==='Từ Joplin'));
  await api('joplin',{action:'enable',confirmation:'stale'},409);
  await api('joplin',{action:'enable',confirmation:preview.confirmation});
  const imported=(await api('notes')).find(item=>item.title==='Từ Joplin');
  assert.equal((await api('notes/'+prior.id)).content,'Một\n\nHai');
  assert.equal((await api('notes/'+different.id)).content,'different');
  assert.equal((await api('notes')).filter(item=>item.title==='Export: title').length,2);
  assert.equal((await api('notebooks')).filter(item=>item.title==='Nested'||item.title==='Sổ thử').length,2);
  assert.equal([...files.values()].filter(file=>file.content.startsWith('Nested\n')).length,1);
  assert.deepEqual(imported.tags,['important']);
  assert([...files.values()].some(file=>file.content.startsWith('home\n\n')));
  const attachment=(await api('notes')).find(item=>item.title==='Attachment');
  assert.match(attachment.content,/\/api\/attachments\/\d+\/download/);
  const downloaded=await fetch(base+attachment.content.split('(')[1].slice(0,-1),{headers});
  assert.equal(await downloaded.text(),'synthetic only');
  assert.equal((await api('notes')).find(item=>item.id===untouched.id).content,`[local](:/${resource})`);
  assert.equal(imported.content,'Một\n\nHai');
  assert([...files.values()].some(file=>file.content.startsWith('Local\n\nlocal text')));
  const sync=()=>api('joplin',{action:'sync'});
  assert.equal((await sync()).push,0);
  const form = new FormData();
  form.append('file',new Blob(['local upload'],{type:'text/plain'}),'hello.txt');
  const uploaded=await fetch(`${base}/api/notes/${original.id}/attachments`,{method:'POST',headers:{Cookie:headers.Cookie,'X-CSRF-Token':headers['X-CSRF-Token']},body:form});
  assert.equal(uploaded.status,201);
  const file=await uploaded.json();
  await api('notes/'+original.id,{content:`[hello](/api/attachments/${file.id}/download)`},200,'PUT');
  await api('notes/'+imported.id,{content:'Updated',tags:[]},200,'PUT');
  await sync();
  assert(!files.has(relation+'.md'));
  assert([...files.values()].some(file=>file.content==='local upload'));
  assert.equal((await sync()).push,0);
  const current=files.get(note+'.md').content;
  assert(current.includes('Updated') && current.includes('is_todo: 1'));
  put(note+'.md',current.replace('Updated','Changed remotely'));
  await sync();
  assert.equal((await api('notes/'+imported.id)).content,'Changed remotely');
  await api(`notes/${imported.id}/trash`,{});
  await sync();
  assert.match(files.get(note+'.md').content,/deleted_time: [1-9]/);
  await api(`notes/${imported.id}/restore`,{});
  await sync();
  assert.match(files.get(note+'.md').content,/deleted_time: 0/);
  await api('notes/'+imported.id,{content:'Local edit'},200,'PUT');
  put(note+'.md',current.replace('Updated','Remote edit'));
  assert((await sync()).conflicts.length);
  assert.equal((await api('notes/'+imported.id)).content,'Local edit');
  assert(files.get(note+'.md').content.includes('Remote edit'));
  await api('joplin',{action:'keepBoth',id:note});
  const merged=await api('notes');
  assert(merged.some(item=>item.content==='Remote edit'));
  assert(merged.some(item=>item.content==='Local edit'));
  assert.equal((await sync()).push,0);
  await api('notes',{title:'Background',content:'No open UI'},201);
  for(let attempt=0;attempt<60 && ![...files.values()].some(file=>file.content.startsWith('Background\n'));attempt++) await wait(150);
  assert([...files.values()].some(file=>file.content.startsWith('Background\n')));
  // Permanent deletes: Joplin keeps its trashed copy, with no conflict and no re-import.
  const find=title=>[...files].find(([,file])=>file.content.startsWith(title+'\n'));
  const quiet=async()=>{const report=await sync();assert.deepEqual([report.pull,report.push,report.conflicts],[0,0,[]]);};
  await quiet();
  const first=await api('notes',{title:'Purge synced',content:'one'},201);
  const second=await api('notes',{title:'Purge unsent',content:'two'},201);
  const third=await api('notes',{title:'Purge edited',content:'three'},201);
  await sync();
  await api(`notes/${first.id}/trash`,{});
  await sync();
  await api(`notes/${first.id}`,undefined,200,'DELETE');
  await quiet();
  assert.match(find('Purge synced')[1].content,/deleted_time: [1-9]/);
  // A background sync may run at any point; every order must end the same way.
  await api(`notes/${second.id}/trash`,{});
  assert.equal((await api('trash',{ids:[second.id]},200,'DELETE')).deleted,1);
  await sync();
  assert.match(find('Purge unsent')[1].content,/two[^]*deleted_time: [1-9]/);
  await quiet();
  await api(`notes/${third.id}/trash`,{});
  await api(`notes/${third.id}`,undefined,200,'DELETE');
  const [editedName,edited]=find('Purge edited');
  put(editedName,edited.content.replace('three','newer in Joplin').replace(/deleted_time: \d+/,'deleted_time: 0'));
  const kept=await sync();
  assert.deepEqual(kept.conflicts,['Đã xóa ở HomeNotes nhưng còn trên Joplin: Purge edited']);
  assert.match(files.get(editedName).content,/newer in Joplin[^]*deleted_time: 0/);
  assert(!(await api('notes')).some(item=>item.title.startsWith('Purge')));
  encrypted=true;
  await api('joplin',{action:'sync'},409);
  await api('joplin',{action:'pause'});
  await api('joplin',{action:'sync'},409);
  await api('joplin',{action:'disconnect'});
  assert.equal((await api('joplin')).account.connected,0);
  console.log('JOPLIN ISOLATED PASS');
} finally {
  await stopTestChild(server);mock.close();await rm(data,{recursive:true,force:true});
}
