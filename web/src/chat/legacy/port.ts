// @ts-nocheck —— 老页面 public/app.js 原样搬来的几段（设置页、队友、连接、技能库、个人资料、账号 / 登录、更新、
// 资料库、右侧预览、内置浏览器、对话记忆、工作文件夹、建群、主脑资料、对话菜单、开屏、提示条）。
// 用到的"老名字"（S、$、api、ask、toast……）在 env.ts 里接到新页面。以后一块块改写成 React 时从这里拿走。
// 聊天整个搬完之前，老页面那边改了这几段，这里要跟着改
import { $, S, store, api, ask, toast, t, EN_UI, openConv, renderConv, renderEmpty, renderConvs, renderLights, renderUnder, renderRun, renderMe, renderBoard, renderFolderTag, threadChrome, renderTray, updateSend, input, setView as envSetView,
  esc, member, vendorOf, orbHTML, vendorSVG, nameOf, mainId, mainName, fmtTime, fmtTok, usageTip, dur, size, fileUrl, isMain, modelOf, stillImg, enabledMembers, colorOf, gmem } from './env.ts';
import { ensureConv, afterOpen } from '../actions.ts';
import { setAsks, asksElsewhere } from '../feed.ts';
import { openSkillImport } from '../skillImport.ts';

export const L: Record<string, any> = {};
let started = false;
export function startLegacy() {
if (started) return;
started = true;
function closeMenu(){ $('#cmenu').classList.remove('show') }
document.addEventListener('click',e=>{ if(!e.target.closest('#cmenu')) closeMenu() });
window.addEventListener('blur',closeMenu);
function convMenu(btn, c){
  const m=$('#cmenu'); const P=S.projects||[];
  // 5.1.12 群聊的 ⋯：改名字和成员（顶栏的"编辑"去掉了）、删除；经典对话照旧
  if(c.kind==='group'){
    m.innerHTML=`<button data-ge>编辑群聊</button><hr><button data-dl class="danger">删除群聊</button>`;
    const r=btn.getBoundingClientRect(); m.classList.add('show');
    const mh=m.offsetHeight, mw=m.offsetWidth;
    m.style.left=Math.min(r.left, innerWidth-mw-8)+'px'; m.style.top=(r.bottom+4+mh>innerHeight? Math.max(8,r.top-mh-4) : r.bottom+4)+'px';
    m.querySelector('[data-ge]').onclick=()=>{ closeMenu(); openGroupDlg(c) };
    m.querySelector('[data-dl]').onclick=async()=>{ closeMenu();
      if(!await ask(`彻底删除「${c.title}」？

聊天记录、对话记忆、附件和队友做出来的文件都会一起永久删除，无法恢复。`,{ok:'删除',tone:'danger'}))return;
      await api('conv/delete',{conv:c.id}); if(S.cur===c.id){S.cur=null;S.conv=null;store.set('hola.cur','');renderConv()} };
    return;
  }
  m.innerHTML=`<small>移到项目</small>${P.map(p=>`<button data-mv="${p.id}" class="${c.project===p.id?'on':''}">${p.fixed?'<span class="pnm">新建</span>':`<span class="pnm" data-raw>${esc(p.name)}</span>`}</button>`).join('')}<button data-mvnew>新建项目并移入…</button><hr>
    <button data-st>${c.status==='done'?'标为进行中':'标为完成'}</button><button data-rn>重命名</button><hr><button data-dl class="danger">删除对话</button>`;
  const r=btn.getBoundingClientRect(); m.classList.add('show');
  const mh=m.offsetHeight, mw=m.offsetWidth;
  m.style.left=Math.min(r.left, innerWidth-mw-8)+'px'; m.style.top=(r.bottom+4+mh>innerHeight? Math.max(8,r.top-mh-4) : r.bottom+4)+'px';
  m.querySelectorAll('[data-mv]').forEach(b=>b.onclick=()=>{ closeMenu(); api('conv/project',{conv:c.id,project:b.dataset.mv||null}) });
  m.querySelector('[data-mvnew]').onclick=()=>{ closeMenu(); openProject(null, c.id) };
  m.querySelector('[data-st]').onclick=()=>{ closeMenu(); api('conv/status',{conv:c.id,status:c.status==='done'?'doing':'done'}) };
  m.querySelector('[data-rn]').onclick=()=>{ closeMenu(); renameConv(c) };
  m.querySelector('[data-dl]').onclick=async()=>{ closeMenu();
    if(!await ask(`彻底删除「${c.title}」？\n\n聊天记录、对话记忆、附件和队友做出来的文件都会一起永久删除，无法恢复。`,{ok:'删除',tone:'danger'}))return;
    await api('conv/delete',{conv:c.id}); if(S.cur===c.id){S.cur=null;S.conv=null;store.set('hola.cur','');renderConv()} };
}
let editingProj=null, projMoveConv=null;
function openProject(p, moveConv){
  if (typeof window.__holaOpenProject === 'function') { window.__holaOpenProject(p || null, moveConv || null); return; }
  editingProj=p||null; projMoveConv=moveConv||null;
  $('#pTitle').textContent=p?'编辑项目':'新建项目';
  $('#pName').value=p?p.name:''; $('#pBrief').value=p?p.brief||'':'';
  $('#pDelete').hidden=!p; $('#pRes').textContent='';
  $('#projDlg').showModal(); $('#pName').focus();
}
$('#pCancel').onclick=()=>$('#projDlg').close();
$('#pSave').onclick=async()=>{
  const name=$('#pName').value.trim(); if(!name){ $('#pRes').textContent=t('请填写项目名称'); $('#pRes').className='testres bad'; return }
  const r=await api('projects/save',{project:{id:editingProj&&editingProj.id,name,brief:$('#pBrief').value}});
  if(r.error){ $('#pRes').textContent=r.error; $('#pRes').className='testres bad'; return }
  if(projMoveConv) await api('conv/project',{conv:projMoveConv,project:r.id});
  $('#projDlg').close(); toast(editingProj?'项目已保存':'项目已创建');
};
$('#pDelete').onclick=async()=>{
  if(!editingProj) return;
  if(!await ask(`删除项目「${editingProj.name}」？\n\n项目里的对话不会被删除，会移到"对话"里。`,{ok:'删除',tone:'danger'})) return;
  await api('projects/delete',{id:editingProj.id}); $('#projDlg').close(); toast('已删除');
};
/* 新页面：改名用输入框弹窗 */
// ---------- 版本标识：官方版 / 开发版 / 非官方修改版（服务端启动时核对签名和文件指纹）
function renderBuild(b){
  S.build=b||{};
  const tag=$('#buildTag'); if(!b) return;
  const en=EN_UI(), st=b.status;
  // 平时不在侧栏显示版本号（在设置窗口底部）；只有被改过、不是官方版时才在侧栏提醒
  const warn = st==='modified'||st==='unofficial';
  tag.hidden=!warn; tag.classList.toggle('warn', warn);
  tag.textContent = st==='official' ? 'v'+b.version : st==='dev' ? (en?'Dev':'开发版') : (en?'Unofficial':'非官方版');
  const files=(b.changed||[]).slice(0,8).join(en?', ':'、');
  const msg = st==='official' ? (en?`Official release v${b.version} (${b.date}). Signature verified.`:`官方正式版 v${b.version}（${b.date}），签名校验通过。`)
    : st==='dev' ? (en?"Development copy on the author's computer: free to modify, not checked against the official release.":'作者本机的开发版：可以随意修改，不做官方校验。')
    : (en?`This copy of Hola is not the official release${files?' (changed files: '+files+')':''}. Someone may have modified it. To get the official version, download it again from github.com/Julianniu/hola-multi-ai.`
         :`这份 Hola 不是官方发布的版本${files?'（被改动的文件：'+files+'）':''}，可能被人改过。想用官方版，请到 github.com/Julianniu/hola-multi-ai 重新下载。`);
  tag.title=msg; tag.onclick=()=>ask(msg,{ok:'知道了',cancel:null,tone:'warn'});
  const label = st==='official' ? (en?'Official release':'官方版') : st==='dev' ? (en?'Development copy':'开发版') : (en?'Not the official release':'非官方版');
  $('#sVersion').textContent = (b.version ? (en?'Version ':'版本 ')+b.version+' · ' : '') + label;
  $('#sVersion').title = msg;
}
// ---------- 图片库 / 文件库：自己上传的 + 所有对话里的附件和队友做的文件
const LIB={kind:null, items:[], filter:'all', q:''};
/* 新页面：主区换成资料库由 env.ts 做，这里记下是哪个库 */
function setView(v){ envSetView(v); LIB.kind = v==='chat'?null:v }
async function openLib(kind){
  setView(kind); $('#side').classList.remove('show');
  $('#libHint').textContent = kind==='images'
    ? '你上传的图片，和所有对话里的图片（你发的、队友做的）都在这里。点"发到对话"，就放进当前对话的输入框，能看图的队友都看得到。'
    : '你上传的文件，和所有对话里的文件（你发的、队友做的）都在这里。点"发到对话"，就放进当前对话的输入框，Word、Excel、PPT 会自动转成文字版给队友读。';
  await libReload();
}
let libT=null;
function libReload(){ clearTimeout(libT); return new Promise(r=>{ libT=setTimeout(async()=>{ try{ const j=await (await fetch('/api/library')).json(); LIB.items=j.items||[]; LIB.pinBudget=j.pinBudget||12000 }catch(_){ LIB.items=[] } renderLib(); r() }, 120) }) }
// 来源说明（里面有对话标题，所以整段不交给翻译，直接按界面语言写）
function libSource(it){
  const en=EN_UI();
  if(it.from==='upload') return en?'Uploaded by me':'我上传的';
  const who = it.from==='boss' ? (en?'sent by you':'你发的') : (en?`made by ${nameOf(it.from)}`:`${nameOf(it.from)} 做的`);
  return en ? `"${it.conv.title}" · ${who}` : `「${it.conv.title}」· ${who}`;
}
function renderLib(){
  if(!LIB.kind) return;
  const q=LIB.q.trim().toLowerCase();
  const list=LIB.items.filter(it=>(LIB.kind==='images')===!!it.image)
    .filter(it=>LIB.filter==='all'||(LIB.filter==='upload')===(it.from==='upload'))
    .filter(it=>!q||it.name.toLowerCase().includes(q)||(it.conv&&it.conv.title.toLowerCase().includes(q)));
  const box=$('#libItems');
  box.className='libitems '+(LIB.kind==='images'?'grid':'list');
  // 常驻资料：每次干活所有队友都会看到，所以提醒一下字数
  const pins=LIB.items.filter(it=>it.pinned), total=pins.reduce((n,it)=>n+(it.chars||0),0), en=EN_UI(), fmt=n=>n.toLocaleString();
  $('#libPins').hidden = LIB.kind!=='files' || !pins.length;
  $('#libPins').classList.toggle('over', total>LIB.pinBudget);
  $('#libPins').textContent = en
    ? `Pinned: ${pins.length} file(s), ${fmt(total)} characters. Every teammate reads them in every chat.${total>LIB.pinBudget?` Over the ${fmt(LIB.pinBudget)}-character limit: each file will be cut short.`:''}`
    : `常驻资料 ${pins.length} 份，共 ${fmt(total)} 字：所有对话的队友每次都会看到。${total>LIB.pinBudget?`超过了 ${fmt(LIB.pinBudget)} 字的上限，每份会被截短。`:''}`;
  if(!list.length){ box.innerHTML=`<div class="libempty">${LIB.items.length?'没有符合条件的文件':'这里还是空的。点右上角"上传"，或者把文件拖进来。'}</div>`; return }
  const acts=it=>`<div class="libacts"><button class="libsend" data-lsend="${esc(it.id)}">发到对话</button>${it.pinnable?`<button data-lpin="${esc(it.id)}" title="所有对话的队友每次都会参考这份资料">${it.pinned?'取消常驻':'设为常驻'}</button>`:''}${(it.preview||it.image)?`<button data-lpv="${esc(it.id)}">预览</button>`:''}<a href="${it.url}?download" title="下载">下载</a>${it.conv?`<button data-lconv="${esc(it.conv.id)}">打开对话</button>`:`<button data-ldel="${esc(it.id)}">删除</button>`}</div>`;
  box.innerHTML = list.map(it=> LIB.kind==='images'
    ? `<div class="libcard"><button class="ph" data-lpv="${esc(it.id)}" aria-label="预览"><img src="${it.url}" alt="" loading="lazy"></button><div class="mt"><b data-raw>${esc(it.name)}</b><small data-raw>${esc(libSource(it))}</small></div>${acts(it)}</div>`
    : `<div class="librow"><svg class="i"><use href="#i-file"/></svg><div class="nm"><b data-raw>${esc(it.name)}</b><small data-raw>${esc(size(it.size))} · ${esc(libSource(it))}${it.pinned?` · <span class="pin">${EN_UI()?`pinned, ${(it.chars||0).toLocaleString()} chars`:`常驻 · ${(it.chars||0).toLocaleString()} 字`}</span>`:''}</small></div>${acts(it)}</div>`).join('');
  const find=id=>LIB.items.find(x=>x.id===id);
  box.querySelectorAll('[data-lpv]').forEach(b=>b.onclick=()=>{ const it=find(b.dataset.lpv); if(it) openPreviewUrl(it.name, it.image?it.url:it.previewUrl, it.url, it.image) });
  box.querySelectorAll('[data-lconv]').forEach(b=>b.onclick=()=>openConv(b.dataset.lconv));
  box.querySelectorAll('[data-ldel]').forEach(b=>b.onclick=async()=>{ const it=find(b.dataset.ldel); if(!it||!await ask(`删除「${it.name}」？会从资料库文件夹里永久删除。`,{ok:'删除',tone:'danger'})) return; const r=await api('library/delete',{id:it.id}); if(r.error) toast(r.error); else libReload() });
  box.querySelectorAll('[data-lsend]').forEach(b=>b.onclick=()=>libSend(find(b.dataset.lsend)));
  box.querySelectorAll('[data-lpin]').forEach(b=>b.onclick=async()=>{ const it=find(b.dataset.lpin); if(!it) return; const r=await api('library/pin',{id:it.id,on:!it.pinned}); if(r.error) toast(r.error); else { toast(it.pinned?'已取消常驻':'已设为常驻：队友每次都会参考'); libReload() } });
}
// 发到对话：复制进当前对话（没有就新建一个），放进输入框上方，写上要做什么再发
async function libSend(it){
  if(!it) return;
  const id = S.cur || (await api('conv/new')).id;
  const info = await api('library/attach',{conv:id, id:it.id});
  if(!info||info.error){ toast(info&&info.error||'发送失败'); return }
  if(id!==S.cur) await openConv(id); else setView('chat');
  S.pending.push({name:info.name, done:true, path:info.path, preview: it.image?it.url:''});
  renderTray(); updateSend(); input.focus();
  toast('已放进输入框，写上要做什么再发送');
}
async function libUploadFiles(files){
  for(const f of files){
    const r=await fetch(`/api/library/upload?name=${encodeURIComponent(f.name||'file')}`,{method:'POST',headers:{'X-Hola':'1','Content-Type':'application/octet-stream'},body:f}).then(r=>r.json()).catch(()=>({error:1}));
    if(r.error) toast('上传失败：'+(f.name||''));
  }
  libReload();
}
$('#openImages').onclick=()=>openLib('images');
$('#openFiles').onclick=()=>openLib('files');
$('#libUpload').onclick=()=>$('#libFile').click();
$('#libFile').onchange=e=>{ libUploadFiles([...e.target.files]); e.target.value='' };
$('#libFilter').querySelectorAll('button').forEach(b=>b.onclick=()=>{ LIB.filter=b.dataset.f; $('#libFilter').querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b)); renderLib() });
$('#libSearch').oninput=e=>{ LIB.q=e.target.value; renderLib() };

// ---------- 右侧分屏预览（和聊天并排，中间的分隔线可以拖动）
const IMG_RE=/\.(png|jpe?g|gif|webp|bmp|svg)$/i, PREVIEW_RE=/\.(docx|xlsx|pptx|pdf|csv|tsv|md|txt|json)$/i;
function openPreview(p,cv){
  const img=IMG_RE.test(p);
  openPreviewUrl(p.split('/').pop(), img?fileUrl(p,false,cv):`/preview/${cv||S.cur}/${p.split('/').map(encodeURIComponent).join('/')}`, fileUrl(p,false,cv), img, p);
}
// name：显示的名字；viewUrl：预览栏里显示什么；rawUrl：原文件（下载用）；img：是不是图片
// PDF 直接交给浏览器自带的 PDF 查看器（收起左边的缩略图栏，按宽度铺满）；Word / Excel / PPT 等转好的预览页跟着 Hola 的浅色 / 深色走
const themeNow=()=>document.documentElement.dataset.theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
function frameUrl(name, viewUrl, rawUrl){
  if(/\.pdf$/i.test(name)) return rawUrl+'#navpanes=0&view=FitH';
  return /^\/(preview|library-preview)\//.test(viewUrl) ? viewUrl+(viewUrl.includes('?')?'&':'?')+'theme='+themeNow() : viewUrl;
}
function openPreviewUrl(name, viewUrl, rawUrl, img, title, direct){
  // 多开分屏（panes.ts）：当前格是多出来的格子、或者第一格正开着浏览器，就开到那边去
  if(!direct&&window.__holaPanes&&window.__holaPanes.take({name,viewUrl,rawUrl,img:!!img,title,frame:frameUrl(name,viewUrl,rawUrl)})) return;
  setWebMode(false);
  $('#spName').textContent=name; $('#spName').title=title||name;
  $('#spDown').href=rawUrl+(rawUrl.includes('?')?'&':'?')+'download'; $('#spOpen').href=viewUrl; { const w=$('#spWith'); if(w) w.hidden=!/^\/files\//.test(rawUrl) }
  const noPdf=/\.pdf$/i.test(name)&&navigator.pdfViewerEnabled===false;
  $('#spImg').hidden=!img; $('#spFrame').hidden=img||noPdf; $('#spMsg').hidden=!noPdf;
  if(img||noPdf){ if(img) $('#spImg').querySelector('img').src=viewUrl; $('#spFrame').src='about:blank' } else $('#spFrame').src=frameUrl(name, viewUrl, rawUrl);
  $('#split').hidden=false; $('#splitGrip').hidden=false;
  if(window.__holaImgNav) window.__holaImgNav.sync($('#spImg'), img?viewUrl:'', img?(it)=>openPreviewUrl(it.name,it.viewUrl,it.rawUrl,true,it.title,true):null);
}
// 换了浅色 / 深色：开着的预览页也跟着换
function previewTheme(){ const f=$('#spFrame'), u=f.getAttribute('src')||''; if(!$('#split').hidden&&/[?&]theme=(dark|light)/.test(u)) f.src=u.replace(/([?&]theme=)(dark|light)/,'$1'+themeNow()) }
function closePreview(){ setWebMode(false); $('#split').hidden=true; $('#splitGrip').hidden=true; $('#spFrame').src='about:blank'; $('#spImg').querySelector('img').removeAttribute('src'); if(window.__holaImgNav) window.__holaImgNav.sync($('#spImg'),'',null) }
$('#spClose').onclick=closePreview;

// ---------- 内置浏览器（只在桌面版里有）：开在右侧分屏里，你和队友都能用
// 真正的网页由桌面版外壳摆在 #spWeb 的位置上，盖在页面上面；所以有弹窗、看大图时要先把它收起来
const BR=window.holaDesktop&&window.holaDesktop.browser||null;
let webOn=false, webHasPage=false, webAsks=0;
function setWebMode(on){ webOn=on; $('#split').classList.toggle('web',on); $('#browserBtn').classList.toggle('on',on); syncWeb() }
function syncWeb(){
  if(window.__holaPanes) window.__holaPanes.syncBounds();   // 多出来的浏览器格子也一起摆
  if(!BR) return;
  const covered=!!document.querySelector('dialog[open]')||$('#lightbox').classList.contains('show');
  const r=webOn&&webHasPage&&!$('#split').hidden&&!covered?$('#spWeb').getBoundingClientRect():null;
  BR.setBounds(r&&r.width>0&&r.height>0?{x:r.left,y:r.top,width:r.width,height:r.height}:null);
}
function openBrowser(){
  if(!BR) return;
  if(window.__holaPanes) window.__holaPanes.beforeBrowser();   // 第一格正看着文件：先把文件挪到旁边一格
  $('#split').hidden=false; $('#splitGrip').hidden=false;
  $('#spFrame').src='about:blank'; $('#spImg').querySelector('img').removeAttribute('src');
  setWebMode(true);
  if(!webHasPage) $('#bUrl').focus();
}
function webState(s){
  if(!s) return;
  // 每个对话各开各的（panes.ts）：这个网页是别的对话里开的，在这个对话里就当作还没打开
  // 外壳 9 起每个对话一间浏览器：别的对话那一间的动静（队友在那边用）这里不用管
  const noted=window.__holaPanes&&window.__holaPanes.note?window.__holaPanes.note(s):false;
  if(noted==='skip') return;
  const foreign=noted===true;
  webHasPage=!!s.url&&s.url!=='about:blank'&&!foreign;
  if(document.activeElement!==$('#bUrl')) $('#bUrl').value=webHasPage?s.url:'';
  $('#bBack').disabled=foreign||!s.canBack; $('#bFwd').disabled=foreign||!s.canForward; $('#bReload').disabled=foreign;
  $('#spBar').classList.toggle('loading',!!s.loading&&!foreign);
  if(foreign){}
  else if(s.error==='blocked') toast('内置浏览器不打开本机地址和本地文件');
  else if(s.error) toast('打不开这个网页');
  if(s.reveal&&!webOn&&(!window.__holaPanes||window.__holaPanes.rooms()||window.__holaPanes.here(((S.browser||{}).driver||{}).conv))) openBrowser(); else syncWeb();
}
// 谁正在用浏览器、谁在等你点头
function renderBrowser(){
  const b=S.browser||{};
  // 每个对话一间浏览器时（外壳 9）：只写当前对话这一间谁正在用，队友在别的对话里用它那一间不算
  const d=window.__holaPanes&&window.__holaPanes.driverNow?window.__holaPanes.driverNow():b.driver;
  $('#bDriver').hidden=!d||!!(window.__holaPanes&&!window.__holaPanes.driverHere());
  if(d) $('#bDriver').textContent=window.HOLA_LANG==='en'?`${d.name} is using it`:`${d.name} 正在用`;
  const asks=b.asks||[];
  if(asks.length>webAsks&&!document.hasFocus()&&window.holaDesktop&&window.holaDesktop.attention) window.holaDesktop.attention();
  webAsks=asks.length;
  setAsks(asks);
  $('#bAsks').innerHTML=asksElsewhere().map(a=>`<div class="bask" data-id="${esc(a.id)}"><div class="bq"><b data-raw>${esc(a.name)}</b> <span>${a.kind==='mcp'?t('想用外部工具'):a.kind==='cli'?t('想用飞书 / 钉钉命令改东西'):t('想在内置浏览器里操作')}</span></div><div class="bd" data-raw>${esc(a.detail)}</div>${a.convTitle?`<div class="bc"><span>来自对话</span> <span data-raw>${esc(a.convTitle)}</span></div>`:''}<div class="bb"><button class="btn pri" data-bans="once">允许</button><div class="m2-swipe" data-btn='[data-bans="once"]'><span class="sh" aria-hidden="true"><span>滑到头允许</span><i style="--n:0"></i><i style="--n:1"></i><i style="--n:2"></i></span><button type="button" class="sk" aria-label="滑到头允许"><svg class="go" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12m-4-4 4 4-4 4"/></svg><svg class="dn" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg></button></div><button class="btn" data-bans="conv">这个对话都允许</button><label class="m2-also"><input type="checkbox" data-alsoconv><span>这个对话里都允许</span></label><button class="btn" data-bans="no">不允许</button></div></div>`).join('');
  $('#bAsks').querySelectorAll('[data-bans]').forEach(btn=>btn.onclick=()=>{ btn.closest('.bask').classList.add('done'); api('browser/answer',{id:btn.closest('.bask').dataset.id,answer:btn.dataset.bans}) });
  // 队友要点网页了：把浏览器打开，让你看到它要点的是哪个网页
  if(asks.some(a=>a.kind!=='mcp'&&a.kind!=='cli'&&(!window.__holaPanes||window.__holaPanes.here(a.conv)))&&!webOn) openBrowser();
}
// 1.2 起直接发送由主脑回答：第一次打开时提示一下新用法
/* 新页面："新的用法"提示条由 React 画 */
// ---------- HolaBot 账号（不登录不能用；登录一次一直保持，直到自己退出）
const LG_ERR={must_agree:'请先勾选同意《用户协议》和《隐私政策》',bad_name:'称呼不能为空',bad_email:'邮箱格式不对',too_soon:'一分钟内只能发一次，稍等再试',too_many:'发得太频繁了，一小时后再试',daily_limit:'今天的验证码发完了，明天再试',mail_failed:'邮件没发出去，稍后再试',code_expired:'验证码过期了，重新发一个',wrong_code:'验证码不对',too_many_attempts:'试错太多次，重新发一个验证码',blocked:'这个账号被停用了',offline:'连不上 HolaBot 服务器，检查一下网络',login_failed:'登录没成功，再试一次'};
const lgSay=(j)=>t(LG_ERR[j.error]||j.error||'出错了');
function renderAccount(a){
  if(a) S.account=a;
  const ac=S.account||{}, need=!!(ac.required&&(!ac.user||lgWelcome));
  const was=$('#loginGate').hidden;
  $('#loginGate').hidden=!need;
  if(need&&was){ lgStep(1); lgMerc() }
  $('#acEmail').textContent=ac.user?ac.user.email:t('还没登录');
  $('#acLogout').hidden=!ac.user; $('#acDelete').disabled=!ac.user;
  if(ac.user&&document.activeElement!==$('#acName')) $('#acName').value=ac.user.name||'';
  if(!$('#setPage').hidden&&setSec==='account') loadDevices();
}
// 第一步：邮箱 → 发验证码；第二步：6 个数字格，输满自动登录；重新发送 60 秒倒计时
let lgTimer=0, lgMercOn=false, lgWelcome=false;
const lgBoxes=()=>[...document.querySelectorAll('#lgOtp input')];
const lgCodeVal=()=>lgBoxes().map(b=>b.value).join('');
function lgStep(n){
  $('#lgStep1').hidden=n!==1; $('#lgStep2').hidden=n!==2; $('#lgStep3').hidden=n!==3; $('#lgErr').textContent='';
  if(n===3){ setTimeout(()=>$('#lgName').focus(),30); return }
  if(n===1) setTimeout(()=>$('#lgEmail').focus(),30); else { lgBoxes().forEach(b=>b.value=''); setTimeout(()=>lgBoxes()[0].focus(),30) }
}
function lgCountdown(){
  clearInterval(lgTimer); let s=60; const a=$('#lgResend');
  const tick=()=>{ if(s<=0){ clearInterval(lgTimer); a.classList.remove('off'); a.textContent=t('重新发送'); return } a.classList.add('off'); a.textContent=s+' '+t('秒后可重新发送'); s-- };
  tick(); lgTimer=setInterval(tick,1000);
}
async function lgSendCode(){
  const email=$('#lgEmail').value.trim(); $('#lgErr').textContent='';
  if(!email){ $('#lgErr').textContent=t('先输入邮箱'); return }
  if(!$('#lgAgree').checked){ $('#lgErr').textContent=t('请先勾选同意《用户协议》和《隐私政策》'); const r=$('#lgAgreeRow'); r.classList.remove('shake'); void r.offsetWidth; r.classList.add('shake'); return }
  $('#lgSend').disabled=true; $('#lgSend').textContent=t('发送中…');
  try{ const j=await api('account/start',{email}); if(j.error){ $('#lgErr').textContent=lgSay(j); if(!$('#lgStep2').hidden) lgStep(1); return }
    $('#lgTo').textContent=email; lgStep(2); lgCountdown();
    if(j.devCode){ lgBoxes().forEach((b,i)=>b.value=j.devCode[i]||''); lgLogin() } }
  finally{ $('#lgSend').disabled=false; $('#lgSend').textContent=t('获取验证码') }
}
async function lgLogin(){
  const code=lgCodeVal(); if(code.length<6||$('#lgGo').disabled) return;
  $('#lgErr').textContent=''; $('#lgGo').disabled=true; $('#lgGo').textContent=t('登录中…');
  try{ const j=await api('account/verify',{email:$('#lgEmail').value.trim(),code,agree:$('#lgAgree').checked});
    if(j.error){ $('#lgErr').textContent=lgSay(j); const o=$('#lgOtp'); o.classList.remove('shake'); void o.offsetWidth; o.classList.add('shake'); lgBoxes().forEach(b=>b.value=''); lgBoxes()[0].focus(); return }
    clearInterval(lgTimer);
    if(j.isNew){ lgWelcome=true; renderAccount({...(S.account||{}),user:j.user}); lgStep(3); return }
    renderAccount({...(S.account||{}),user:j.user}); toast(t('已登录')) }
  finally{ $('#lgGo').disabled=false; $('#lgGo').textContent=t('登录') }
}
// 新用户：填个称呼（也写进"我的资料"，队友会这样称呼你）
async function lgWelcomeDone(skip){
  const name=$('#lgName').value.trim();
  if(!skip&&name){ $('#lgNameGo').disabled=true; try{ await api('account/profile',{name}); if(!(S.profile&&S.profile.callMe)) await api('profile',{profile:{callMe:name}}) } finally{ $('#lgNameGo').disabled=false } }
  lgWelcome=false; renderAccount(); toast(t('欢迎加入 HolaBot'));
}
$('#lgNameGo').onclick=()=>lgWelcomeDone(false);
$('#lgName').onkeydown=e=>{ if(e.key==='Enter') lgWelcomeDone(false) };
$('#lgSkip').onclick=e=>{ e.preventDefault(); lgWelcomeDone(true) };
$('#acNameSave').onclick=async()=>{ const name=$('#acName').value.trim(); if(!name) return; const j=await api('account/profile',{name}); if(j.error) toast(lgSay(j)); else toast(t('已保存')) };
$('#acDelete').onclick=async()=>{
  if(!await ask(t('注销 HolaBot 账号？')+'\n\n'+t('会删除你在云端的账号和所有登录记录，不能恢复；要继续用 HolaBot 得重新注册。这台电脑上的聊天记录和文件不受影响。'),{ok:'注销账号',tone:'warn'})) return;
  const j=await api('account/delete',{}); if(j.error&&j.error!=='login_required'){ toast(lgSay(j)); return } closeSet();
};
$('#lgSend').onclick=lgSendCode;
$('#lgEmail').onkeydown=e=>{ if(e.key==='Enter') lgSendCode() };
$('#lgGo').onclick=lgLogin;
$('#lgBack').onclick=e=>{ e.preventDefault(); clearInterval(lgTimer); lgStep(1) };
$('#lgResend').onclick=e=>{ e.preventDefault(); lgSendCode() };
$('#lgOtp').addEventListener('input',e=>{
  const b=e.target, bs=lgBoxes(), i=bs.indexOf(b); if(i<0) return;
  const d=b.value.replace(/\D/g,'');
  if(d.length>1){ d.slice(0,6-i).split('').forEach((c,k)=>bs[i+k].value=c); bs[Math.min(5,i+d.length-1)].focus() }
  else { b.value=d; if(d&&i<5) bs[i+1].focus() }
  if(lgCodeVal().length===6) lgLogin();
});
$('#lgOtp').addEventListener('keydown',e=>{
  const bs=lgBoxes(), i=bs.indexOf(e.target); if(i<0) return;
  if(e.key==='Backspace'&&!e.target.value&&i>0){ bs[i-1].focus(); bs[i-1].value=''; e.preventDefault() }
  else if(e.key==='ArrowLeft'&&i>0) bs[i-1].focus();
  else if(e.key==='ArrowRight'&&i<5) bs[i+1].focus();
  else if(e.key==='Enter') lgLogin();
});
$('#lgOtp').addEventListener('paste',e=>{
  const d=(e.clipboardData.getData('text')||'').replace(/\D/g,'').slice(0,6); if(!d) return;
  e.preventDefault(); lgBoxes().forEach((b,k)=>b.value=d[k]||''); lgBoxes()[Math.min(5,d.length-1)].focus(); if(d.length===6) lgLogin();
});
function lgMerc(){ if(lgMercOn||!window.Merc||!Merc.avatar) return; lgMercOn=true; Merc.avatar($('#lgMerc'),{trio:true}) }
$('#acLogout').onclick=async()=>{
  if(!await ask(t('退出登录？')+'\n\n'+t('退出后要重新登录才能继续用 HolaBot。'),{ok:'退出登录',tone:'warn'})) return;
  await api('account/logout',{}); closeSet();
};
async function loadDevices(){
  const box=$('#acDevices'); if(!(S.account&&S.account.user)){ box.innerHTML=''; return }
  box.innerHTML='<span class="muted">'+t('读取中…')+'</span>';
  let j={}; try{ j=await (await fetch('/api/account/devices')).json() }catch(_){}
  if(!j.devices){ box.innerHTML='<span class="muted">'+esc(lgSay(j))+'</span>'; return }
  box.innerHTML=j.devices.map(d=>'<div class="dv"><b data-raw>'+esc(d.device||'?')+'</b>'+(d.current?'<em class="chip">这台电脑</em>':'')+'<span class="tm">'+(d.kind==='web'?t('网页'):t('客户端'))+' · '+t('最近')+' '+esc(new Date(d.last_seen).toLocaleString(EN_UI()?'en-US':'zh-CN',{hour12:false}))+'</span><span class="sp"></span>'+(d.current?'':'<button type="button" class="btn small" data-kick="'+esc(d.id)+'">踢下线</button>')+'</div>').join('');
}
$('#acDevices').onclick=async e=>{ const b=e.target.closest('[data-kick]'); if(!b) return; await api('account/revoke',{id:b.dataset.kick}); loadDevices() };

// ---------- 更新记录：老板在 HolaBot 云端后台写的更新说明。设置 → 通用里列最近几版；更新后第一次打开弹一次"这次更新了什么"
let relNotes=null;
async function loadRelNotes(){ try{ relNotes=(await (await fetch('/api/cloud/versions')).json()).versions||[] }catch(_){ relNotes=[] } renderRelNotes(); return relNotes }
function renderRelNotes(){
  const list=relNotes||[], cur=(S.build&&S.build.version)||'';
  $('#sNotesField').hidden=!list.length; if(!list.length) return;
  $('#sNotes').innerHTML=list.slice(0,5).map(v=>'<div class="rn"><div class="rnh"><b data-raw>v'+esc(v.version)+'</b>'+(v.version===cur?'<em class="chip">正在用</em>':'')+'<span class="tm">'+(v.published_at?new Date(v.published_at).toLocaleDateString(EN_UI()?'en-US':'zh-CN'):'')+'</span></div><div class="rnb" data-raw>'+esc(v.notes||'')+'</div></div>').join('');
}
async function whatsNew(){
  const cur=(S.build&&S.build.version)||'', last=store.get('hola.lastVersion');
  if(!cur) return; store.set('hola.lastVersion',cur);
  if(!last||last===cur) return;
  const v=(await loadRelNotes()).find(x=>x.version===cur);
  if(v&&v.notes) ask(t('已更新到')+' v'+cur+'\n\n'+v.notes,{ok:'知道了',cancel:null});
}
/* 新页面："新的用法"提示条由 React 画 */
if(BR){
  $('#browserBtn').hidden=false; $('#sBrowserField').hidden=false;
  $('#browserBtn').onclick=()=>webOn&&!$('#split').hidden?closePreview():openBrowser();
  $('#bClose').onclick=closePreview;
  const mine=()=>{ if(window.__holaPanes&&window.__holaPanes.claim) window.__holaPanes.claim() };   // 老板自己开的网页归当前对话
  $('#bBack').onclick=()=>{ mine(); BR.back().then(webState) };
  $('#bFwd').onclick=()=>{ mine(); BR.forward().then(webState) };
  $('#bReload').onclick=()=>{ mine(); BR.reload().then(webState) };
  $('#bUrl').onkeydown=e=>{ if(e.key==='Enter'&&e.target.value.trim()){ e.preventDefault(); mine(); BR.open(e.target.value.trim()).then(webState); e.target.blur() } };
  $('#bUrl').onfocus=e=>e.target.select();
  BR.onState(webState);
  BR.state().then(webState);
  new ResizeObserver(syncWeb).observe($('#spWeb'));
  addEventListener('resize',syncWeb);
  new MutationObserver(syncWeb).observe($('#lightbox'),{attributes:true,attributeFilter:['class']});
}
// AI 回复里的文件链接：能预览的在右边打开，文件夹在资源管理器里打开，其他的直接下载
function openFileLink(rel){
  if(/\/$/.test(rel)||!/\.[A-Za-z0-9]{1,8}$/.test(rel)) return api('open',{conv:S.cur,file:rel.replace(/\/$/,'')});
  if(PREVIEW_RE.test(rel)||IMG_RE.test(rel)) return openPreview(rel);
  location.href=fileUrl(rel,true);
}
// 5.1.12 #dirBtn 改成这个对话的文件面板（Chat.tsx FilesPanel），面板里的「更换」才打开这个窗口
async function changeFolder(){ await ensureConv(); openFolderDlg() }
// ---------- 这个对话的工作文件夹（3.2）：默认在 Hola 的工作区里；可以换成自己电脑上的任意文件夹，队友就在那里干活
function openFolderDlg(){
  const c=S.conv||{}, d=$('#folderDlg');
  $('#fdNow').textContent=c.folder||t('Hola 默认的位置（文档\\Hola 里这个对话的文件夹）');
  $('#fdNote').textContent=c.folder?t('用的是你自己的文件夹'):'';
  $('#fdPath').value=c.folder||''; $('#fdRes').textContent=''; $('#fdRes').className='testres';
  $('#fdReset').hidden=!c.folder;
  const pick=window.holaDesktop&&window.holaDesktop.pickFolder;
  $('#fdPick').hidden=!pick;
  d.showModal();
  if(pick&&!c.folder) setTimeout(()=>$('#fdPick').focus(),50); else $('#fdPath').focus();
}
$('#fdOpen').onclick=()=>api('open',{conv:S.cur});
$('#fdCancel').onclick=()=>$('#folderDlg').close();
$('#fdPick').onclick=async()=>{ const p=await window.holaDesktop.pickFolder($('#fdPath').value||''); if(p){ $('#fdPath').value=p; $('#fdSave').focus() } };
async function setFolder(folder){
  const res=$('#fdRes'); res.className='testres'; res.textContent='';
  const j=await api('conv/folder',{conv:S.cur,folder});
  if(j.error){ res.className='testres bad'; res.textContent=j.error; return }
  if(S.conv) S.conv.folder=j.folder;
  $('#folderDlg').close();
  toast(j.folder?t('队友会在这个文件夹里干活：')+j.folder:t('已改回 Hola 默认的位置'));
  renderFolderTag(); renderUnder();
}
$('#fdSave').onclick=()=>{ const v=$('#fdPath').value.trim(); if(!v){ $('#fdRes').className='testres bad'; $('#fdRes').textContent=t('请先选一个文件夹'); return } setFolder(v) };
$('#fdReset').onclick=()=>setFolder('');
$('#fdPath').addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); $('#fdSave').click() } });
function dragGrip(grip,onMove,onEnd){
  grip.addEventListener('pointerdown',e=>{
    e.preventDefault(); grip.setPointerCapture(e.pointerId); grip.classList.add('drag'); document.body.classList.add('dragging');
    const mv=ev=>onMove(ev.clientX);
    const up=()=>{ grip.removeEventListener('pointermove',mv); grip.removeEventListener('pointerup',up); grip.removeEventListener('pointercancel',up); grip.classList.remove('drag'); document.body.classList.remove('dragging'); onEnd() };
    grip.addEventListener('pointermove',mv); grip.addEventListener('pointerup',up); grip.addEventListener('pointercancel',up);
  });
}
const rootStyle=document.documentElement.style;
let sideW=+store.get('hola.sideW')||0, splitW=+store.get('hola.splitW')||0;
const setSideW=px=>{ sideW=Math.round(Math.max(200,Math.min(440,px))); rootStyle.setProperty('--side-w',sideW+'px') };
// 预览栏最宽到聊天区还剩 380px 为止
const setSplitW=px=>{ const side=document.body.classList.contains('side-off')?0:$('#side').offsetWidth; splitW=Math.round(Math.max(300,Math.min(innerWidth-side-380,px))); ($('#splitDock')||$('#split')).style.width=splitW+'px' };
if(sideW) setSideW(sideW);
if(splitW) setSplitW(splitW);
// 5.9.0 右边面板的进场动画做完后，再对一遍内置浏览器的位置
document.addEventListener('animationend',e=>{ const t=e.target; if(t&&t.closest&&t.closest('.splitdock')&&typeof syncWeb==='function') syncWeb() });
// 5.9.0 窗口变小（从外接屏拖回来、退出全屏）以后重新卡一遍宽度：以前只在启动和拖分隔线时卡，
// 大窗口里拖宽过的预览栏在小窗口里还是那么宽，把聊天区挤成一条缝、压到侧栏边上（老板 2026-11-24 截图）。记下的宽度不改，窗口变回大的还是原来那么宽。
{ let rz=0; addEventListener('resize',()=>{ cancelAnimationFrame(rz); rz=requestAnimationFrame(()=>{ if(!splitW) return; const want=+store.get('hola.splitW')||splitW; setSplitW(want); if(typeof syncWeb==='function') syncWeb() }) }) }
dragGrip($('#sideGrip'),x=>setSideW(x),()=>store.set('hola.sideW',sideW));
dragGrip($('#splitGrip'),x=>setSplitW(innerWidth-x),()=>store.set('hola.splitW',splitW));
$('#sideGrip').ondblclick=()=>{ rootStyle.removeProperty('--side-w'); sideW=0; store.set('hola.sideW','') };
$('#splitGrip').ondblclick=()=>{ ($('#splitDock')||$('#split')).style.width=''; splitW=0; store.set('hola.splitW','') };
$('#memBtn').onclick=async()=>{
  const d=$('#drawer'); const show=!d.classList.contains('show');
  if(show&&!S.cur){toast('先开始一个对话');return}
  d.classList.toggle('show',show); $('#memBtn').classList.toggle('on',show);
  if(show){const r=await fetch('/api/conv/'+S.cur);const c=await r.json();$('#memText').value=c.memory||'';$('#memSaved').textContent='';showRules(c);showDest(c);S.conv.ruleHints=c.ruleHints||[];renderHints()}
};
$('#memClose').onclick=()=>{$('#drawer').classList.remove('show');$('#memBtn').classList.remove('on')};
// 定期体检的结果（每 6 小时一次）
function healthLine(h){ const ago=Math.max(1,Math.round((Date.now()-h.at)/3600e3)); return `<p class="card ${h.ok?'':'bad'}">${h.ok?`体检正常，响应 ${(h.ms/1000).toFixed(1)} 秒`:'体检没通过：<span data-raw>'+esc(h.note||'')+'</span>'}（${ago} 小时内）</p>` }
// 设置里的本机经验：候选的可以加入或不用，加入过的可以移除
async function renderEnvNotes(){
  const j=await (await fetch('/api/envnotes')).json().catch(()=>({notes:[]})); const ns=j.notes||[];
  $('#sEnvField').hidden=!ns.length;
  $('#sEnvNotes').innerHTML=ns.map(n=>`<div class="envnote"><span data-raw>${esc(n.text)}</span>${n.status==='on'?`<em>已加入</em><button type="button" class="btn" data-env="${esc(n.sig)}" data-st="off">移除</button>`:`<em>碰到 ${n.count} 次</em><button type="button" class="btn pri" data-env="${esc(n.sig)}" data-st="on">加入</button><button type="button" class="btn" data-env="${esc(n.sig)}" data-st="off">不用</button>`}</div>`).join('');
  $('#sEnvNotes').querySelectorAll('[data-env]').forEach(b=>b.onclick=async()=>{ const r=await api('envnotes',{sig:b.dataset.env,status:b.dataset.st}); if(r.error) toast(r.error); renderEnvNotes() });
}
// 规矩候选：记忆整理员从对话里发现的、老板说过"以后都这样"的要求；点"加入"才进规矩墙
function renderHints(){
  const hs=(S.conv&&S.conv.ruleHints)||[], el=$('#ruleHints');
  $('#memBtn').classList.toggle('hint',hs.length>0);
  el.hidden=!hs.length;
  el.innerHTML=hs.length?`<b>建议加进规矩墙</b><small>队友从对话里发现你说过"以后都这样"的要求：</small>`+hs.map((h,i)=>`<div class="hint"><span data-raw>${esc(h.text)}</span><button class="btn pri" data-hint="${i}" data-add="1">加入</button><button class="btn" data-hint="${i}">不用</button></div>`).join(''):'';
  el.querySelectorAll('[data-hint]').forEach(b=>b.onclick=async()=>{
    const h=hs[+b.dataset.hint]; if(!h) return;
    const j=await api('rules/hint',{conv:S.cur,text:h.text,add:!!b.dataset.add}); if(j.error){ toast(j.error); return }
    S.conv.ruleHints=j.hints; S.conv.rules=j.rules; showRules(S.conv); renderHints();
    if(b.dataset.add) $('#rulesSaved').textContent='已加进规矩墙，下一轮起所有队友都会照着做';
  });
}
// 数据去向：这个对话的内容发给过哪些服务商（命令行队友能直接读对话文件夹）
function showDest(c){
  const ps=c.providers||[]; $('#memDest').hidden=!ps.length;
  $('#memDest').innerHTML=ps.length?`<b>数据去向</b> 这个对话的聊天和文件发给过：<span data-raw>${ps.map(p=>esc(p.name+'（'+p.provider+'）')).join('、')}</span>。命令行队友能直接读对话文件夹里的所有文件；只有 API 队友是由 Hola 决定给它看什么。`:'';
}
// 规矩墙：老板亲手整理的（可改），和自动收进来的较早的老板原话（只读，最近 50 条以外的）
function showRules(c){
  $('#rulesText').value=(c.rules||[]).map(r=>r.text||r).join('\n'); $('#rulesSaved').textContent='';
  const vis=(c.messages||[]).filter(m=>(m.text||(m.attachments||[]).length)&&m.status!=='running'&&!['memory','skill','describe'].includes(m.reason));
  const first=vis.find(m=>m.from==='boss');
  const older=vis.length>50?vis.slice(0,-50).filter(m=>m.from==='boss'&&m!==first&&(m.text||'').trim()):[];
  $('#rulesAuto').hidden=!older.length;
  $('#rulesAutoList').innerHTML=older.map(m=>`<div class="rauto">${esc(m.text.length>300?m.text.slice(0,300)+'…':m.text)}</div>`).join('');
}
$('#rulesSave').onclick=async()=>{ const rules=$('#rulesText').value.split('\n').map(x=>x.trim()).filter(Boolean); const j=await api('rules',{conv:S.cur,rules}); $('#rulesText').value=(j.rules||[]).map(r=>r.text).join('\n'); $('#rulesSaved').textContent='已保存，下一轮起所有队友都会照着做' };
$('#memReload').onclick=async()=>{const r=await fetch('/api/conv/'+S.cur);$('#memText').value=(await r.json()).memory||'';$('#memSaved').textContent='已读取最新内容'};
$('#memSave').onclick=async()=>{await api('memory',{conv:S.cur,text:$('#memText').value});$('#memSaved').textContent='已保存'};

const DESKTOP = window.holaDesktop || null;
if (DESKTOP) document.body.classList.add('desktop', 'os-' + DESKTOP.platform);
// 新版本准备好了：用 Hola 自己的弹窗问老板（外壳 2.0 起；老外壳没有 onUpdate，照旧弹系统窗口）
if (DESKTOP && DESKTOP.onUpdate) {
  DESKTOP.onUpdate(async (u) => {
    const ready = u.status === 'ready', v = String(u.version || '');
    const ok = await ask(ready ? `Hola ${v} 已经准备好\n\n新版本已下载并通过官方签名核对，重启 Hola 后生效。正在干的活会被叫停。`
      : `Hola ${v} 发布了\n\n这次更新需要下载新的安装包。点"去下载"会打开下载页，安装新版本时你的对话和设置都会保留。`, { ok: ready ? '立即重启' : '去下载', cancel: '稍后', tone: 'update' });
    DESKTOP.updateAnswer(ok ? (ready ? 'restart' : 'download') : 'later');
  });
  DESKTOP.ui({ updates: true });
}
function syncTitleBar(){
  if(!DESKTOP||!DESKTOP.setTitleBarColors) return;
  const hex=(c)=>'#'+(c.match(/\d+/g)||[]).slice(0,3).map(n=>(+n).toString(16).padStart(2,'0')).join('');
  // 右上角的窗口按钮在最上面那条标题栏里，那条和背景一个颜色（--wallTop）
  const cs=getComputedStyle(document.documentElement), v=(k)=>{ const x=cs.getPropertyValue(k).trim(); return /^#[0-9a-f]{6}$/i.test(x)?x.toLowerCase():hex(x) };
  DESKTOP.setTitleBarColors(v('--wallTop'), v('--ink2'));
}
syncTitleBar();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', ()=>{ syncTitleBar(); if(window.Merc) Merc.redraw() });
new MutationObserver(syncTitleBar).observe($('#split'), { attributes: true, attributeFilter: ['hidden'] });
// 弹窗打开时整页都不当作拖动区域（不然点到标题栏那一条会变成拖窗口）
new MutationObserver(()=>{ document.body.classList.toggle('no-drag', !!document.querySelector('dialog[open]:not(#setBody > dialog)')); if(typeof syncWeb==='function') syncWeb() }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });

// settings
$('#openSettings').onclick=()=>{
  const s=S.settings;
  $('#sConcl').innerHTML=S.members.filter(m=>m.enabled).map(m=>`<option value="${m.id}">${esc(m.name)}</option>`).join('');
  $('#sConcl').value=s.conclusionBy||'claude'; $('#sPolicy').value=s.policy||'auto';
  $('#sRounds').value=s.maxDiscussRounds??3;
  // 花费上限和今天已经花了多少
  $('#sBudgetConv').value=(s.budget||{}).perConv||0; $('#sBudgetDay').value=(s.budget||{}).perDay||0;
  fetch('/api/spend'+(S.cur?'?conv='+encodeURIComponent(S.cur):'')).then(r=>r.json()).then(j=>{ $('#sSpent').textContent=` ${EN_UI()?'Today':'今天已花'} ¥${(j.today||0).toFixed(2)}${j.conv!=null?` · ${EN_UI()?'this chat':'这个对话'} ¥${(j.conv||0).toFixed(2)}`:''}` }).catch(()=>{});
  $('#sLang').value=window.HOLA_LANG;
  $('#sMem').checked=s.autoMemory!==false; $('#sProc').checked=!!s.showProcess; $('#sBrowserAsk').checked=s.browserAsk!==false; $('#sPlanConfirm').checked=s.planConfirm!==false; if($('#sWorkMode')) $('#sWorkMode').value=s.workMode==='confirm'?'confirm':'do';
  $('#sHops').value=s.maxAutoTurns??10;
  $('#settings').showModal();
  openUpdField();
  renderEnvNotes();
  $('#sRecommend').onclick=async()=>{
    const rec=await (await fetch('/api/team/recommend')).json(); if(rec.error){ toast(rec.error); return }
    if(!await ask('推荐的团队配置\n\n'+rec.lines.join('\n'),{ok:'套用',cancel:'先不用'})) return;
    const j=await api('team/apply',{}); if(j.error){ toast(j.error); return }
    $('#sConcl').value=j.conclusionBy; $('#sPolicy').value=j.policy; toast('已按推荐配置好团队');
  };
};
$('#sCancel').onclick=()=>$('#settings').close();
// 设置页里改了就存（不用再点保存）；语言要刷新页面
async function saveSettings(){
  await api('settings',{maxDiscussRounds:+$('#sRounds').value,conclusionBy:$('#sConcl').value,policy:$('#sPolicy').value,autoMemory:$('#sMem').checked,showProcess:$('#sProc').checked,browserAsk:$('#sBrowserAsk').checked,planConfirm:$('#sPlanConfirm').checked,workMode:($('#sWorkMode')||{}).value||'do',maxAutoTurns:+$('#sHops').value,budget:{perConv:+$('#sBudgetConv').value||0,perDay:+$('#sBudgetDay').value||0}});
  const lang=$('#sLang').value;
  if(lang!==window.HOLA_LANG){ await api('settings',{uiLang:lang}); window.setHolaLang(lang); setTimeout(()=>location.reload(),300); }
}
$('#sSave').onclick=async()=>{ await saveSettings(); $('#settings').close(); toast('设置已保存') };
let setSaveT=0;
$('#settings').addEventListener('change',e=>{
  if(!e.target.id||!/^s[A-Z]/.test(e.target.id)) return;
  clearTimeout(setSaveT); setSaveT=setTimeout(()=>saveSettings().then(()=>toast('已保存')).catch(()=>toast('保存失败')),250);
});
$('#recheck').onclick=()=>{api('recheck');toast('正在重新检查队友')};
$('#quitApp').onclick=async()=>{ if(!await ask('退出 Hola？\n\n正在进行的工作会被叫停。下次双击桌面图标即可重新打开。',{ok:'退出',tone:'warn'}))return; await api('quit'); document.body.innerHTML='<div style="margin:auto;text-align:center;color:#888;font-size:15px">Hola 已退出，可以关掉这个窗口了。</div>' };

// ---------- 设置页（3.1）：设置、队友、技能库、我的资料从弹窗搬进一个独立页面，左边分类、右边内容。
// 原来的 dialog 元素留着（不模态地 show），打开它们的老代码照旧调用 showModal / close / .open
const PAGE_DLG={ai:'settings',account:'settings',general:'settings',team:'teamDlg',work:'settings',connect:'settings',spend:'settings',skills:'skillsDlg',profile:'profileDlg'};
const PAGE_IDS=['settings','teamDlg','skillsDlg','profileDlg'];
const dlgShow=HTMLDialogElement.prototype.show, dlgClose=HTMLDialogElement.prototype.close;
let setSec='general';
PAGE_IDS.forEach(id=>{
  const d=$('#'+id); $('#setBody').appendChild(d);
  d.showModal=function(){ showSet(id==='settings'?setSec:Object.keys(PAGE_DLG).find(k=>PAGE_DLG[k]===id)) };
  d.close=function(){ closeSet() };
});
// 离开一个分类（换分类、回到对话、按 Esc）时把没存的改动存掉：数字框按 Esc 不会触发 change，我的资料要点"保存"才存
function flushSet(next){
  const a=document.activeElement; if(a&&a.closest&&a.closest('#setBody')) a.blur();
  if(setSaveT){ clearTimeout(setSaveT); setSaveT=0; saveSettings().catch(()=>{}) }
  if(pfDirty&&$('#profileDlg').open&&next!=='profile') $('#pfSave').onclick();
}
function showSet(sec){
  flushSet(sec);
  setSec=sec; const id=PAGE_DLG[sec];
  PAGE_IDS.forEach(x=>{ const d=$('#'+x); if(x===id){ if(!d.open) dlgShow.call(d) } else if(d.open) dlgClose.call(d) });
  // 5.2.4 dialog.show() 会把焦点放到第一个能按的东西上，常常是标题旁的 ⓘ，平白多一圈焦点框：拿掉
  { const a=document.activeElement; if(a&&a.closest&&a.closest('#setBody')&&a.closest('.tipi,h3')) a.blur() }
  if(id==='settings') $('#settings').dataset.sec=sec;
  const navKey=sec==='ai'?'team':sec;
  document.querySelectorAll('#setNav [data-go]').forEach(b=>b.classList.toggle('on',b.dataset.go===navKey));
  document.querySelectorAll('[data-teamsub]').forEach(b=>b.classList.toggle('on',b.dataset.teamsub===sec));
  if(sec==='account') loadDevices();
  const was=!$('#setPage').hidden;
  $('#setPage').hidden=false; document.body.classList.add('view-set');
  if(!was||$('#setBody').dataset.sec!==sec) $('#setBody').scrollTop=0;
  $('#setBody').dataset.sec=sec;
  document.querySelectorAll('.dock .ibtn').forEach(b=>b.classList.toggle('on',(b.id==='openSettings'&&id==='settings')||(b.id==='openTeam'&&sec==='team')||(b.id==='openProfile'&&sec==='profile')));
  if(sec==='connect') loadMcp();
  if(typeof syncWeb==='function') syncWeb();
}
function closeSet(){
  flushSet();
  PAGE_IDS.forEach(x=>{ const d=$('#'+x); if(d.open) dlgClose.call(d) });
  $('#setPage').hidden=true; document.body.classList.remove('view-set');
  // 5.9.0 从设置回到聊天：聊天记录淡入（和换对话一样），不再一帧切回来
  { const f=$('#feed'); if(f){ f.classList.remove('swap'); void f.offsetWidth; f.classList.add('swap') } }
  document.querySelectorAll('.dock .ibtn').forEach(b=>b.classList.remove('on'));
  if(typeof syncWeb==='function') syncWeb();
}
function goSet(sec){
  if(sec==='spend') sec='general';
  if(PAGE_DLG[sec]==='settings'){ if($('#settings').open) showSet(sec); else { setSec=sec; $('#openSettings').onclick() } }
  else if(sec==='team') openTeam(); else if(sec==='skills') openSkills(); else openProfile();
}
document.querySelectorAll('#setNav [data-go]').forEach(b=>b.onclick=()=>goSet(b.dataset.go));
$('#setBack').onclick=closeSet;
$('#setDone').onclick=closeSet;
// 左下角的齿轮总是从"通用"开始（分类之间切换走 goSet）
$('#openSettings').addEventListener('click',()=>{ setSec='general'; if(!relNotes) loadRelNotes() },true);
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&!$('#setPage').hidden&&!document.querySelector('dialog[open]:not(#setBody > dialog)')) closeSet() });

// ---------- 连接：外部工具（MCP）
let mcpEditing=null;
async function loadMcp(){ try{ S.mcp=await (await fetch('/api/mcp')).json() }catch(_){ S.mcp={servers:[],presets:[]} } try{ S.officeCli=await (await fetch('/api/office-cli')).json() }catch(_){} renderMcp(); api('office-cli',{action:'refresh'}) }
const ASK_LABEL={write:'会改动的先问我',always:'每次都问我',never:'不问'};
// 应用的 logo（public/apps 里）；没有的用名字第一个字
const appLogo=(logo,name,px)=>logo?`<img class="alogo" src="/apps/${esc(logo)}.png" alt="" style="--s:${px}px">`:`<span class="alogo txt" style="--s:${px}px" data-raw>${esc(String(name||'M').replace(/^[（(]/,'').slice(0,1))}</span>`;
// 飞书 CLI / 钉钉 dws：不是 MCP，单独一块（装、登录、状态都在 #mcpForm 里）
let cliOpen='', cliSeen='';
const cliTools=()=>{ const o=S.officeCli||{}; return o.on?(o.tools||[]):[] };
const cliById=id=>cliTools().find(x=>x.id===id);
const cliWho=x=>[x.org,x.user].filter(Boolean).join(' · ');
const cliTag=x=>x.signedIn?t('已登录'):x.installed?t('已安装，未登录'):t('官方 CLI');
const cliState=x=>x.busy==='install'?t('正在安装…'):x.busy==='login'?t('正在登录…'):x.busy==='skills'?t('正在更新技能…'):x.busy==='logout'?t('正在退出…'):x.signedIn?(cliWho(x)||t('已登录')):x.installed?(x.unknown?t('登录状态看不清，点"管理"重新登录'):t('已安装，未登录')):t('没装');
function cliForm(id){
  const x=cliById(id); if(!x) return;
  cliOpen=id; mcpEditing=null;
  const busy=!!x.busy;
  const step=x.busy==='login'?(x.stage==='app'?t('第 1 步：在网页上建一个飞书应用（点一下就好）'):x.id==='lark'?t('第 2 步：授权 Hola 用你的身份操作飞书'):t('选你的组织并授权')):'';
  const link=x.url?`<a class="btn pri" href="${esc(x.url)}" target="_blank" rel="noopener">${t('打开授权页面')} ↗</a>`:'';
  const code=x.code?`<div class="help">${t('页面上要填的代码：')}<b data-raw>${esc(x.code)}</b></div>`:'';
  $('#mcpForm').innerHTML=`<div class="mfhead">${appLogo(x.logo,x.name,32)}<b data-raw>${esc(x.name)}</b>${x.version?`<span class="st" data-raw>v${esc(x.version)}</span>`:''}<span class="sp"></span><a class="btn small" href="${esc(x.link)}" target="_blank" rel="noopener">${t('说明文档')}</a>${x.admin?`<a class="btn small" href="${esc(x.admin)}" target="_blank" rel="noopener">${t('管理员开通')} ↗</a>`:''}</div>
    <div class="help" data-raw>${esc(x.help)}</div>
    <div class="cliline"><span>${t('状态')}</span><b data-raw>${esc(cliState(x))}</b></div>
    ${x.busy==='install'&&x.log?`<div class="help" data-raw>${esc(x.log)}</div>`:''}
    ${step?`<div class="help">${esc(step)}</div>`:''}${code}
    ${x.signedIn?`<div class="cliline"><span>${t('官方技能')}</span><b>${x.skills}</b><button type="button" class="btn small" data-cli="skills" ${busy?'disabled':''}>${t('更新技能')}</button></div>
    <label class="cliline"><span>${t('让队友用')}</span><input type="checkbox" id="cliOn" ${x.enabled?'checked':''}><em>${t('要打开"完全权限"的队友才能用')}</em></label>`:''}
    ${x.note?`<div class="help" data-raw>${esc(x.note)}</div>`:''}
    ${x.error?`<div class="testres bad" data-raw>${esc(x.error)}</div>`:''}
    <div class="mfbtns">${link}${x.busy==='install'||x.busy==='login'?`<button type="button" class="btn" data-cli="cancel">${t('取消')}</button>`:!x.installed?`<button type="button" class="btn pri" data-cli="install">${t('安装')}</button>`:x.signedIn?`<button type="button" class="btn" data-cli="login" ${busy?'disabled':''}>${t('重新授权')}</button><button type="button" class="btn danger" data-cli="logout" ${busy?'disabled':''}>${t('退出登录')}</button>`:`<button type="button" class="btn pri" data-cli="login" ${busy?'disabled':''}>${t('登录')}</button>`}<span class="sp"></span><button type="button" class="btn" id="cliClose">${t('收起')}</button></div>`;
  $('#mcpForm').hidden=false;
  // 拿到授权网址就打开一次（系统浏览器）
  if(x.url&&x.url!==cliSeen){ cliSeen=x.url; window.open(x.url,'_blank','noopener') }
  $('#mcpForm').querySelectorAll('[data-cli]').forEach(b=>b.onclick=async()=>{
    const action=b.dataset.cli;
    if(action==='logout'&&!await ask(t('退出登录？')+'\n\n'+t('队友就不能再用它了，之后可以重新登录。'),{ok:'退出登录',tone:'warn'})) return;
    await api('office-cli',{action,id});
  });
  const on=$('#cliOn'); if(on) on.onchange=()=>api('office-cli',{action:'toggle',id,on:on.checked});
  $('#cliClose').onclick=()=>{ cliOpen=''; $('#mcpForm').hidden=true };
}
function cliAlert(a){ try{ if(window.Notification&&Notification.permission==='granted'){ const n=new Notification(a.title,{body:a.text||''}); n.onclick=()=>window.focus() } else if(window.holaDesktop&&window.holaDesktop.attention) window.holaDesktop.attention() }catch(_){} toast(a.title) }
$('#mcpList').addEventListener('change',e=>{ const c=e.target.closest('[data-clisw]'); if(!c) return; const id=c.closest('[data-cliacc]').dataset.cliacc, k=c.dataset.clisw; if(k==='alerts'&&c.checked&&window.Notification&&Notification.permission==='default') Notification.requestPermission(); api('office-cli',{action:'set',id,[k]:c.checked}) });
function cliRefresh(){ if($('#skillPacks')) renderPacks(); if(!$('#settings').open||setSec!=='connect') return; renderMcp(); if(cliOpen) cliForm(cliOpen) }
let mkCat='';
function renderMarket(){
  const m=S.mcp||{presets:[],cats:[]}, q=($('#mkSearch').value||'').trim().toLowerCase();
  $('#mkCats').innerHTML=[['',t('全部')],...(m.cats||[])].map(([k,v])=>`<button type="button" class="mkcat${k===mkCat?' on':''}" data-cat="${esc(k)}">${esc(v)}</button>`).join('');
  const list=(m.presets||[]).filter(p=>(!mkCat||p.cat===mkCat)&&(!q||(p.name+' '+(p.desc||'')+' '+p.key).toLowerCase().includes(q)));
  const clis=cliTools().filter(p=>(!mkCat||mkCat==='office')&&(!q||(p.name+' '+p.desc+' '+p.cmd+' cli').toLowerCase().includes(q)));
  $('#mkGrid').innerHTML=clis.map(p=>`<button type="button" class="mkcard" data-clicard="${esc(p.id)}">${appLogo(p.logo,p.name,36)}<span class="mkt1"><b data-raw>${esc(p.name)}</b><span data-raw>${esc(p.desc)}</span></span><em class="mktag">${esc(cliTag(p))}</em></button>`).join('')+(list.length?list.map(p=>`<button type="button" class="mkcard" data-key="${esc(p.key)}">${appLogo(p.logo,p.name,36)}<span class="mkt1"><b data-raw>${esc(p.name)}</b><span data-raw>${esc(p.desc||'')}</span></span>${p.expires?`<em class="mktag">${esc(t('授权 '+p.expires+' 天'))}</em>`:p.kind==='stdio'?`<em class="mktag">${t('要 Node.js')}</em>`:''}</button>`).join(''):clis.length?'':`<div class="mcpempty">${t('没找到。可以选"自己填"里的远程网址或本机命令。')}</div>`);
}
$('#mcpAdd').onclick=()=>{ $('#mcpForm').hidden=true; renderMarket(); $('#mcpMarket').scrollIntoView({block:'start',behavior:'smooth'}); $('#mkSearch').focus({preventScroll:true}) };
$('#mkSearch').oninput=renderMarket;
$('#mkCats').onclick=e=>{ const b=e.target.closest('[data-cat]'); if(!b) return; mkCat=b.dataset.cat; renderMarket() };
$('#mkGrid').onclick=e=>{ const cc=e.target.closest('[data-clicard]'); if(cc){ cliForm(cc.dataset.clicard); $('#mcpForm').scrollIntoView({block:'start',behavior:'smooth'}); return } cliOpen=''; const b=e.target.closest('[data-key]'); if(!b) return; const p=((S.mcp||{}).presets||[]).find(x=>x.key===b.dataset.key); if(!p) return; mcpForm(null,p); $('#mcpForm').scrollIntoView({block:'start',behavior:'smooth'}) };
function daysLeft(at){ return Math.max(0,Math.ceil((at-Date.now())/864e5)) }
function renderMcp(){
  const m=S.mcp||{servers:[],presets:[]};
  renderMarket();
  const brains=S.members.filter(x=>x.enabled);
  const cliRows=cliTools().filter(x=>x.installed).map(x=>x.signedIn&&!x.busy?`<div class="mcpitem cliacc" data-cliacc="${esc(x.id)}"><div class="mh">${appLogo(x.logo,x.name,32)}<b data-raw>${esc(x.account)}</b><span class="st" data-raw>${esc(cliWho(x))}</span><span class="clitag">${x.write?t('可以改动'):t('信息读取')}</span><span class="sp"></span><button type="button" class="btn" data-clido="logout">${t('退出登录')}</button><button type="button" class="btn" data-clido="refresh">${t('刷新')}</button><button type="button" class="btn" data-clido="manage">${t('管理')}</button></div><div class="clides">${x.write?t('队友可以用你的身份查看和改动；改文档之前 Hola 会先问你，发给别人的消息每条都问。'):t('队友可以用你的身份只读查询通讯录、日程、待办、审批、文档等；不会发消息或改动任何数据。')}</div><label class="clisw"><input type="checkbox" data-clisw="write" ${x.write?'checked':''}><span>${t('允许改动：发消息、改文档，动手前先问我')}</span></label>${x.alertsOk?`<label class="clisw"><input type="checkbox" data-clisw="alerts" ${x.alerts?'checked':''}><span>${t('实时提醒：有人 @ 我、新的待审批、指派给我的待办，弹系统通知，队友也能看到')}</span></label>${x.alertError?`<div class="err" data-raw>${esc(x.alertError)}</div>`:''}${x.alerts&&x.recent.length?`<div class="clirecent">${x.recent.map(a=>`<div data-raw>${esc(a.title)}${a.text?' · '+esc(a.text):''}</div>`).join('')}</div>`:''}`:''}</div>`:`<div class="mcpitem" data-cliitem="${esc(x.id)}"><div class="mh">${appLogo(x.logo,x.name,22)}<b data-raw>${esc(x.name)}</b><span class="st ${x.error?'bad':''}" data-raw>${esc(cliState(x))}</span><span class="sp"></span><button type="button" class="btn">${t('管理')}</button></div></div>`).join('');
  $('#mcpList').innerHTML=cliRows+(m.servers.length?m.servers.map(s=>{
    const st=s.testing?t('正在连接…'):s.error?t('连不上'):s.tools.length?`${s.tools.filter(x=>!x.off).length} / ${s.tools.length} ${t('个工具')}`:t('还没测试');
    const who=s.who==='all'?'all':'some';
    const auth=s.reauth?`<span class="reauth">${t('需要重新授权')}</span>${s.get?`<a class="getkey" href="${esc(s.get)}" target="_blank" rel="noopener">${t('去重新拿')}</a>`:''}`:s.expiresAt?`<span class="st">${esc(t('授权还剩 '+daysLeft(s.expiresAt)+' 天'))}</span>`:'';
    return `<div class="mcpitem" data-id="${esc(s.id)}">
      <div class="mh"><input type="checkbox" data-mon ${s.on?'checked':''} aria-label="${t('启用')}">${appLogo(s.logo,s.name,22)}<b data-raw>${esc(s.name)}</b><span class="st ${s.error?'bad':''}">${esc(st)}</span>${auth}<span class="sp"></span>
        <button type="button" class="btn" data-mtest>${t('测试')}</button><button type="button" class="btn" data-medit>${t('编辑')}</button><button type="button" class="btn danger" data-mdel>${t('删除')}</button></div>
      ${s.error?`<div class="err" data-raw>${esc(s.error)}</div>`:''}
      ${s.tools.length?`<div class="tools">${s.tools.map(x=>`<button type="button" class="tool ${x.write?'w':''} ${x.off?'off':''}" data-mtool="${esc(x.name)}" title="${esc((x.write?t('会改动外部数据')+' · ':'')+t('点一下停用 / 启用')+'\n'+x.description)}" data-raw>${esc(x.name)}</button>`).join('')}</div>`:''}
      <div class="who"><span>${t('谁能用')}</span><select data-mwho><option value="all" ${who==='all'?'selected':''}>${t('所有队友')}</option><option value="some" ${who==='some'?'selected':''}>${t('指定队友')}</option></select>
        ${who==='some'?brains.map(b=>`<label><input type="checkbox" data-mmem="${esc(b.id)}" ${(s.who||[]).includes(b.id)?'checked':''}><span data-raw>${esc(b.name)}</span></label>`).join(''):''}
        <span style="margin-left:auto">${t('动手前')}</span><select data-mask>${Object.entries(ASK_LABEL).map(([k,v])=>`<option value="${k}" ${s.ask===k?'selected':''}>${t(v)}</option>`).join('')}</select></div>
    </div>`;
  }).join(''):cliRows?'':`<div class="mcpempty">${t('还没有接任何应用。从下面的应用市场挑一个，比如钉钉、飞书、企业微信。')}</div>`);
}
const mcpById=id=>((S.mcp||{}).servers||[]).find(s=>s.id===id);
$('#mcpList').addEventListener('click',async e=>{
  const cd=e.target.closest('[data-clido]'); if(cd){ const id=cd.closest('[data-cliacc]').dataset.cliacc, what=cd.dataset.clido; if(what==='manage'){ cliForm(id); $('#mcpForm').scrollIntoView({block:'start',behavior:'smooth'}) } else if(what==='refresh') await api('office-cli',{action:'refresh',id}); else if(await ask(t('退出登录？')+'\n\n'+t('队友就不能再用它了，之后可以重新登录。'),{ok:'退出登录',tone:'warn'})) await api('office-cli',{action:'logout',id}); return }
  const ci=e.target.closest('[data-cliitem]'); if(ci){ cliForm(ci.dataset.cliitem); $('#mcpForm').scrollIntoView({block:'start',behavior:'smooth'}); return }
  const it=e.target.closest('.mcpitem'); if(!it) return; const s=mcpById(it.dataset.id); if(!s) return;
  if(e.target.closest('[data-mtest]')){ s.testing=true; renderMcp(); await api('mcp/test',{id:s.id}); await loadMcp() }
  else if(e.target.closest('[data-medit]')) mcpForm(s);
  else if(e.target.closest('[data-mdel]')){ if(!await ask(t('删除这个连接？')+'\n\n'+s.name,{ok:'删除',tone:'warn'})) return; await api('mcp/delete',{id:s.id}); await loadMcp() }
  else if(e.target.closest('[data-mtool]')){ const name=e.target.closest('[data-mtool]').dataset.mtool, tool=s.tools.find(x=>x.name===name); await api('mcp/toggle',{id:s.id,tool:name,patch:{off:!tool.off}}); await loadMcp() }
});
$('#mcpList').addEventListener('change',async e=>{
  const it=e.target.closest('.mcpitem'); if(!it) return; const s=mcpById(it.dataset.id); if(!s) return;
  let patch=null;
  if(e.target.matches('[data-mon]')) patch={on:e.target.checked};
  else if(e.target.matches('[data-mask]')) patch={ask:e.target.value};
  else if(e.target.matches('[data-mwho]')) patch={who:e.target.value==='all'?'all':[]};
  else if(e.target.matches('[data-mmem]')) patch={who:[...it.querySelectorAll('[data-mmem]:checked')].map(x=>x.dataset.mmem)};
  if(patch){ await api('mcp/toggle',{id:s.id,patch}); await loadMcp() }
});
// 命令参数：空格分开，带空格的用引号包起来
const splitCmdArgs=v=>(String(v).match(/"[^"]*"|'[^']*'|\S+/g)||[]).map(x=>x.replace(/^["']|["']$/g,''));
const joinCmdArgs=a=>(a||[]).map(x=>/\s/.test(x)?`"${x}"`:x).join(' ');
function mcpForm(s,preset){
  const p=preset||{}, src=s||p, http=(src.kind||'stdio')!=='stdio', kind=src.kind||'stdio', pp=((S.mcp||{}).presets||[]).find(x=>x.key===(p.key||s&&s.preset))||{};
  const getUrl=src.get||pp.get, docUrl=src.link||pp.link, help=src.help||pp.help;
  mcpEditing={id:s&&s.id||'',preset:p.key||s&&s.preset||''};
  const kv=(o,kind)=>Object.entries(o||{}).map(([k,v])=>{ const sec=v&&typeof v==='object'; return `<div class="kv"><input data-k="${kind}" value="${esc(k)}" placeholder="${t('名称')}"><input data-v="${kind}" ${sec||/secret|token|key|password|authorization/i.test(k)?'type="password" autocomplete="off"':''} value="${sec?'':esc(v)}" placeholder="${sec&&v.set?esc(t('已填')+' '+v.hint+' · '+t('留空不变')):''}"></div>` }).join('');
  $('#mcpForm').innerHTML=`<div class="mfhead">${appLogo(src.logo||pp.logo,src.name,32)}<b data-raw>${esc(src.name||'')}</b><span class="sp"></span>${getUrl?`<a class="btn small" href="${esc(getUrl)}" target="_blank" rel="noopener">${t('去拿密钥 / 网址')} ↗</a>`:''}${docUrl?`<a class="btn small" href="${esc(docUrl)}" target="_blank" rel="noopener">${t('说明文档')}</a>`:''}</div>
    ${help?`<div class="help" data-raw>${esc(help)}</div>`:''}
    <div class="mfr"><span>${t('名字')}</span><input id="mfName" value="${esc(src.name||'')}" maxlength="40"></div>
    <div class="mfr"><span>${t('类型')}</span><select id="mfKind"><option value="stdio" ${!http?'selected':''}>${t('本机命令')}</option><option value="http" ${kind==='http'?'selected':''}>${t('远程网址')}</option><option value="sse" ${kind==='sse'?'selected':''}>${t('远程网址（SSE 旧版）')}</option></select></div>
    <div class="mfr" data-for="stdio" ${http?'hidden':''}><span>${t('命令')}</span><input id="mfCmd" value="${esc(src.command||'')}" placeholder="npx"></div>
    <div class="mfr" data-for="stdio" ${http?'hidden':''}><span>${t('参数')}</span><input id="mfArgs" value="${esc(joinCmdArgs(src.args))}" placeholder="-y some-mcp-server"></div>
    <div class="mfr" data-for="stdio" ${http?'hidden':''}><span>${t('环境变量（密钥等）')}</span><div id="mfEnv">${kv(src.env,'env')}</div><button type="button" class="btn small" data-addkv="env">${t('加一项')}</button></div>
    <div class="mfr" data-for="http" ${http?'':'hidden'}><span>${t('网址')}</span><input id="mfUrl" value="${esc(src.url||'')}" placeholder="https://…/mcp"></div>
    <div class="mfr" data-for="http" ${http?'':'hidden'}><span>${t('请求头（密钥等）')}</span><div id="mfHeaders">${kv(src.headers,'headers')}</div><button type="button" class="btn small" data-addkv="headers">${t('加一项')}</button></div>
    <div class="acts"><span class="testres" id="mfRes"></span><button type="button" class="btn" id="mfCancel">${t('取消')}</button><button type="button" class="btn pri" id="mfSave">${t('保存并测试')}</button></div>`;
  $('#mcpForm').hidden=false;
  $('#mfKind').onchange=()=>$('#mcpForm').querySelectorAll('[data-for]').forEach(r=>r.hidden=r.dataset.for!==($('#mfKind').value==='stdio'?'stdio':'http'));
  const url0=$('#mfUrl').value, args0=$('#mfArgs').value;
  $('#mcpForm').querySelectorAll('[data-addkv]').forEach(b=>b.onclick=()=>{ const k=b.dataset.addkv; $(k==='env'?'#mfEnv':'#mfHeaders').insertAdjacentHTML('beforeend',`<div class="kv"><input data-k="${k}" placeholder="${t('名称')}"><input data-v="${k}"></div>`) });
  $('#mfCancel').onclick=()=>{ $('#mcpForm').hidden=true; mcpEditing=null };
  $('#mfSave').onclick=async()=>{
    const read=kind=>{ const o={}; $('#mcpForm').querySelectorAll('.kv').forEach(r=>{ const k=r.querySelector(`[data-k="${kind}"]`), v=r.querySelector(`[data-v="${kind}"]`); if(!k||!v||!k.value.trim()) return; o[k.value.trim()]= v.value==='' && v.placeholder ? {keep:true} : v.value }); return o };
    const server={id:mcpEditing.id||undefined,preset:mcpEditing.preset,name:$('#mfName').value,kind:$('#mfKind').value,command:$('#mfCmd').value.trim(),args:s&&s.argsMasked&&$('#mfArgs').value===args0?{keep:true}:splitCmdArgs($('#mfArgs').value),url:s&&s.urlMasked&&$('#mfUrl').value===url0?{keep:true}:$('#mfUrl').value.trim(),env:read('env'),headers:read('headers'),on:s?s.on:true,who:s?s.who:'all',ask:s?s.ask:'write'};
    const res=$('#mfRes'); res.className='testres'; res.textContent=t('正在连接…（第一次要下载，可能要几分钟）');
    $('#mfSave').disabled=true;
    try{
      const j=await api('mcp/save',{server});
      if(j.error){ res.className='testres bad'; res.textContent=j.error; return }
      if(j.server&&j.server.error){ res.className='testres bad'; res.textContent=t('已保存，但连不上：')+j.server.error; mcpEditing.id=j.server.id; await loadMcp(); return }
      $('#mcpForm').hidden=true; mcpEditing=null; toast(t('已接上')+` · ${j.server.tools.length} ${t('个工具')}`); await loadMcp();
    } finally { $('#mfSave').disabled=false }
  };
  $('#mfName').focus();
}
$('#mcpImport').onclick=async()=>{
  const j=await (await fetch('/api/mcp/import')).json(), list=j.servers||[];
  if(!list.length){ mcpPaste(); return }
  if(!await ask(t('导入这些外部工具？')+'\n\n'+list.map(s=>`· ${s.name}（${s.from}）`).join('\n'),{ok:'导入'})) return;
  const r=await api('mcp/import',{names:list.map(s=>s.name)}); toast(t('已导入')+' '+r.added); await loadMcp();
};
// 别的应用里没找到：让老板把服务说明里的配置整段贴进来
function mcpPaste(){
  $('#mcpForm').innerHTML=`<div class="help">${t('在这台电脑的 Claude、Cursor 里没找到可以导入的。也可以把服务说明里的配置（{"mcpServers": {…}}）整段粘贴进来。')}</div>
    <textarea id="mfPaste" rows="6" spellcheck="false" placeholder='{"mcpServers": {"名字": {"command": "npx", "args": ["-y", "…"]}}}'></textarea>
    <div class="acts" style="margin-top:8px"><span class="testres" id="mfRes"></span><button type="button" class="btn" id="mfCancel">${t('取消')}</button><button type="button" class="btn pri" id="mfDoPaste">${t('导入')}</button></div>`;
  $('#mcpForm').hidden=false;
  $('#mfCancel').onclick=()=>{ $('#mcpForm').hidden=true };
  $('#mfDoPaste').onclick=async()=>{ const r=await api('mcp/import',{text:$('#mfPaste').value}); if(r.error){ $('#mfRes').className='testres bad'; $('#mfRes').textContent=r.error; return } $('#mcpForm').hidden=true; toast(t('已导入')+' '+r.added); await loadMcp() };
  $('#mfPaste').focus();
}

// ---------- team manager
// ---------------- 技能库
let editingSkill=null;
// 飞书 CLI / 钉钉 dws 的官方技能包：不进下面的普通技能，单独一行，在设置 → 连接里更新
function renderPacks(){
  let el=$('#skillPacks');
  if(!el){ el=document.createElement('div'); el.id='skillPacks'; $('#skillList').before(el) }
  el.innerHTML=cliTools().filter(x=>x.skills).map(x=>`<div class="mcpitem"><div class="mh">${appLogo(x.logo,x.name,22)}<b data-raw>${esc(x.name)}</b><span class="st">${t('官方技能包')} · ${x.skills}</span><span class="sp"></span><span class="st">${t('登录后，能运行命令的队友干活时才用')}</span></div></div>`).join('');
}
function openSkills(){ renderSkills(); renderPacks(); fetch('/api/office-cli').then(r=>r.json()).then(j=>{ S.officeCli=j; renderPacks() }).catch(()=>{}); if(!$('#skillsDlg').open) $('#skillsDlg').showModal() }
function renderSkills(){
  const list=S.skills||[];
  $('#skillList').innerHTML = list.length ? list.map(k=>{
    const src = k.source==='conversation' ? `<span>从对话整理</span>${k.fromConv?`<span data-raw>${window.HOLA_LANG==='en'?': ':'：'}${esc(k.fromConv)}</span>`:''}` : `<span>${k.source==='import'?'导入':'手写'}</span>${k.source==='import'&&k.from?`<span data-raw> · ${esc(k.from)}</span>`:''}`;
    const meta = [src, `<span>${k.uses?`用过 ${k.uses} 次`:'还没用过'}</span>`, k.files.length?`<span>附带 ${k.files.length} 个文件</span>`:''].filter(Boolean);
    return `<div class="skill-row${k.enabled?'':' off'}"><span class="ic"><svg class="i"><use href="#i-book"/></svg></span>
      <div class="info"><b data-raw>${esc(k.name)}</b><p data-raw>${esc(k.description||'')}</p><small>${meta.join(' · ')}</small></div>
      <div class="acts"><button class="btn" data-kedit="${esc(k.id)}">编辑</button><button class="btn" data-ktoggle="${esc(k.id)}">${k.enabled?'停用':'启用'}</button></div></div>`;
  }).join('') : `<div class="skills-empty">技能库还是空的。<br>在团队结论旁点"存为技能"，或者点下面的"从当前对话整理"，让队友把这次的做法沉淀下来；也可以自己新建，或点"导入"：电脑上已装的技能（连脚本一起）、技能文件夹、SKILL.md 或 zip 都行。</div>`;
  $('#skillList').querySelectorAll('[data-kedit]').forEach(b=>b.onclick=()=>openSkill(list.find(k=>k.id===b.dataset.kedit)));
  $('#skillList').querySelectorAll('[data-ktoggle]').forEach(b=>b.onclick=async()=>{ const k=list.find(x=>x.id===b.dataset.ktoggle); await api('skills/toggle',{id:k.id,enabled:!k.enabled}) });
  $('#skillFromConv').disabled = !S.cur;
}
function openSkill(k){
  editingSkill=k||null;
  $('#kTitle').textContent = k ? '编辑技能' : '新建技能';
  $('#kName').value = k ? k.name : ''; $('#kDesc').value = k ? k.description : ''; $('#kBody').value = k ? k.body : '';
  $('#kEnabled').checked = k ? k.enabled : true;
  $('#kFiles').textContent = k && k.files.length ? '同一文件夹里的其他文件：'+k.files.join('、') : '';
  $('#kDelete').hidden = !k; $('#kRes').textContent=''; $('#kRes').className='testres';
  $('#skillDlg').showModal();
}
async function distillSkill(fromMsg){
  if(!S.cur) return toast('先开始一个对话');
  const r = await api('skills/distill',{conv:S.cur,msg:fromMsg||null});
  if(r&&!r.error) toast('队友正在把这次的做法整理成技能');
}
$('#skillsBtn').onclick=openSkills;
$('#skillsClose').onclick=()=>$('#skillsDlg').close();
$('#skillNew').onclick=()=>openSkill(null);
$('#skillFromConv').onclick=()=>{ $('#skillsDlg').close(); distillSkill(null) };
$('#skillOpenDir').onclick=()=>api('skills/open',{});
$('#skillImport').onclick=()=>openSkillImport({toast, pickFile:()=>$('#skillFile').click()});
$('#skillFile').onchange=async()=>{
  const f=$('#skillFile').files[0]; $('#skillFile').value=''; if(!f) return;
  try{
    const r=await fetch('/api/skills/import?name='+encodeURIComponent(f.name),{method:'POST',headers:{'X-Hola':'1','Content-Type':'application/octet-stream'},body:f});
    const j=await r.json(); if(!r.ok||j.error) throw new Error(j.error||'导入失败');
    toast('已导入技能');
  }catch(e){ toast('导入失败：'+e.message) }
};
$('#kCancel').onclick=()=>$('#skillDlg').close();
$('#kSave').onclick=async()=>{
  const skill={id:editingSkill&&editingSkill.id, name:$('#kName').value.trim(), description:$('#kDesc').value.trim(), body:$('#kBody').value, enabled:$('#kEnabled').checked};
  if(!skill.name) { $('#kRes').textContent=t('请填写技能名称'); $('#kRes').className='testres bad'; return }
  const r=await fetch('/api/skills/save',{method:'POST',headers:{'Content-Type':'application/json','X-Hola':'1'},body:JSON.stringify({skill})});
  const j=await r.json(); if(!r.ok||j.error){ $('#kRes').textContent=j.error||t('保存失败'); $('#kRes').className='testres bad'; return }
  $('#skillDlg').close(); toast('技能已保存');
};
$('#kDelete').onclick=async()=>{
  if(!editingSkill) return;
  if(!await ask(`删除技能「${editingSkill.name}」？`,{ok:'删除',tone:'danger'})) return;
  await api('skills/delete',{id:editingSkill.id}); $('#skillDlg').close(); toast('已删除');
};

const PRESETS = [
  { k:'deepseek-pro', label:'DeepSeek（V4 Pro，更强）', base:'https://api.deepseek.com', model:'deepseek-v4-pro', name:'DeepSeek', strengths:'中文写作、逻辑推理、数学和代码', strengthsEn:'Writing, logical reasoning, math and code' },
  { k:'deepseek-flash', label:'DeepSeek（Flash，更快更便宜）', base:'https://api.deepseek.com', model:'deepseek-flash', name:'DeepSeek', strengths:'中文写作、快速回答、日常推理', strengthsEn:'Writing, quick answers, everyday reasoning' },
  { k:'qwen', label:'通义千问（阿里云百炼）', base:'https://dashscope.aliyuncs.com/compatible-mode/v1', model:'qwen-plus', name:'千问', nameEn:'Qwen', strengths:'中文写作、电商与营销文案', strengthsEn:'Writing, e-commerce and marketing copy' },
  { k:'kimi', label:'Kimi（月之暗面）', base:'https://api.moonshot.cn/v1', model:'', name:'Kimi', strengths:'长文阅读、中文写作', strengthsEn:'Long-document reading, writing' },
  { k:'glm', label:'智谱 GLM', base:'https://open.bigmodel.cn/api/paas/v4', model:'', name:'GLM', strengths:'中文写作、通用问答', strengthsEn:'Writing, general Q&A' },
  { k:'openrouter', label:'OpenRouter（一个 Key 用很多模型）', base:'https://openrouter.ai/api/v1', model:'', name:'', strengths:'' },
  { k:'ollama', label:'本地 Ollama（不用 Key）', base:'http://localhost:11434/v1', model:'', name:'', strengths:'' },
  { k:'custom', label:'其他（自己填）', base:'', model:'', name:'', strengths:'' },
];
const SWATCHES = ['#A26BFA','#F5A524','#FF6FB5','#2EC4D6','#8BC34A','#FF8A3D','#7C8CFF','#E2C044','#FF5A4E','#22D39A','#3D7BFF'];
let editing = null, mType = 'api', mColor = SWATCHES[0];

function openTeam(){ renderTeam(); if(!$('#teamDlg').open) $('#teamDlg').showModal() }
function renderTeam(){
  $('#teamList').innerHTML = S.members.map(m=>{
    const kind = (m.builtin ? '内置' : m.type==='api' ? 'API' : '命令行') + (m.via==='relay' ? '</span><span class="tag">中转站' : '') + (m.access==='full' ? '</span><span class="tag">完全权限' : '') + (m.type==='api' && m.edit && (m.edit.hands===false || m.edit.toolsOk===false) ? '</span><span class="tag">只动脑' : '');
    const sub = (!m.enabled ? '已停用' : m.online ? `在线 · ${esc(m.version||'')}` : esc(m.problem||'不在线')) + (m.model && m.model!==m.version ? ` · <span data-raw>${esc(m.model)}</span>` : '');
    return `<div class="team-row${m.enabled?'':' disabled'}">${orbHTML(m.id)}
      <div class="info"><b>${esc(m.name)}</b><span class="tag">${kind}</span><small>${esc(m.strengths)}</small><small class="${m.enabled&&!m.online?'bad':''}">${sub}</small></div>
      <div class="acts"><button class="btn" data-tedit="${m.id}">编辑</button><button class="btn" data-ttoggle="${m.id}">${m.enabled?'停用':'启用'}</button>${m.builtin?'':`<button class="btn danger" data-tdel="${m.id}" title="删除这位队友（之前的聊天记录不受影响）">删除</button>`}</div></div>`;
  }).join('');
  $('#teamList').querySelectorAll('[data-tedit]').forEach(b=>b.onclick=()=>openMember(S.members.find(m=>m.id===b.dataset.tedit)));
  $('#teamList').querySelectorAll('[data-tdel]').forEach(b=>b.onclick=async()=>{
    const m=S.members.find(x=>x.id===b.dataset.tdel); if(!m) return;
    if(!await ask(`删除队友「${m.name}」？\n\n之前的聊天记录不受影响。`,{ok:'删除',tone:'danger'})) return;
    await api('members/delete',{id:m.id}); toast('已删除');
  });
  $('#teamList').querySelectorAll('[data-ttoggle]').forEach(b=>b.onclick=async()=>{
    const m=S.members.find(x=>x.id===b.dataset.ttoggle);
    await saveMemberRaw({ id:m.id, name:m.name, enabled:!m.enabled });
  });
}
async function saveMemberRaw(member){
  const r = await fetch('/api/members/save',{method:'POST',headers:{'Content-Type':'application/json','X-Hola':'1'},body:JSON.stringify({member})});
  const j = await r.json(); if(!r.ok||j.error) throw new Error(j.error||'保存失败'); return j;
}
function setType(t){
  mType=t; $('#mType').querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.t===t));
  $('#apiFields').hidden = t!=='api'; $('#cliFields').hidden = t!=='cli';
}
function renderSwatches(){
  $('#mColors').innerHTML = SWATCHES.map(c=>`<button type="button" style="background:${c}" data-c="${c}" class="${c===mColor?'on':''}" aria-label="颜色 ${c}"></button>`).join('');
  $('#mColors').querySelectorAll('button').forEach(b=>b.onclick=()=>{mColor=b.dataset.c;renderSwatches()});
}
function openMember(m){
  editing = m || null;
  const builtin = !!(m && m.builtin);
  $('#mTitle').textContent = m ? `编辑 ${m.name}` : '添加队友';
  $('#mSub').textContent = builtin ? '内置队友只能改颜色、擅长什么、权限，以及是否启用。' : '填好以后点"保存并测试"，会发一句话试试能不能连上。';
  $('#mFull').checked = !!(m && m.access==='full');
  $('#mPreset').innerHTML = PRESETS.map(p=>`<option value="${p.k}">${esc(p.label)}</option>`).join('');
  const used = new Set(S.members.map(x=>x.color));
  mColor = m ? m.color : (SWATCHES.find(c=>!used.has(c)) || SWATCHES[0]);
  renderSwatches();
  $('#mName').value = m ? m.name : ''; $('#mName').disabled = builtin;
  $('#mStrengths').value = m ? m.strengths : ''; $('#mPersona').value = m ? m.persona || '' : ''; $('#mPersonaField').hidden = builtin; $('#mRole').value = m && m.role==='helper' ? 'helper' : 'brain';
  // 5.1 Ta 记住的规矩（每个 Bot 自己的记忆）：新建时还没有
  const mf=$('#mMemoField'); if(mf){ mf.hidden=!m; $('#mMemo').value=''; if(m) fetch('/api/bot/memory?member='+encodeURIComponent(m.id)).then(r=>r.json()).then(j=>{ if(editing&&editing.id===m.id) $('#mMemo').value=(j.rules||[]).join('\n'); }).catch(()=>{}); }
  $('#mEnabled').checked = m ? m.enabled : true;
  setType(m ? m.type : 'api');
  $('#mType').querySelectorAll('button').forEach(b=>b.disabled=builtin);
  $('#mType').hidden = builtin; $('#apiFields').hidden = builtin || mType!=='api'; $('#cliFields').hidden = builtin || mType!=='cli';
  // 内置的 Claude / Codex / Gemini：接入方式（订阅登录 / 中转站）
  editVia = m && m.via ? m.via : null;
  $('#viaField').hidden = !editVia;
  $('#presetField').hidden = builtin;
  const e = (m && m.via === 'relay' ? m.edit : m && m.relay) || (m && m.edit) || {};
  $('#mBase').value = e.baseUrl || ''; $('#mModel').value = e.model || ''; $('#mTemp').value = e.temperature ?? ''; $('#mVision').checked = !!e.vision; $('#mHands').checked = e.hands !== false; $('#mApiEffort').value = e.effort || ''; $('#mModelPick').hidden = true;
  $('#mKey').value = ''; $('#mKey').placeholder = e.keyHint ? `已保存（${e.keyHint}），留空表示不改` : 'sk-...';
  const pr = e.price || {}; $('#mPriceIn').value = pr.input ?? ''; $('#mPriceCached').value = pr.cached ?? ''; $('#mPriceOut').value = pr.output ?? '';
  $('#mCmd').value = e.cmd || ''; $('#mArgs').value = e.argsText || ''; $('#mParser').value = e.parser || 'plain';
  $('#mReadOnly').checked = !!e.readOnly; $('#mVer').checked = e.versionCheck !== false;
  $('#mPresetNote').textContent = '选一个会自动填好地址和推荐的模型名；模型名以服务商文档为准。';
  $('#mPreset').value = m ? (PRESETS.find(p=>p.base && p.base===e.baseUrl)||{k:'custom'}).k : 'deepseek-pro';
  if(!m) applyPreset();
  $('#mDelete').hidden = !m || builtin;
  if(editVia) setVia(editVia);
  $('#mRes').textContent=''; $('#mRes').className='testres';
  showAccess();
  if(m && m.modelPick) loadModels(m);
  $('#memberDlg').showModal();
}
let editVia = null;
function setVia(v){
  editVia=v; $('#mVia').querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.v===v));
  $('#apiFields').hidden = v!=='relay';
  // "完全权限"跟着接入方式走：中转站 = API 队友能不能运行命令；订阅 = 命令行的权限
  if(editing) $('#mFull').checked = v==='relay' ? !!(editing.via==='relay' ? editing.access==='full' : (editing.relay||{}).full) : (editing.via==='relay' ? editing.cliAccess==='full' : editing.access==='full');
  showAccess();
  if(v==='sub' && editing && editing.modelPick) loadModels(editing);
}
$('#mVia').querySelectorAll('button').forEach(b=>b.onclick=()=>setVia(b.dataset.v));
// 读出这把 Key 能用的模型，内置队友把自家的模型排在前面
$('#mLoadModels').onclick=async()=>{
  const res=$('#mRes'); res.className='testres'; res.textContent='正在读取可用模型…';
  const r=await api('members/remote-models',{ id: editing&&editing.id, baseUrl:$('#mBase').value.trim(), apiKey:$('#mKey').value.trim() });
  if(!r||r.error){ res.className='testres bad'; res.textContent=(r&&r.error)||'读取失败'; return }
  if(r.base && r.base!==$('#mBase').value.trim()) $('#mBase').value=r.base;
  const fam={claude:/claude/i,codex:/gpt|codex|^o\d/i,gemini:/gemini/i}[editing&&editing.builtin?editing.id:''];
  const mine=fam?r.models.filter(x=>fam.test(x)):r.models, other=fam?r.models.filter(x=>!fam.test(x)):[];
  const opt=x=>`<option value="${esc(x)}">${esc(x)}</option>`;
  $('#mModelPick').innerHTML='<option value="">— 从列表里选一个 —</option>'+mine.map(opt).join('')+(other.length?`<optgroup label="其他模型">${other.map(opt).join('')}</optgroup>`:'');
  $('#mModelPick').hidden=false; $('#mModelPick').value=r.models.includes($('#mModel').value.trim())?$('#mModel').value.trim():'';
  res.className='testres ok'; res.textContent=`读到 ${r.models.length} 个可用模型，在下面的列表里选一个`;
};
$('#mModelPick').onchange=e=>{ if(e.target.value) $('#mModel').value=e.target.value };
// 认得的几种命令行（Claude / Codex / Antigravity / CodeBuddy）才能一键切换权限
const ACCESS_PARSERS = ['claude-stream','codex-json','agy-json','codebuddy-stream'];
const accessShown = ()=> editing && editing.builtin ? !!editing.access : mType==='api' || (mType==='cli' && ACCESS_PARSERS.includes($('#mParser').value));
function showAccess(){ $('#accessField').hidden = !accessShown(); $('#modelField').hidden = !(editing && editing.id && accessShown() && (editing.builtin ? editVia!=='relay' : mType!=='api') && editing.modelPick) }
// 模型下拉：列表从各家工具实时读取；"默认"表示用工具自己的设置
async function loadModels(m){
  const sel=$('#mModelSel'), note=$('#mModelNote');
  sel.innerHTML='<option value="">读取中…</option>'; note.textContent=''; $('#mModelCustom').hidden=true;
  let j={}; try{ j=await api('models',{id:m.id}) }catch(_){}
  if(editing!==m) return;
  const list=j.choices||[], cur=j.current||'';
  const opt=(v,l)=>`<option value="${esc(v)}">${esc(l)}</option>`;
  const def = j.defaultHint ? `默认（${j.defaultHint}）` : '默认（用它自己的设置）';
  const main=list.filter(x=>!x.other), other=list.filter(x=>x.other);
  sel.innerHTML = opt('',def) + main.map(x=>opt(x.id,x.label)).join('') +
    (other.length?`<optgroup label="其他家的模型（会失去多家模型互相讨论的意义）">${other.map(x=>opt(x.id,x.label)).join('')}</optgroup>`:'') +
    opt('__custom','手动填写…');
  if(cur && !list.some(x=>x.id===cur)){ sel.value='__custom'; $('#mModelCustom').value=cur; $('#mModelCustom').hidden=false } else { sel.value=cur; $('#mModelCustom').value='' }
  note.textContent = list.length ? '列表来自它自己的命令行工具。选了订阅里没有的模型会出错，改回"默认"就好。' : '没读到模型列表，可以选"手动填写"。';
  modelInfo=j; renderEfforts(j.effort||'');
}
// 思考深度的档位：Codex 跟着所选模型变，其他两家固定
let modelInfo={};
const EFFORT_LABEL={low:'低',medium:'中',high:'高',xhigh:'很高',max:'最高',ultra:'极限'};
function renderEfforts(keep){
  const ef=modelInfo.efforts||{}, m=$('#mModelSel').value;
  const levels = ef[m==='__custom'?'':m] || ef[''] || [];
  const hint = modelInfo.effortHint ? `默认（${EFFORT_LABEL[modelInfo.effortHint]||modelInfo.effortHint}）` : '默认（用它自己的设置）';
  $('#mEffortSel').innerHTML = `<option value="">${esc(hint)}</option>` + levels.map(l=>`<option value="${l}">${EFFORT_LABEL[l]||l}</option>`).join('');
  $('#mEffortSel').value = levels.includes(keep) ? keep : '';
}
$('#mModelSel').onchange=()=>{ $('#mModelCustom').hidden = $('#mModelSel').value!=='__custom'; renderEfforts($('#mEffortSel').value) };
const pickedModel=()=> $('#mModelSel').value==='__custom' ? $('#mModelCustom').value.trim() : $('#mModelSel').value;
$('#mParser').addEventListener('change', showAccess);
$('#mFull').onchange = async()=>{
  if($('#mFull').checked && !await ask('打开完全权限？\n\n这位队友将能运行任何命令、修改或删除你电脑上任何地方的文件，而且不会先问你。请只给你信任的 AI 打开，重要文件记得备份。',{ok:'打开完全权限',tone:'warn'})) $('#mFull').checked = false;
};
function applyPreset(){
  const p = PRESETS.find(x=>x.k===$('#mPreset').value); if(!p) return;
  if(p.base) $('#mBase').value = p.base;
  $('#mModel').value = p.model;
  $('#mModel').placeholder = p.model || '填服务商文档里的模型名';
  if(!editing){ if(p.name && !S.members.some(x=>x.name.toLowerCase()===p.name.toLowerCase())) $('#mName').value = (window.HOLA_LANG==='en'&&p.nameEn)||p.name; if(p.strengths) $('#mStrengths').value = (window.HOLA_LANG==='en'&&p.strengthsEn)||p.strengths; }
}
$('#mPreset').onchange = applyPreset;
$('#mType').querySelectorAll('button').forEach(b=>b.onclick=()=>{setType(b.dataset.t);showAccess()});
$('#openTeam').onclick = openTeam;
$('#teamClose').onclick = ()=>$('#teamDlg').close();
$('#teamRecheck').onclick = ()=>{api('recheck');toast('正在重新检查队友')};
$('#addMember').onclick = ()=>openMember(null);
$('#mCancel').onclick = ()=>$('#memberDlg').close();
$('#mDelete').onclick = async()=>{
  if(!editing||!await ask(`删除队友「${editing.name}」？\n\n之前的聊天记录不受影响。`,{ok:'删除',tone:'danger'})) return;
  await api('members/delete',{id:editing.id}); $('#memberDlg').close(); toast('已删除');
};
$('#mSave').onclick = async()=>{
  const res=$('#mRes'); res.className='testres'; res.textContent='保存中…';
  if(editing && $('#mMemoField') && !$('#mMemoField').hidden) api('bot/memory',{member:editing.id,rules:$('#mMemo').value.split('\n')}).catch(()=>{});
  const builtin = !!(editing && editing.builtin);
  const member = { id: editing ? editing.id : undefined, name: builtin ? editing.name : $('#mName').value.trim(), color: mColor,
    strengths: $('#mStrengths').value.trim(), ...(builtin?{}:{persona: $('#mPersona').value}), enabled: $('#mEnabled').checked, role: $('#mRole').value };
  if(accessShown()) member.access = $('#mFull').checked ? 'full' : 'safe';
  const modelsLoaded = !!$('#mModelSel').querySelector('option[value="__custom"]');
  if(!$('#modelField').hidden && modelsLoaded){ member.cliModel = pickedModel(); member.cliEffort = $('#mEffortSel').value; }
  const apiPart = ()=>({ baseUrl:$('#mBase').value.trim(), model:$('#mModel').value.trim(), apiKey:$('#mKey').value.trim(), temperature:$('#mTemp').value.trim(), vision:$('#mVision').checked, hands:$('#mHands').checked, apiEffort:$('#mApiEffort').value,
    // 单价：输入和输出都填了才算；都空着就不计价（或用内置的 DeepSeek 价）
    price: $('#mPriceIn').value!==''&&$('#mPriceOut').value!=='' ? { input:+$('#mPriceIn').value, cached:$('#mPriceCached').value===''?+$('#mPriceIn').value:+$('#mPriceCached').value, output:+$('#mPriceOut').value } : null });
  if(builtin && editVia){
    member.via = editVia;
    if(editVia==='relay'){
      Object.assign(member, apiPart());
      if(!member.baseUrl || !member.model){ res.className='testres bad'; res.textContent='请填写中转站的接口地址和模型名（可以点"读取可用模型"）'; return }
    }
  }
  if(!builtin){
    member.type = mType;
    if(mType==='api') Object.assign(member, apiPart());
    else Object.assign(member,{ cmd:$('#mCmd').value.trim(), argsText:$('#mArgs').value, parser:$('#mParser').value, readOnly:$('#mReadOnly').checked, versionCheck:$('#mVer').checked });
    if(!member.name){ res.className='testres bad'; res.textContent='请填写名字'; return }
    if(mType==='api' && (!member.baseUrl || !member.model)){ res.className='testres bad'; res.textContent='请填写接口地址和模型名'; return }
    if(mType==='cli' && !member.cmd){ res.className='testres bad'; res.textContent='请填写命令'; return }
  }
  let saved;
  try{ saved = await saveMemberRaw(member) }catch(e){ res.className='testres bad'; res.textContent=e.message; return }
  editing = { ...(editing||{}), id: saved.id, name: member.name, builtin };
  if(!member.enabled){ res.className='testres ok'; res.textContent='已保存（已停用）'; return }
  res.textContent='已保存，正在测试连接…';
  try{
    const t = await api('members/test',{id:saved.id});
    res.className = 'testres ' + (t.ok?'ok':'bad'); res.title = t.ok ? t.text : t.error;
    res.textContent = t.ok ? `连上了：${t.text}` + (t.hands===true?' · 能动手':t.hands===false?' · 这个模型不支持工具调用，只能动脑':'') : `没连上：${t.error}`;
    if(t.ok) setTimeout(()=>{ if($('#memberDlg').open) $('#memberDlg').close() }, 1200);
  }catch(e){ res.className='testres bad'; res.textContent='测试失败：'+e.message }
};

// ---------- profile
function initials(){ const n=(S.profile.name||'').trim(); return n? esc([...n][0].toUpperCase()) : '我' }
function paintAva(el){ el.style.backgroundImage = S.profile.avatar ? `url('${S.profile.avatar}')` : ''; el.classList.toggle('pic', !!S.profile.avatar); el.innerHTML='' }
/* 新页面：侧栏头像由 React 画（env.renderMe 只让界面重画） */let pfDraft = {}, pfDirty = false;
$('#profileDlg').addEventListener('input',()=>{ pfDirty=true });
function openProfile(){
  const p=S.profile; pfDraft={...p}; pfDirty=false;
  $('#pfName').value=p.name||''; $('#pfCall').value=p.callMe||''; $('#pfTitle').value=p.title||''; $('#pfOrg').value=p.org||'';
  $('#pfIndustry').value=p.industry||''; $('#pfBio').value=p.bio||''; $('#pfExtra').value=p.extra||'';
  document.querySelectorAll('#profileDlg [data-pref]').forEach(seg=>{
    const k=seg.dataset.pref;
    seg.querySelectorAll('button').forEach(b=>{
      b.classList.toggle('on',pfDraft[k]===b.dataset.v);
      b.onclick=()=>{ pfDraft[k]= pfDraft[k]===b.dataset.v ? '' : b.dataset.v; pfDirty=true; seg.querySelectorAll('button').forEach(x=>x.classList.toggle('on',pfDraft[k]===x.dataset.v)) };
    });
  });
  paintAva($('#pfAva')); $('#pfRemove').hidden=!p.avatar; $('#pfRes').textContent='';
  $('#profileDlg').showModal();
}
$('#openProfile').onclick=openProfile;
$('#pfCancel').onclick=()=>$('#profileDlg').close();
$('#pfPick').onclick=()=>$('#pfFile').click();
$('#pfFile').onchange=async e=>{
  const f=e.target.files[0]; e.target.value=''; if(!f) return;
  const res=$('#pfRes'); res.className='testres'; res.textContent='处理中…';
  try{
    const img=await new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=bad;i.src=URL.createObjectURL(f)});
    const side=Math.min(img.naturalWidth,img.naturalHeight), cv=document.createElement('canvas'); cv.width=cv.height=256;
    cv.getContext('2d').drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,256,256);
    const blob=await new Promise(ok=>cv.toBlob(ok,'image/png'));
    const r=await fetch('/api/profile/avatar',{method:'POST',headers:{'X-Hola':'1','Content-Type':'image/png'},body:blob});
    const j=await r.json(); if(!r.ok) throw new Error(); S.profile=j.profile; paintAva($('#pfAva')); $('#pfRemove').hidden=false; renderMe();
    res.className='testres ok'; res.textContent='头像已更新';
  }catch(_){ res.className='testres bad'; res.textContent='这张图片读不了，换一张 PNG 或 JPG 试试' }
};
$('#pfRemove').onclick=async()=>{ const j=await api('profile',{profile:{},removeAvatar:true}); S.profile=j.profile; paintAva($('#pfAva')); $('#pfRemove').hidden=true; renderMe(); };
$('#pfSave').onclick=async()=>{
  const prof={...pfDraft, name:$('#pfName').value, callMe:$('#pfCall').value, title:$('#pfTitle').value, org:$('#pfOrg').value,
    industry:$('#pfIndustry').value, bio:$('#pfBio').value, extra:$('#pfExtra').value};
  ['detail','tone','format','language','debate'].forEach(k=>{ if(prof[k]==null) prof[k]='' });
  delete prof.avatar;
  try{ const j=await api('profile',{profile:prof}); S.profile=j.profile; pfDirty=false; renderMe(); toast('个人主页已保存，队友下次干活就会按这个来'); if(S.conv) renderConv(); else renderEmpty(); }
  catch(_){ $('#pfRes').className='testres bad'; $('#pfRes').textContent='保存失败' }
};


$('#editThread').onclick=()=>{
  const c=S.conv; if(!c) return;
  if(c.kind==='hub') return openHubDlg();
  if(c.kind==='dm'){ const m=S.members.find(x=>x.id===c.peer); if(m) openMember(m); return }
  if(c.kind==='group') openGroupDlg(c);
};

// 主脑资料：名字、由哪位队友来当
function openHubDlg(){
  $('#hName').value=(S.settings.mainName||'').trim();
  $('#hName').placeholder='Hola';
  $('#hWho').innerHTML=enabledMembers().filter(m=>m.role!=='helper').map(m=>'<option value="'+m.id+'"'+(m.id===mainId()?' selected':'')+'>'+esc(m.name)+'（'+esc(modelOf(m.id))+'）</option>').join('');
  $('#hRes').textContent=''; $('#hubDlg').showModal();
}
$('#hCancel').onclick=()=>$('#hubDlg').close();
$('#hSave').onclick=async()=>{ const j=await api('settings',{mainName:$('#hName').value,conclusionBy:$('#hWho').value}); if(j.error){ $('#hRes').textContent=j.error; return } $('#hubDlg').close(); toast('主脑资料已保存') };

// 建群 / 改群
let gEdit=null;
function openGroupDlg(c){
  gEdit=c||null;
  $('#gTitle').textContent=c?'群资料':'新建群聊'; $('#gSave').textContent=c?'保存':'建群';
  $('#gName').value=c?c.title:'';
  const sel=new Set(c?gmem(c):[]);
  $('#gPick').innerHTML=enabledMembers().map(m=>'<label class="gp"><input type="checkbox" value="'+m.id+'"'+(sel.has(m.id)?' checked':'')+'>'+stillImg(m.id,28)+'<span><b data-raw>'+esc(nameOf(m.id))+'</b><small>'+(isMain(m.id)?'主脑 · 写结论':m.role==='helper'?'帮手 · 拉进群也参加讨论':'大脑 · 参加讨论')+'</small></span></label>').join('');
  $('#gRes').textContent=''; $('#groupDlg').showModal();
}
$('#gCancel').onclick=()=>$('#groupDlg').close();
$('#gSave').onclick=async()=>{
  const ids=[...$('#gPick').querySelectorAll('input:checked')].map(x=>x.value), name=$('#gName').value.trim();
  const bad=(m)=>{ $('#gRes').className='testres bad'; $('#gRes').textContent=t(m) };
  if(!ids.length) return bad('至少拉一位队友');
  if(gEdit){
    if(name&&name!==gEdit.title) await api('conv/rename',{conv:gEdit.id,title:name});
    const j=await api('group/members',{conv:gEdit.id,members:ids}); if(j.error) return bad(j.error);
    $('#groupDlg').close(); toast('群资料已保存'); return;
  }
  const j=await api('group/new',{title:name,members:ids}); if(j.error) return bad(j.error);
  $('#groupDlg').close(); await openConv(j.id); input.focus();
};

// ---------- 开屏：三颗水银（代表队友）先各自流动、再交融，内容加载好就合成一颗、淡出。启动是"有事发生"，水银可以动
(function(){
  const sp=$('#splash'); if(!sp) return;
  const t0=performance.now(), team=[1,2,3].map(i=>({id:'sp'+i,on:true,join:true}));
  let L=null;
  try{ if(window.Merc){ L=Merc.lights($('#splashMerc')); L.set(team,'idle'); setTimeout(()=>L&&L.set(team,'meet'),200) } }catch(_){ L=null }
  window.hideSplash=()=>{
    if(sp.dataset.going) return; sp.dataset.going='1';
    const wait=Math.max(0,900-(performance.now()-t0));
    setTimeout(()=>{ if(L) L.set(team,'merge'); setTimeout(()=>{ sp.classList.add('out'); setTimeout(()=>{ sp.remove(); L=null },700) },L?500:0) },wait);
  };
  setTimeout(()=>window.hideSplash(),10000); // 后台一直没回话也不能一直挡着
})();
// ---------- V3：背景的液态银、开关里的水银珠、水银按钮（发送、检查更新……），都画在 public/mercury.js 里
/* 新页面：背景和水银珠在 main.tsx 画好了 */ if(window.Merc) Merc.scan(document);
// 提示：鼠标停一下，按钮旁边冒出一小块玻璃（代替系统自带的提示条）。文字就是按钮的 title（i18n 已经翻译过）；只管工具条上的图标
(function(){
  const tip=document.createElement('div'); tip.className='tip'; tip.setAttribute('role','tooltip'); document.body.appendChild(tip);
  let cur=null, timer=0;
  // 放回原来的 title；鼠标停着的时候程序要是改过它（比如"立即重启 / 去下载"），就用新的，不拿旧的盖掉
  const hide=()=>{ clearTimeout(timer); tip.classList.remove('show'); if(cur&&cur.dataset.tipText!=null){ if(!cur.hasAttribute('title')) cur.setAttribute('title',cur.dataset.tipText); delete cur.dataset.tipText } cur=null };
  document.addEventListener('pointerover',e=>{
    const el=e.target.closest&&e.target.closest('[title]');
    if(!el||el===cur||!el.closest('header,aside,.composer,.split .sph,.split .spbar,.under,.upd,.concl-head,.rv,.winctl,.team-row')) return;
    hide(); cur=el; el.dataset.tipText=el.getAttribute('title'); el.removeAttribute('title');
    timer=setTimeout(()=>{
      if(cur!==el||!el.isConnected) return;
      tip.textContent=el.dataset.tipText; tip.classList.add('show');
      const r=el.getBoundingClientRect(), w=tip.offsetWidth, h=tip.offsetHeight;
      let x=r.left+r.width/2-w/2, y=r.bottom+8; if(y+h>innerHeight-6) y=r.top-h-8;
      tip.style.left=Math.max(8,Math.min(innerWidth-w-8,x))+'px'; tip.style.top=y+'px';
    },420);
  });
  document.addEventListener('pointerout',e=>{ if(cur&&(!e.relatedTarget||!cur.contains(e.relatedTarget))) hide() });
  document.addEventListener('pointerdown',hide,true);
})();
// ---------- 设置里的"检查更新"（桌面版外壳 4 起才有；网页版、老外壳不显示这一块）
const UPD = DESKTOP && DESKTOP.shell>=4 && DESKTOP.updates ? DESKTOP.updates : null;
let updBar=null, updLast={status:'idle'};
function updReason(e){
  e=String(e||'');
  if(/HTTP (403|429)/.test(e)) return '访问 GitHub 太频繁，过一会儿再试';
  if(/timeout|abort/i.test(e)) return '连不上 GitHub（网络超时）';
  if(/fetch failed|ENOTFOUND|ECONN|ERR_|network/i.test(e)) return '连不上 GitHub';
  if(/signature|hash|verify/i.test(e)) return '下载的文件没通过签名核对，已丢弃';
  return e;
}
function updRender(u){
  if(u) updLast=u;
  u=updLast; const st=u.status||'idle', v=String(u.version||''), cur=(S.build&&S.build.version)||'';
  $('#sUpdVer').textContent = st==='ready'&&v ? v : cur ? 'v'+cur : '';
  const at=u.at?new Date(u.at).toLocaleTimeString(EN_UI()?'en-US':'zh-CN',{hour:'2-digit',minute:'2-digit'}):'';
  const ST={idle:at?`上次检查 ${at}`:'', checking:'正在检查…', downloading:`发现 ${v}，正在下载并核对签名…`, ready:`${v} 已准备好，重启后生效`, latest:'已经是最新版', 'needs-shell':`${v} 需要下载新的安装包`, error:`没查到：${updReason(u.error)}`};
  $('#sUpdStatus').textContent = ST[st]!=null ? ST[st] : '';
  const b=$('#sUpdBtn'); if(b._mb) b._mb.busy(st==='checking'||st==='downloading');
  b.disabled = st==='checking'||st==='downloading';
  const r=$('#sUpdRestart'); r.hidden = !(st==='ready'||st==='needs-shell');
  r.title = st==='needs-shell' ? '去下载新安装包' : '立即重启'; r.setAttribute('aria-label', r.title);
  r.querySelector('use').setAttribute('href', st==='needs-shell' ? '#i-down' : '#i-power');
  if(updBar) updBar.set(st==='checking'||st==='downloading'||st==='ready' ? st : 'idle');
}
if(UPD){
  UPD.onProgress(u=>updRender(u));
  $('#sUpdBtn').onclick=()=>{ updRender({status:'checking'}); UPD.check().then(updRender).catch(e=>updRender({status:'error',error:e&&e.message})) };
  $('#sUpdRestart').onclick=()=>DESKTOP.updateAnswer(updLast.status==='needs-shell'?'download':'restart');
}
function openUpdField(){
  $('#sUpdField').hidden=!UPD; if(!UPD) return;
  if(!updBar&&window.Merc) updBar=Merc.bar($('#sUpdBar'));
  UPD.state().then(u=>{ if(u) updRender(u) }).catch(()=>{});
  updRender();
  requestAnimationFrame(()=>{ if(window.Merc){ Merc.scan($('#settings')); ['#sUpdBtn','#sUpdRestart'].forEach(s=>{ const b=$(s); if(b._mb) b._mb.redraw() }); if(updBar) updBar.redraw() } });
}
// 新页面：实时消息里和这几块有关的（老页面写在 connect() 里）
function onEvent(ev){
  if(ev.type==='officeCli'){ S.officeCli=ev.officeCli; cliRefresh() }
  if(ev.type==='officeAlert') cliAlert(ev.alert);
  if(ev.type==='mcp'){ if($('#settings').open&&setSec==='connect'&&!(document.activeElement&&document.activeElement.closest('#mcpForm'))) renderMcp() }
  else if(ev.type==='browser'){ renderBrowser() }
  else if(ev.type==='skills'){ if($('#skillsDlg').open) renderSkills() }
  else if(ev.type==='account'){ renderAccount(ev.account) }
  else if(ev.type==='memory'){ if(ev.conv===S.cur&&$('#drawer').classList.contains('show')&&document.activeElement!==$('#memText')){$('#memText').value=ev.memory;$('#memSaved').textContent=t('队友刚更新了记忆')} }
  else if(ev.type==='members'||ev.type==='settings'){ if($('#teamDlg').open) renderTeam() }
  else if(ev.type==='library'){ if(LIB.kind) libReload() }
  else if(ev.type==='msg'){ if(LIB.kind&&(ev.msg.files||ev.msg.attachments)) libReload() }
  else if(ev.type==='hints'){ renderHints() }
}
// 新页面：老页面"输入框"那段里的两件事：Ctrl+N 新建经典对话；Esc 依次收起右侧预览、大图、对话记忆
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='n'){e.preventDefault();$('#newClassic')?$('#newClassic').click():api('conv/new').then(j=>openConv(j.id))} if(e.key==='Escape'){if(!document.querySelector('dialog[open]')&&!$('#split').hidden&&!$('#lightbox').classList.contains('show')&&!$('#drawer').classList.contains('show'))closePreview();$('#lightbox').classList.remove('show');$('#drawer').classList.remove('show');$('#memBtn').classList.remove('on')}},true); // 先于"Esc 关设置页"看（老页面里它也排在前面）
$('#lightbox').onclick=()=>$('#lightbox').classList.remove('show');
// 新页面：打开一个对话以后（老页面写在 openConv 里）：从资料库回到聊天、对话记忆抽屉换成这个对话的、规矩建议
// 2026-12-05：自动回到上次的对话（刚连上后台、断线重连，不是老板点的）不把资料库关掉。以前刚启动就点开图片库，会被晚到的这一步带回聊天页
function onConvOpen(auto){ if(LIB.kind&&!auto) setView('chat'); if($('#drawer').classList.contains('show')&&S.conv) $('#memText').value=S.conv.memory||''; renderHints() }
afterOpen.push(onConvOpen);
// 新页面：后台刚连上（init）时老页面要做的几件事
function onInit(ev){ renderBuild(ev.build); renderAccount(ev.account); whatsNew(); renderBrowser(); if(window.hideSplash) window.hideSplash() }
// 新页面：改名用输入框弹窗（老页面是在侧栏里就地改）
async function renameConv(c){ const v=await ask('重命名\n\n给这个对话起个新名字',{ok:'保存',input:c.title}); if(typeof v==='string'&&v.trim()&&v.trim()!==c.title) await api('conv/rename',{conv:c.id,title:v.trim()}) }

Object.assign(L, { changeFolder, renderBuild, renderAccount, whatsNew, renderBrowser, renderMcp, renderSkills, renderTeam, openTeam, openMember, openProfile, openSkill, openSkills, openProject, distillSkill, goSet, showSet, openLib, libReload, libUploadFiles, openPreview, openPreviewUrl, closePreview, previewTheme, openFileLink, openFolderDlg, openGroupDlg, openHubDlg, convMenu, LIB, onEvent, onInit, setWebMode, syncWeb, webState, renderHints, showRules, showDest, loadDevices });
// 老页面的这几个是全局函数，自动测试（app.test.js）会直接调用：新页面也照样挂在 window 上
Object.assign(window, { api, openConv, goSet, saveMemberRaw, S });
// 后台说"没登录"（别处退出了、被停用）：直接在这一页弹登录，不再跳回老页面
window.__holaLogin = () => renderAccount({ ...(S.account || {}), required: true, user: null });
}
