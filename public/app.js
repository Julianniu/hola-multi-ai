// Hola 界面脚本（原来写在 index.html 里）：对话、侧栏、预览、队友、设置、技能库、个人主页
const $ = (s) => document.querySelector(s);
const BUILTIN_COLORS = { claude: '#FF5A4E', codex: '#22D39A', gemini: '#3D7BFF' };
const colorOf = (id) => (S.members.find(m=>m.id===id)||{}).color || BUILTIN_COLORS[id] || '#8C8FB8';
const enabledMembers = () => S.members.filter(m=>m.enabled);
const S = { convs: [], members: [], settings: {}, profile: {}, skills: [], projects: [], cur: null, conv: null, pending: [], quote: null };
const nodes = new Map();
const store = { get(k){ try{return localStorage.getItem(k)}catch(_){return null} }, set(k,v){ try{localStorage.setItem(k,v)}catch(_){} } };

// ---------- helpers
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function member(id){return S.members.find(m=>m.id===id)||{id,name:id}}
// 队友头像：各家自己的标志（index.html 里的 #v-xxx，画成银色），按名字、接口地址、模型名认；认不出来的用通用圆环
const VENDORS=[['codebuddy',/codebuddy|workbuddy/],['deepseek',/deepseek/],['qwen',/qwen|dashscope|tongyi|bailian/],['kimi',/kimi|moonshot/],['zhipu',/zhipu|bigmodel|glm/],['doubao',/doubao|volces|volcengine/],['minimax',/minimax|abab/],['wenxin',/wenxin|ernie|qianfan|baidu/],['hunyuan',/hunyuan|tencent/],['spark',/xfyun|xinghuo|iflytek|spark/],['yi',/lingyi|01\.ai|\byi-/],['baichuan',/baichuan/],['stepfun',/stepfun|\bstep-\d/],['grok',/grok|x\.ai/],['mistral',/mistral|mixtral|codestral/],['meta',/(^|[^o])llama|meta-/],['claude',/claude|anthropic/],['gemini',/gemini|generativelanguage|antigravity/],['openai',/codex|openai|gpt/],['perplexity',/perplexity|sonar/],['ollama',/ollama|:11434/],['openrouter',/openrouter/],['siliconcloud',/silicon/]];
function vendorOf(m){
  if(!m||!m.id) return 'generic';
  const e=m.edit||{}, p=e.parser||'';
  if(m.builtin){ if(m.id==='claude'||p==='claude-stream') return 'claude'; if(m.id==='codex'||p==='codex-json') return 'openai'; if(m.id==='gemini'||p==='agy-json') return 'gemini'; if(m.id==='codebuddy'||p==='codebuddy-stream') return 'codebuddy' }
  const txt=[m.name,m.id,e.baseUrl,e.model,e.cmd,m.model].join(' ').toLowerCase();
  for(const [v,re] of VENDORS) if(re.test(txt)) return v;
  return p==='claude-stream'?'claude':p==='codex-json'?'openai':p==='agy-json'?'gemini':p==='codebuddy-stream'?'codebuddy':'generic';
}
const vendorSVG=(id)=>`<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#v-${vendorOf(member(id))}"/></svg>`;
const orbHTML=(id,cls)=>`<span class="orb${cls?' '+cls:''}">${vendorSVG(id)}</span>`;
const LOGO='<svg class="logo" viewBox="0 0 256 256" aria-hidden="true"><use href="#hola-logo"/></svg>';
function nameOf(id){return id==='boss'?(S.profile.name||t('你')):id==='system'?t('系统'):id&&id===mainId()?mainName():member(id).name}
const mainId=()=>S.settings.conclusionBy||((S.members.find(m=>m.enabled&&m.role!=='helper')||{}).id);
const mainName=()=>(S.settings.mainName||'').trim()||'Hola';
function fmtTime(ts){return new Date(ts).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}
// ---------- 用量（tokens）
function fmtTok(n){ n=+n||0; return n<1000 ? String(n) : n<1e6 ? (n/1000).toFixed(n<1e4?1:0).replace(/\.0$/,'')+'k' : (n/1e6).toFixed(1).replace(/\.0$/,'')+'M' }
const EN_UI=()=>window.HOLA_LANG==='en';
function usageTip(u){
  const loc=x=>(+x||0).toLocaleString();
  return EN_UI()
    ? `Input ${loc(u.input)} tokens${u.cached?`, of which ${loc(u.cached)} are cached (re-read context, cheaper)`:''}\nOutput ${loc(u.output)} tokens\nOn a subscription this counts toward your plan's quota and isn't billed separately; on an API it's billed at the provider's price.`
    : `输入 ${loc(u.input)} tokens${u.cached?`，其中 ${loc(u.cached)} 是缓存（重复读取的上下文，更省）`:''}\n输出 ${loc(u.output)} tokens\n用订阅时计入订阅额度，不另外收费；用 API 时按服务商的价格计费。`;
}
// 每条回复：用的模型 + 用量
function usageLine(m){
  const parts=[];
  if(m.model) parts.push(esc(m.model) + (m.effort ? ` (${esc(EN_UI()?m.effort:(EFFORT_LABEL[m.effort]||m.effort))})` : ''));
  if(m.usage) parts.push(`<span title="${esc(usageTip(m.usage))}">${EN_UI()?'in':'输入'} ${fmtTok(m.usage.input)} · ${EN_UI()?'out':'输出'} ${fmtTok(m.usage.output)}</span>`);
  // 花费（API 队友按用量和单价算的；订阅制的命令行队友不按次收钱，不显示）
  if(m.cost) parts.push(`<span title="${EN_UI()?'Estimated cost of this reply':'这条回复大约花了多少钱'}">¥${m.cost<0.01?m.cost.toFixed(4):m.cost.toFixed(2)}</span>`);
  return parts.length ? `<span class="usage" data-raw> · ${parts.join(' · ')}</span>` : '';
}
// 本对话里每位队友的用量合计（含整理记忆、整理技能）
function convUsageHTML(){
  const tot={};
  for(const x of (S.conv&&S.conv.messages)||[]) if(x.usage){ const t=tot[x.from]||(tot[x.from]={input:0,cached:0,output:0}); t.input+=x.usage.input||0; t.cached+=x.usage.cached||0; t.output+=x.usage.output||0 }
  const ids=Object.keys(tot); if(!ids.length) return '';
  return `<div class="usage-sum"><b>本对话用量</b>${ids.map(id=>`<div data-raw title="${esc(usageTip(tot[id]))}"><span>${esc(nameOf(id))}</span><span>${EN_UI()?'in':'输入'} ${fmtTok(tot[id].input)} · ${EN_UI()?'out':'输出'} ${fmtTok(tot[id].output)}</span></div>`).join('')}<small>用订阅时计入订阅额度，不另外收费。</small></div>`;
}
function dur(ms){const s=Math.max(0,Math.round(ms/1000));return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')}
function size(n){return n>1e6?(n/1e6).toFixed(1)+' MB':n>1e3?Math.round(n/1e3)+' KB':n+' B'}
function fileUrl(p,dl,cv){return `/files/${cv||S.cur}/${p.split('/').map(encodeURIComponent).join('/')}${dl?'?download':''}`}
function toast(t){const e=$('#toast');e.textContent=t;e.classList.add('show');clearTimeout(e._t);e._t=setTimeout(()=>e.classList.remove('show'),2200)}
// 自己画的确认窗，代替系统自带的 confirm / alert：第一段是标题，空一行之后是说明。
// ask('删除…？\n\n说明', { ok:'删除', tone:'danger' }) → Promise<true/false>；cancel:null 时只有一个按钮（相当于 alert）
const ASK_ICON={update:'<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',danger:'<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',warn:'<path d="M12 3.5l7 2.8v5.5c0 4.3-3 7.6-7 8.7-4-1.1-7-4.4-7-8.7V6.3z"/>',info:'<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.01"/>'};
function ask(msg, o={}){
  const d=$('#askDlg'), full=t(String(msg)), cut=full.indexOf('\n\n');
  const tone=o.tone||'info';
  d.className=tone;
  d.querySelector('.ai').innerHTML=`<svg class="i" viewBox="0 0 24 24">${ASK_ICON[tone]||ASK_ICON.info}</svg>`;
  d.querySelector('h3').textContent = cut<0 ? full : full.slice(0,cut);
  const body=d.querySelector('.ab'); body.textContent = cut<0 ? '' : full.slice(cut+2); body.hidden = cut<0;
  const ok=d.querySelector('[data-ok]'), no=d.querySelector('[data-no]');
  ok.textContent=t(o.ok||'好'); ok.className='btn '+(tone==='danger'?'danger solid':'pri');
  no.hidden = o.cancel===null; no.textContent=t(o.cancel||'取消');
  return new Promise(res=>{
    const done=v=>{ d.onclose=null; if(d.open) d.close(); res(v) };
    ok.onclick=()=>done(true); no.onclick=()=>done(false); d.onclose=()=>res(false);
    d.showModal(); (tone==='danger'?no:ok).focus();
  });
}
async function api(p, body){
  const r = await fetch('/api/'+p,{method:'POST',headers:{'Content-Type':'application/json','X-Hola':'1'},body:JSON.stringify(body||{})});
  let j=null; try{ j=await r.json() }catch(_){}
  if(!r.ok&&!(j&&j.error)) throw new Error('请求失败 '+r.status);
  // 没登录（或在别处被退出了）：后台拒绝写操作，弹登录页
  if(j&&j.login&&typeof renderAccount==='function') renderAccount({...(S.account||{}),required:true,user:null});
  return j||{};
}
function rel(ts){
  const d=Date.now()-ts, m=6e4;
  if(d<m) return '刚刚'; if(d<60*m) return Math.floor(d/m)+' 分钟前';
  const a=new Date(ts), b=new Date(); if(a.toDateString()===b.toDateString()) return fmtTime(ts);
  return (a.getMonth()+1)+'月'+a.getDate()+'日';
}

// ---------- markdown
function mentionRe(){
  const names=enabledMembers().map(m=>m.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).sort((a,b)=>b.length-a.length);
  return new RegExp('@('+[...names,'全员','所有人','大家'].join('|')+')','gi');
}
function inline(s){
  return s.replace(/`([^`\n]+)`/g,(_,c)=>'\u0001'+btoa(unescape(encodeURIComponent(c)))+'\u0001')
    .replace(/\*\*([^*\n]+)\*\*/g,'<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g,'$1<i>$2</i>')
    .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g,(m,t,u)=>linkHTML(t,u))
    .replace(/(^|[\s(（])(https?:\/\/[^\s<)）]+)/g,'$1<a href="$2" target="_blank" rel="noopener">$2</a>')
    .replace(mentionRe(),(m,n)=>{const mm=enabledMembers().find(x=>x.name.toLowerCase()===n.toLowerCase());return `<span class="mention" ${mm?`style="--mc:${mm.color}"`:''}>@${n}</span>`})
    .replace(/\u0001([^\u0001]+)\u0001/g,(_,b)=>'<code>'+decodeURIComponent(escape(atob(b)))+'</code>');
}
// 链接目标：网址照常打开；指向本对话文件夹的路径（绝对路径、file:///、相对路径都行）变成文件链接
function convRel(u){
  u=u.replace(/&amp;/g,'&').replace(/^file:\/+/i,'');
  try{ u=decodeURI(u) }catch(_){}
  u=u.replace(/\\/g,'/');
  if(/^[A-Za-z]:\//.test(u)||u.startsWith('/')){ const k=u.indexOf('/'+S.cur+'/'); if(k<0) return null; u=u.slice(k+S.cur.length+2) }
  u=u.replace(/^\.\//,'');
  if(u.split('/').includes('..')) return null;
  return u; // 空字符串 = 对话文件夹本身
}
function linkHTML(t,u){
  u=u.trim().replace(/^&lt;/,'').replace(/&gt;$/,'').trim();
  if(/^https?:/i.test(u)) return `<a href="${u}" target="_blank" rel="noopener">${t}</a>`;
  const rel=S.cur?convRel(u):null;
  return rel===null ? t : `<a href="#" class="flink" data-file="${esc(rel)}" title="${esc(rel)}">${t}</a>`;
}
function md(src){
  const blocks=[]; let s=String(src||'');
  s=s.replace(/```[^\n]*\n?([\s\S]*?)```/g,(_,c)=>{blocks.push('<pre><code>'+esc(c.replace(/\n$/,''))+'</code></pre>');return '\n\u0000'+(blocks.length-1)+'\u0000\n'});
  const lines=esc(s).split('\n'); const out=[]; let i=0;
  const isRow=l=>/^\s*\|.*\|\s*$/.test(l);
  while(i<lines.length){
    let l=lines[i];
    const blk=l.match(/^\u0000(\d+)\u0000$/); if(blk){out.push(blocks[+blk[1]]);i++;continue}
    if(/^\s*$/.test(l)){i++;continue}
    const h=l.match(/^(#{1,6})\s+(.*)/); if(h){const n=Math.min(5,h[1].length+2);out.push(`<h${n}>${inline(h[2])}</h${n}>`);i++;continue}
    if(/^\s*(-{3,}|\*{3,})\s*$/.test(l)){out.push('<hr>');i++;continue}
    if(isRow(l)&&i+1<lines.length&&/^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i+1])&&lines[i+1].includes('-')){
      const cells=r=>r.trim().replace(/^\||\|$/g,'').split('|').map(c=>inline(c.trim()));
      let t='<table><thead><tr>'+cells(l).map(c=>`<th>${c}</th>`).join('')+'</tr></thead><tbody>'; i+=2;
      while(i<lines.length&&isRow(lines[i])){t+='<tr>'+cells(lines[i]).map(c=>`<td>${c}</td>`).join('')+'</tr>';i++}
      out.push(t+'</tbody></table>');continue;
    }
    if(/^\s*&gt;\s?/.test(l)){const q=[];while(i<lines.length&&/^\s*&gt;\s?/.test(lines[i])){q.push(lines[i].replace(/^\s*&gt;\s?/,''));i++}out.push('<blockquote>'+inline(q.join('<br>'))+'</blockquote>');continue}
    const li=l.match(/^\s*([-*•]|\d+[.、)])\s+/);
    if(li){
      const ordered=/\d/.test(li[1]); const items=[];
      while(i<lines.length){const m=lines[i].match(/^\s*([-*•]|\d+[.、)])\s+(.*)/); if(!m) break; items.push(inline(m[2])); i++;
        while(i<lines.length&&/^\s{2,}\S/.test(lines[i])&&!/^\s*([-*•]|\d+[.、)])\s+/.test(lines[i])){items[items.length-1]+='<br>'+inline(lines[i].trim());i++}}
      out.push(`<${ordered?'ol':'ul'}>`+items.map(x=>`<li>${x}</li>`).join('')+`</${ordered?'ol':'ul'}>`);continue;
    }
    const p=[];
    while(i<lines.length&&!/^\s*$/.test(lines[i])&&!/^(#{1,6})\s|^\u0000\d+\u0000$|^\s*([-*•]|\d+[.、)])\s+|^\s*&gt;/.test(lines[i])&&!(isRow(lines[i])&&p.length===0)){p.push(lines[i]);i++}
    if(p.length) out.push('<p>'+inline(p.join('\n')).replace(/\n/g,'<br>')+'</p>'); else {out.push('<p>'+inline(l)+'</p>');i++}
  }
  return out.join('');
}

// ---------- sidebar
function convRow(c, inProj){
  const lamp=c.running?`<span class="lamp run" style="background:${(c.working||[])[0]?colorOf(c.working[0]):'#fff'}"></span>`:'<span class="lamp"></span>';
  const done=c.status==='done';
  const ck=inProj?`<button class="ck" data-status title="${done?'标为进行中':'标为完成'}" aria-label="${done?'标为进行中':'标为完成'}">${done?'<svg class="i"><use href="#i-check"/></svg>':''}</button>`:'';
  return `<div class="conv${c.id===S.cur?' on':''}${inProj&&done?' done':''}" data-id="${c.id}" role="button" tabindex="0" draggable="true">${inProj?ck:lamp}<span class="t" data-raw>${esc(c.title)}</span>${inProj&&c.running?lamp:''}<button class="x" data-menu title="更多" aria-label="更多"><svg class="i" style="width:15px;height:15px"><use href="#i-dots"/></svg></button></div>`;
}
function renderConvsClassic(){
  const el=$('#convs'); const P=S.projects||[];
  const byP=new Map(P.map(p=>[p.id,[]])); const loose=[];
  for(const c of S.convs){ if(c.project&&byP.has(c.project)) byP.get(c.project).push(c); else loose.push(c) }
  let h=`<div class="sechead" data-dropnew title="把对话拖到这里：新建一个项目放进去"><span>项目</span><button data-newproj title="新建项目" aria-label="新建项目"><svg class="i"><use href="#i-plus"/></svg></button></div>`;
  if(!P.length) h+=`<div class="phint">新建一个项目，把相关的对话归进去（直接把对话拖到上面“项目”这一栏也行），每个对话就是一个任务，进度一目了然。</div>`;
  for(const p of P){
    const list=byP.get(p.id).sort((x,y)=>(x.status==='done')-(y.status==='done'));
    const done=list.filter(c=>c.status==='done').length;
    const col=store.get('hola.pc.'+p.id)==='1';
    h+=`<div class="pzone" data-pid="${p.id}"><div class="proj${col?' col':''}" data-pid="${p.id}"><button class="ph" data-ptoggle><svg class="i"><use href="#i-chev"/></svg><span class="pn" data-raw>${esc(p.name)}</span><small>${done}/${list.length}</small></button><button class="pa" data-pnew title="在这个项目里新建任务" aria-label="在这个项目里新建任务"><svg class="i"><use href="#i-plus"/></svg></button><button class="pa" data-pedit title="编辑项目" aria-label="编辑项目"><svg class="i"><use href="#i-dots"/></svg></button></div>`;
    if(!col) h+=`<div class="ptasks">${list.map(c=>convRow(c,true)).join('')||'<div class="pempty">还没有任务，点 + 新建，或把对话拖进来</div>'}</div>`;
    h+='</div>';
  }
  const today=new Date().toDateString(); let lastGroup='';
  h+=`<div class="sechead" data-dropnone><span>对话</span></div>`;
  if(!loose.length) h+=`<div class="phint">${S.convs.length?'所有对话都归进了项目':'还没有对话'}</div>`;
  h+=loose.map(c=>{ const g=new Date(c.updated).toDateString()===today?'今天':'更早'; const head=g!==lastGroup?`<h6>${g}</h6>`:''; lastGroup=g; return head+convRow(c,false) }).join('');
  el.innerHTML=h;
  el.querySelectorAll('.conv').forEach(d=>{
    d.onclick=e=>{ if(e.target.closest('[data-menu],[data-status]')||e.target.tagName==='INPUT')return; openConv(d.dataset.id); $('#side').classList.remove('show'); };
    d.onkeydown=e=>{ if(e.key==='Enter'&&e.target===d) openConv(d.dataset.id) };
    d.ondblclick=()=>renameInline(d);
    d.ondragstart=e=>{ e.dataTransfer.setData('text/hola-conv',d.dataset.id); e.dataTransfer.effectAllowed='move'; d.classList.add('dragging') };
    d.ondragend=()=>d.classList.remove('dragging');
  });
  el.querySelectorAll('[data-status]').forEach(b=>b.onclick=e=>{ e.stopPropagation(); const c=S.convs.find(x=>x.id===b.closest('.conv').dataset.id); api('conv/status',{conv:c.id,status:c.status==='done'?'doing':'done'}) });
  el.querySelectorAll('[data-menu]').forEach(b=>b.onclick=e=>{ e.stopPropagation(); convMenu(b, S.convs.find(x=>x.id===b.closest('.conv').dataset.id)) });
  el.querySelector('[data-newproj]').onclick=()=>openProject(null);
  el.querySelectorAll('.proj').forEach(row=>{
    const pid=row.dataset.pid, p=P.find(x=>x.id===pid);
    row.querySelector('[data-ptoggle]').onclick=()=>{ store.set('hola.pc.'+pid, row.classList.contains('col')?'':'1'); renderConvs() };
    row.querySelector('[data-pnew]').onclick=async()=>{ store.set('hola.pc.'+pid,''); const {id}=await api('conv/new',{project:pid}); await openConv(id); $('#side').classList.remove('show'); input.focus() };
    row.querySelector('[data-pedit]').onclick=()=>openProject(p);
  });
  el.querySelectorAll('.pzone,[data-dropnone],[data-dropnew]').forEach(z=>{
    let n=0; // 拖过里面的子元素时 dragenter / dragleave 会成对出现，用计数免得高亮一闪一闪
    const conv=(e)=>[...e.dataTransfer.types].includes('text/hola-conv');
    z.ondragenter=e=>{ if(conv(e)){ n++; z.classList.add('drop') } };
    z.ondragover=e=>{ if(conv(e)){ e.preventDefault(); e.dataTransfer.dropEffect='move' } };
    z.ondragleave=()=>{ if(--n<=0){ n=0; z.classList.remove('drop') } };
    z.ondrop=async e=>{
      e.preventDefault(); n=0; z.classList.remove('drop');
      const id=e.dataTransfer.getData('text/hola-conv'); if(!id) return;
      if(z.dataset.dropnew!=null){ openProject(null, id); return }
      api('conv/project',{conv:id,project:z.dataset.pid||null});
    };
  });
  renderCrumb();
}
function renderCrumb(){
  const c=S.convs.find(x=>x.id===S.cur); const p=c&&c.project&&(S.projects||[]).find(x=>x.id===c.project);
  const b=$('#crumb'); b.hidden=!p; if(p){ b.textContent=p.name+' /'; b.onclick=()=>openProject(p) }
}
function closeMenu(){ $('#cmenu').classList.remove('show') }
document.addEventListener('click',e=>{ if(!e.target.closest('#cmenu')) closeMenu() });
window.addEventListener('blur',closeMenu);
function convMenu(btn, c){
  const m=$('#cmenu'); const P=S.projects||[];
  m.innerHTML=`<small>移到项目</small>${P.map(p=>`<button data-mv="${p.id}" class="${c.project===p.id?'on':''}"><span class="pnm" data-raw>${esc(p.name)}</span></button>`).join('')}<button data-mv="" class="${c.project?'':'on'}">不放进项目</button><button data-mvnew>新建项目并移入…</button><hr>
    <button data-st>${c.status==='done'?'标为进行中':'标为完成'}</button><button data-rn>重命名</button><hr><button data-dl class="danger">删除对话</button>`;
  const r=btn.getBoundingClientRect(); m.classList.add('show');
  const mh=m.offsetHeight, mw=m.offsetWidth;
  m.style.left=Math.min(r.left, innerWidth-mw-8)+'px'; m.style.top=(r.bottom+4+mh>innerHeight? Math.max(8,r.top-mh-4) : r.bottom+4)+'px';
  m.querySelectorAll('[data-mv]').forEach(b=>b.onclick=()=>{ closeMenu(); api('conv/project',{conv:c.id,project:b.dataset.mv||null}) });
  m.querySelector('[data-mvnew]').onclick=()=>{ closeMenu(); openProject(null, c.id) };
  m.querySelector('[data-st]').onclick=()=>{ closeMenu(); api('conv/status',{conv:c.id,status:c.status==='done'?'doing':'done'}) };
  m.querySelector('[data-rn]').onclick=()=>{ closeMenu(); const d=$('#convs').querySelector(`.conv[data-id="${c.id}"]`); if(d) renameInline(d) };
  m.querySelector('[data-dl]').onclick=async()=>{ closeMenu();
    if(!await ask(`彻底删除「${c.title}」？\n\n聊天记录、对话记忆、附件和队友做出来的文件都会一起永久删除，无法恢复。`,{ok:'删除',tone:'danger'}))return;
    await api('conv/delete',{conv:c.id}); if(S.cur===c.id){S.cur=null;S.conv=null;store.set('hola.cur','');renderConv()} };
}
let editingProj=null, projMoveConv=null;
function openProject(p, moveConv){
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
function renameInline(d){
  const c=S.convs.find(x=>x.id===d.dataset.id); const t=d.querySelector('.t');
  const inp=document.createElement('input'); inp.value=c.title; t.replaceWith(inp); inp.focus(); inp.select();
  const done=async ok=>{ if(ok&&inp.value.trim()&&inp.value.trim()!==c.title) await api('conv/rename',{conv:c.id,title:inp.value.trim()}); else renderConvs(); };
  inp.onkeydown=e=>{ if(e.key==='Enter')done(true); if(e.key==='Escape')done(false) };
  inp.onblur=()=>done(true);
}

// ---------- lights / members
// 顶栏"在线"那颗水银（mercury.js）：每位队友一滴。平时各自分开慢慢流动；开会时参会的几滴融了又分；
// 得出共识（写结论时、结论刚出来的 12 秒里）融成一滩，然后慢慢分开。帮手、这次没选上的、不在线的不参与融合。
let LM=null;
function syncLights(cs, working, act, list){
  if(!window.Merc) return;
  if(!LM){ LM=Merc.lights($('#lightsMerc')); $('#lights').classList.add('merc') }
  const ph=cs&&cs.phase;
  let mode='idle';
  if(working.length&&(ph==='initial'||ph==='discuss')) mode='meet';
  else if(working.length&&ph==='conclusion') mode='merge';
  else {
    const lc=S.conv&&[...S.conv.messages].reverse().find(x=>x.reason==='conclusion');
    const left=lc&&lc.status==='done'&&lc.consensus&&lc.endedAt ? 12000-(Date.now()-lc.endedAt) : 0;
    clearTimeout(syncLights._t);
    if(left>0){ mode='merge'; syncLights._t=setTimeout(renderLights,left+50) }
  }
  LM.set(list.map(m=>({id:m.id,color:m.color,on:!!m.online,join:act.includes(m.id)&&m.role!=='helper'&&!!m.online})), mode);
}
function renderLights(){
  const cs = S.conv && S.convs.find(c=>c.id===S.cur);
  const working = (cs && cs.working) || [];
  const act=activeFor(cs), list=enabledMembers(), n=list.length;
  const r=n<=1?0:n===2?5:n===3?6.2:7.5, rad=n<=3?8.5:n<=5?7:6;
  $('#lightsSvg').innerHTML=list.map((m,i)=>{
    const a=-Math.PI/2+(2*Math.PI*i)/Math.max(n,1), x=20+r*Math.cos(a), y=16+r*Math.sin(a);
    const cls=!m.online?'off':working.includes(m.id)?'work':working.length||!act.includes(m.id)?'dim':'';
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rad}" fill="#9AA0A9" class="${cls}"/>`;
  }).join('');
  syncLights(cs, working, act, list);
  const on=list.filter(m=>m.online).length;
  const PH={initial:'各自思考中',discuss:'内部讨论中',conclusion:'整理结论中',decided:'按你的拍板分工中',memory:'整理记忆中',skill:'整理技能中'};
  $('#whoText').textContent = working.length ? (PH[cs.phase] || (working.length>1?`${working.length} 位在干活`:`${member(working[0]).name} 在干活`))
    : list.some(m=>m.problem==='检查中…') ? '检查中' : `${on}/${n} 在线`;
  $('#memberPop').innerHTML = list.map(m=>`<div class="mem-row">${orbHTML(m.id,m.online?'':'off')}<div><b>${esc(m.name)}</b>${m.type==='api'?' · API':m.access==='full'?' · 完全权限':m.readOnly?' · 只读':''}<p>${esc(m.strengths)}</p><p class="${m.online?'':'bad'}">${m.online?'在线 '+esc(m.version||''):esc(m.problem||'不在线')}${m.model&&m.model!==m.version?` · <span data-raw>${esc(m.model)}</span>`:''}</p>${S.cards&&S.cards[m.id]&&S.cards[m.id].line?`<p class="card" data-raw>${esc(S.cards[m.id].line)}</p>`:''}${S.cards&&S.cards[m.id]&&S.cards[m.id].health?healthLine(S.cards[m.id].health):''}</div></div>`).join('') +
    convUsageHTML() +
    `<div style="padding:6px 8px 4px;display:flex;gap:6px"><span class="btn" id="popRecheck" role="button">重新检查</span><span class="btn" id="popTeam" role="button">管理队友</span></div>`;
  const pt=$('#popTeam'); if(pt) pt.onclick=e=>{e.stopPropagation();$('#memberPop').classList.remove('show');openTeam()};
  const rc=$('#popRecheck'); if(rc) rc.onclick=e=>{e.stopPropagation();api('recheck');toast('正在重新检查队友')};
  renderUnder();
}
$('#lights').onclick=e=>{ if(e.target.closest('.pop'))return; const show=!$('#memberPop').classList.contains('show'); $('#memberPop').classList.toggle('show'); if(show) fetch('/api/cards').then(r=>r.json()).then(j=>{ S.cards=j.cards||{}; renderLights() }).catch(()=>{}) };
document.addEventListener('click',e=>{ if(!e.target.closest('#lights')) $('#memberPop').classList.remove('show'); if(!e.target.closest('.composer')) hideMpop(); });

function activeFor(c){ const all=enabledMembers().map(m=>m.id); return c&&Array.isArray(c.active)? all.filter(id=>c.active.includes(id)) : all }
function renderUnder(){
  const cs = S.conv && S.convs.find(c=>c.id===S.cur), act=activeFor(cs);
  const hint = '发送：主脑回答 · 开会讨论：大脑们讨论出团队结论 · @ 某人：按 @ 的顺序来';
  $('#under').innerHTML = `<span class="lbl">参与</span>` + enabledMembers().map(m=>{
    const on=act.includes(m.id);
    return `<button class="part${on?'':' off'}${m.online?'':' down'}" style="--mc:${m.color}" data-part="${m.id}" data-orb title="${on?'点一下：这次不让 Ta 参与':'点一下：让 Ta 参与'}${m.online?'':'（不在线）'}">${orbHTML(m.id)}<span>${esc(m.name)}</span>${m.role==='helper'?'<em>帮手</em>':''}</button>`;
  }).join('') + folderChip() + `<span class="hint">${hint}</span>`;
  $('#dirChip').onclick=()=>$('#dirBtn').click();
  $('#under').querySelectorAll('[data-part]').forEach(b=>b.onclick=async()=>{
    const id=await ensureConv(); const c=S.convs.find(x=>x.id===id); let a=activeFor(c);
    a = a.includes(b.dataset.part) ? a.filter(x=>x!==b.dataset.part) : [...a,b.dataset.part];
    if(c) c.active=a; renderUnder(); renderLights();
    await api('conv/active',{conv:id,active:a});
  });
}

// ---------- conversation view
// auto（2026-12-05）：不是老板点的（刚连上后台、断线重连时自动回到上次的对话）——这时候资料库开着就让它开着
async function openConv(id, auto){
  if(!auto) setView('chat');
  // 待发送的附件是传到上一个对话里的：换对话时清掉，免得带到别的对话里找不到文件
  if(id!==S.cur && (S.pending.length||S.quote)){ S.pending=[]; S.quote=null; renderTray(); updateSend() }
  S.cur=id; store.set('hola.cur',id||''); nodes.clear(); S.conv=null; S.kids=new Map(); renderDingArrivals(); markSeen(id); renderConvs();
  if(!id){renderConv();return}
  const r=await fetch('/api/conv/'+id); if(!r.ok){S.cur=null;renderConv();return}
  const loaded=await r.json(); if(S.cur!==id)return;
  S.conv=loaded; S.kids=new Map((S.conv.children||[]).map(k=>[k.id,k])); renderConv();
  if($('#drawer').classList.contains('show')) {memoryPanel.mount(S.conv);memoryPanel.showContext();}
}
function renderConvAfter(){ renderUnder() }
function renderConvCore(){
  const feed=$('#feed'); feed.innerHTML=''; nodes.clear();
  $('#title').textContent = S.conv ? S.conv.title : 'HolaBot';
  if(typeof renderFolderTag==='function') renderFolderTag();
  if(!S.conv||!S.conv.messages.length){ renderEmpty(); } else { S.conv.messages.forEach(m=>putMsg(m)); scrollDown(); }
  renderLights(); renderRun(); updateSend(); renderUnder(); renderBoard(); renderHints();
}
function renderEmpty(){
  const k=S.conv&&S.conv.kind;
  if(k==='dm'||k==='hub') return renderEmptyIM(k);
  const tries=['新品耳机首发，定价 399 还是 499 更合适？说说理由',
    '@Gemini 先查最近耳机类小红书爆款笔记的风格，@Claude 再据此写 5 篇文案，@Codex 最后整理成 Excel 表',
    '我发了一张竞品海报，大家分别从文案、视觉、卖点三个角度点评一下',
    '@Codex 做一个网页小工具：输入活动预算和达人报价，自动算出投放组合'];
  $('#feed').innerHTML=`<div class="empty"><svg class="glow" viewBox="0 0 256 256" aria-hidden="true"><use href="#hola-logo"/></svg>
    <h2>${S.profile.callMe?esc(S.profile.callMe)+'，':''}今天让大家一起做什么？</h2>
    <p>直接发送，由主脑回答，最快。值得多想想的问题，点输入框旁三个圆圈的「开会讨论」按钮：几位大脑各自独立作答，再讨论、互相挑战，形成共识后给你一个团队结论。想指定谁做、按什么顺序做，就用 @。图片和文件可以直接拖进来或粘贴。</p>
    <div class="team">${enabledMembers().map(m=>`<div><b>${orbHTML(m.id,'sm')}${esc(m.name)}</b><span>${esc(m.strengths)}</span></div>`).join('')}</div>
    <div class="tries">${tries.map(t=>`<button>${esc(t)}</button>`).join('')}</div></div>`;
  $('#feed').querySelectorAll('.tries button').forEach(b=>b.onclick=()=>{input.value=b.textContent;autoGrow();updateSend();input.focus()});
}
const scroller=$('#scroll');
function nearBottom(){return scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<160}
function scrollDown(){scroller.scrollTop=scroller.scrollHeight}

const KIND={think:'思考',tool:'动作',result:'结果',log:'日志',error:'出错',say:'说'};
// 平时不给老板看后台过程，用工地黑话包装一下；设置里打开"显示后台过程"才显示原始步骤
const showProc=()=>!!S.settings.showProcess;
const FUN={
  zh:{think:['琢磨中','抓耳挠腮中','盯着天花板想事中','灵光一闪中'],read:['翻资料中','埋头看文件中','戴上老花镜中'],web:['上网冲浪中','出门打听消息中'],
      write:['搬砖中','码字中','砌墙中'],build:['打螺丝中','抡锤子中','拧扳手中','焊接中'],stuck:['被卡住了，换个姿势再来','撞墙了，揉揉头继续'],
      reply:['组织语言中','打草稿中'],idle:['摸鱼中（其实在等结果）','去厕所了，马上回来','泡杯茶先','伸个懒腰']},
  en:{think:['Pondering','Scratching head','Staring at the ceiling','Lightbulb moment'],read:['Digging through files','Reading the fine print','Putting on reading glasses'],web:['Surfing the web','Asking around'],
      write:['Hauling bricks','Typing away','Laying bricks'],build:['Tightening screws','Swinging the hammer','Turning the wrench','Welding'],stuck:['Hit a snag, trying another way','Bumped into a wall, carrying on'],
      reply:['Finding the words','Drafting'],idle:['Slacking off (actually waiting)','Bathroom break, back soon','Making a cup of tea','Stretching']}
};
function stepCat(it){
  if(it.k==='think') return 'think';
  if(it.k==='error') return 'stuck';
  const x=it.t||'';
  if(/^(读取|查找文件|搜索内容)/.test(x)) return 'read';
  if(/^(联网搜索|打开网页|浏览网页)/.test(x)) return 'web';
  if(/^(写入|修改|记入)/.test(x)) return 'write';
  return 'build';
}
function funLabel(m){
  const L=FUN[window.HOLA_LANG==='en'?'en':'zh'];
  const steps=(m.process||[]).filter(x=>x.k==='think'||x.k==='tool'||x.k==='error');
  const lastTs=Math.max(m.startedAt||0,...(m.process||[]).map(x=>x.ts||0));
  const idle=Date.now()-(lastTs||Date.now());
  let cat = !steps.length ? (m.text ? 'reply' : 'think') : idle>45000 ? (m.text ? 'reply' : 'idle') : stepCat(steps[steps.length-1]);
  const pool=L[cat]; const i = cat==='idle' ? Math.floor(idle/20000) : steps.length;
  return pool[i%pool.length];
}
function friendlyErr(text){
  return String(text||'').replace(/\n\n(错误信息：|Error:)\n[\s\S]*?(?=\n\n(常见原因|Common causes)|$)/,'');
}
function stepHTML(it){return `<div class="step ${it.k}"><span class="k">${KIND[it.k]||''}</span><span data-raw>${esc(it.t)}</span></div>`}
// 附件和队友做的文件（学 Codex）：图片、视频是一排一样大的缩略图；其他文件是小卡片（类型色块 + 名字 + 大小），
// 点卡片在右边预览（不能预览的用电脑上的软件打开），下载、打开所在位置这些按钮鼠标移上去才出现
const FT=[[/^pdf$/,'pdf'],[/^pptx?$|^key$/,'ppt'],[/^docx?$|^rtf$|^pages$/,'doc'],[/^xlsx?$|^csv$|^tsv$|^numbers$/,'xls'],[/^(zip|rar|7z|tar|gz)$/,'zip'],[/^(md|txt|json|log)$/,'txt']];
function fileKind(f){
  const ext=(f.name.match(/\.([A-Za-z0-9]{1,8})$/)||[,''])[1].toLowerCase();
  const k=f.video?'vid':f.audio?'aud':(FT.find(x=>x[0].test(ext))||[,'etc'])[1];
  return {ext, k, label:(ext||'FILE').slice(0,4).toUpperCase()};
}
function filesHTML(list, boss, conv){
  if(!list||!list.length) return '';
  const icon=(n)=>`<svg class="i"><use href="#i-${n}"/></svg>`;
  const cvOf=f=>f.conv||conv||S.cur;
  const acts=f=>`<span class="aa"><a href="${fileUrl(f.path,true,cvOf(f))}" title="下载">${icon('down')}</a><button data-reveal="${esc(f.path)}" data-pconv="${cvOf(f)}" title="在文件夹中显示">${icon('folder')}</button></span>`;
  const tiles=list.filter(f=>f.image||f.video), cards=list.filter(f=>!f.image&&!f.video);
  const tile=f=>f.image
    ? `<div class="tile"><a class="tm" href="${fileUrl(f.path,false,cvOf(f))}" data-img="${fileUrl(f.path,false,cvOf(f))}" data-rel="${esc(f.path)}" data-pconv="${cvOf(f)}" title="${esc(f.name)}"><img src="${fileUrl(f.path,false,cvOf(f))}" alt="${esc(f.name)}" loading="lazy"></a>${acts(f)}</div>`
    : `<div class="tile vid"><button class="tm" data-preview="${esc(f.path)}" data-pconv="${cvOf(f)}" title="${esc(f.name)}"><video muted preload="metadata" src="${fileUrl(f.path,false,cvOf(f))}#t=0.1"></video><span class="play"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></span><small>${size(f.size||0)}</small></button>${acts(f)}</div>`;
  const card=f=>{ const t=fileKind(f), pv=f.preview||f.audio;
    return `<div class="att"><button class="am" data-pconv="${cvOf(f)}" ${pv?`data-preview="${esc(f.path)}" title="预览"`:`data-reveal="${esc(f.path)}" title="打开"`}><span class="ft ${t.k}" data-raw>${esc(t.label)}</span><span class="an"><b data-raw>${esc(f.name)}</b><small data-raw>${esc(t.ext?t.ext.toUpperCase()+' · ':'')}${size(f.size||0)}</small></span></button>${acts(f)}</div>` };
  return `<div class="files${boss?' mine':''}">${tiles.length?`<div class="tiles">${tiles.map(tile).join('')}</div>`:''}${cards.length?`<div class="cards">${cards.map(card).join('')}</div>`:''}</div>`;
}
// 讨论没谈拢时，结论下面列出方案让老板拍板
function decideHTML(m){
  if(!m.awaitDecision) return '';
  const open=!m.decided, opts=m.options||[];
  const head = open ? `<div class="decide-h">请你拍板</div>` : m.decided==='other' ? '' : `<div class="decide-h done">${m.decided==='custom'?'你已拍板，队友按你的话执行':'你已拍板，队友按这个方案执行'}</div>`;
  const list = opts.map(o=>`<button class="opt${m.decided===o.key?' on':''}" ${open?`data-decide="${m.id}" data-key="${esc(o.key)}"`:'disabled'}><b>${esc(o.key)}</b><span data-raw>${esc(o.text)}</span></button>`).join('');
  const hint = open ? `<small>${opts.length?'点一个方案，或者直接在下面输入框里说你的决定（不用 @）。':'直接在下面输入框里说你的决定（不用 @）。'}</small>` : '';
  return `<div class="decide${open?' open':''}">${head}${list}${hint}</div>`;
}
// 开工确认卡：主脑 / 团队结论要派活时，先列出分工，老板点"开工"才动（之后全自动）
function planHTML(m){
  const p=m.plan; if(!p) return '';
  const open=p.status==='proposed';
  const head=open?'分工方案，等你开工':{approved:'已开工',cancelled:'没有开工',changed:'你提了修改意见，正在调整',dropped:'方案没用上'}[p.status]||'';
  const steps=(p.steps||[]).map(s=>`<div class="pstep" style="--mc:${colorOf(s.member)}"><i></i><b>${esc(nameOf(s.member))}</b><span data-raw>${esc(s.task||'按上面说的分工')}</span></div>`).join('');
  const btns=open?`<div class="pbtns"><button class="btn pri" data-plan="${m.id}" data-act="go">开工</button><button class="btn" data-plan="${m.id}" data-act="cancel">先不做</button></div><small>开工后接力、验收、返工都自动进行，不再问你。想改分工，直接在下面输入框里说（不用 @）。</small>`:'';
  return `<div class="plan${open?' open':''}"><div class="decide-h${open?'':' done'}">${head}</div>${steps}${btns}</div>`;
}

// ---------- 任务板：这件事拆成了哪几步、谁在做、做到哪（输入框上方）
const B_REASON={main:'主脑',mention:'点名',handoff:'接力',review:'验收',fix:'返工',replan:'调整',decided:'执行',discuss:'开会'};
const B_STATUS={queued:'排队',running:'进行中',done:'完成',error:'出错',cancelled:'已取消',skipped:'跳过',stopped:'中断'};
let boardFold=store.get('hola.boardFold')==='1';
function renderBoardBase(){
  const el=$('#board'), b=S.conv&&S.conv.board, items=(b&&b.items)||[];
  const open=items.filter(x=>x.status==='queued'||x.status==='running');
  // 只有主脑一步就答完的小事不显示；分了几步、或者还有没做完的才显示
  if(!items.length||(items.length<2&&!open.length)){ el.hidden=true; el.innerHTML=''; return }
  el.hidden=false;
  const n=(s)=>items.filter(x=>x.status===s).length;
  const sum=[n('running')&&`<span>进行中 ${n('running')}</span>`,n('queued')&&`<span>排队 ${n('queued')}</span>`,n('done')&&`<span>完成 ${n('done')}</span>`].filter(Boolean).join(' · ');
  const log=((b.log)||[]).slice(-3).map(l=>`<div class="blog" data-raw>${esc(l.t)}</div>`).join('');
  el.innerHTML=`<div class="bhead"><b>任务板</b><span class="bsum">${sum}</span>${b.plan&&b.plan.status==='approved'?'<span class="bplan">方案已确认</span>':''}<button class="ibtn" id="boardFold" title="${boardFold?'展开':'收起'}" aria-label="${boardFold?'展开':'收起'}"><svg class="i chev${boardFold?'':' up'}"><use href="#i-chev"/></svg></button></div>`+
    (boardFold?'':`<div class="bitems">${items.map(x=>`<button class="bitem s-${x.status}" data-bitem="${x.id}" style="--mc:${colorOf(x.member)}" ${x.status==='queued'||x.status==='running'?'':'tabindex="-1"'}><i></i><span class="who">${x.reason==='discuss'?'大家':esc(nameOf(x.member))}</span><em>${B_REASON[x.reason]||''}</em><span class="what" data-raw>${esc(x.title||'')}</span><span class="st">${x.status==='running'&&x.start?`<span class="timer" data-start="${x.start}">${dur(Date.now()-x.start)}</span>`:B_STATUS[x.status]||''}</span>${x.note?`<span class="bnote" data-raw>${esc(x.note)}</span>`:''}</button>`).join('')}</div>${log}`);
  $('#boardFold').onclick=()=>{ boardFold=!boardFold; store.set('hola.boardFold',boardFold?'1':''); renderBoard() };
  el.querySelectorAll('[data-bitem]').forEach(btn=>btn.onclick=e=>boardMenu(btn, items.find(x=>x.id===btn.dataset.bitem)));
}
// 点任务板上的一项：没开始的可以改派、取消；正在做的可以取消
function boardMenu(btn, it){
  document.querySelectorAll('.bmenu').forEach(x=>x.remove());
  if(!it||!['queued','running'].includes(it.status)) return;
  const cs=S.convs.find(c=>c.id===S.cur), act=activeFor(cs).filter(id=>id!==it.member&&member(id).online);
  const menu=document.createElement('div'); menu.className='bmenu';
  menu.innerHTML=(it.status==='queued'&&it.reason!=='discuss'&&act.length?`<div class="bml">改派给</div>`+act.map(id=>`<button data-to="${id}" style="--mc:${colorOf(id)}"><i></i>${esc(nameOf(id))}</button>`).join(''):'')+`<button data-cancel class="danger">${it.status==='running'?'取消这一项（让 Ta 停下）':'取消这一项'}</button>`;
  btn.after(menu);
  menu.querySelectorAll('[data-to]').forEach(b=>b.onclick=async()=>{ menu.remove(); const j=await api('board/reassign',{conv:S.cur,item:it.id,member:b.dataset.to}); if(j.error) toast(j.error) });
  menu.querySelector('[data-cancel]').onclick=async()=>{ menu.remove(); const j=await api('board/cancel',{conv:S.cur,item:it.id}); if(j.error) toast(j.error) };
  setTimeout(()=>document.addEventListener('click',function off(e){ if(!menu.contains(e.target)){ menu.remove(); document.removeEventListener('click',off) } }),0);
}

function msgHTML(m, conv){
  const running=m.status==='running';
  if(m.from==='system'&&m.taskRef) return taskCardHTML(m, conv);
  if(m.from==='system'&&m.meetingRef) return meetCardHTML(m, conv);
  if(m.from==='system'&&!m.divider) return `<div class="sys">${esc(m.text)}</div>`;
  if(m.reason==='memory'){
    // 后台整理的记忆：整理中、没变化、没成功都不打扰老板，只在真的记下了东西时留一行
    if(m.quiet&&(running||!m.memoryChanged)) return '<div class="memline" style="display:none"></div>';
    if(running) return `<div class="memline"><svg class="i"><use href="#i-brain"/></svg><span class="beam" style="color:${colorOf(m.from)}"></span>${esc(nameOf(m.from))} 正在整理对话记忆…</div>`;
    return `<div class="memline${m.status==='error'?' err':''}" style="--mc:${colorOf(m.from)}"><svg class="i"><use href="#i-brain"/></svg><span>${m.memoryChanged?'<b>对话记忆已更新</b>'+(window.HOLA_LANG==='en'?': ':'：'):''}<span data-raw>${esc(m.text)}</span></span>${m.memoryChanged?'<span class="link" data-openmem>查看</span>':''}</div>`;
  }
  if(m.reason==='describe'){
    if(running) return `<div class="memline"><svg class="i"><use href="#i-image"/></svg><span class="beam" style="color:${colorOf(m.from)}"></span>${esc(nameOf(m.from))} 正在帮看不到图片的队友看图…</div>`;
    if(m.status!=='done') return `<div class="memline err"><svg class="i"><use href="#i-image"/></svg><span data-raw>${esc(m.text)}</span></div>`;
    return `<div class="memline" style="--mc:${colorOf(m.from)}"><svg class="i"><use href="#i-image"/></svg><span><b>图片说明已写好</b>${window.HOLA_LANG==='en'?': ':'：'}<span data-raw>${esc(m.text)}</span>${window.HOLA_LANG==='en'?` (by ${esc(nameOf(m.from))}, for teammates who can't see images)`:`（${esc(nameOf(m.from))} 看图后写的，给看不到图片的队友）`}</span></div>`;
  }
  if(m.reason==='skill'){
    if(running) return `<div class="memline"><svg class="i"><use href="#i-book"/></svg><span class="beam" style="color:${colorOf(m.from)}"></span>${esc(nameOf(m.from))} 正在把这次的做法整理成技能…</div>`;
    if(m.status!=='done') return `<div class="memline err"><svg class="i"><use href="#i-book"/></svg><span data-raw>${esc(m.text)}</span></div>`;
    return `<div class="memline" style="--mc:${colorOf(m.from)}"><svg class="i"><use href="#i-book"/></svg><span><b>${m.skillUpdated?'技能已更新':'已存为技能'}</b>${window.HOLA_LANG==='en'?': ':'：'}<b data-raw>${esc(m.skillName||'')}</b>${m.text?` · <span data-raw>${esc(m.text)}</span>`:''}</span><span class="link" data-openskill="${esc(m.skillId||'')}">查看</span></div>`;
  }
  // 聊天模式里主脑叫 Hola（可改名）：分隔线里写的是它背后模型的名字，换成主脑的名字
  if(m.from==='system'&&m.divider){ const raw=member(mainId()).name, cv=S.convs.find(x=>x.id===(conv||S.cur))||S.conv||{}, txt=(cv.kind||cv.parent)&&raw&&raw!==mainName()?String(m.text).split('由 '+raw+' ').join('由 '+mainName()+' ').split(raw+' 的回答').join(mainName()+' 的回答'):m.text; return `<div class="divider"><span><i></i>${esc(txt)}</span></div>` }
  const tag = m.from==='boss' ? '' : ({main:'主脑',review:'验收',mention:'被你点名',handoff:`${esc(nameOf(m.by))} 交给 Ta`,initial:'独立作答',discuss:`讨论 · 第 ${m.round} 轮`,conclusion:'',decided:'按你的拍板执行',all:'依次发言',fix:'自查返工',replan:'按你的新要求调整',report:'事项结果'})[m.reason]||'';
  // 退回重做是一个红色小标签；通过时在正文上面流出一个水银对勾
  const reviewTag = m.reason==='review'&&m.status==='done'&&m.review==='redo' ? `<span class="review redo">退回重做</span>` : '';
  const passed = m.reason==='review'&&m.status==='done'&&(m.review==='pass'||m.review==='fixed');
  const reviewHead = passed ? `<div class="rv"><canvas class="merc" data-merc="check" data-state="pass" data-colors="#22D39A" data-key="${esc(m.id)}" data-ts="${m.endedAt||''}" aria-hidden="true"></canvas><b class="review ${m.review}">${m.review==='pass'?'验收通过':'改好后通过'}</b>${m.skillHint&&m.status==='done'?`<button class="save-skill" data-saveskill="${m.id}" title="这次的做法验收通过了：存成技能，下次同类的活直接照着做"><svg class="i"><use href="#i-book"/></svg>存为技能</button>`:''}</div>` : '';
  const stance = m.reason==='discuss'&&m.status==='done'&&m.stance ? `<span class="stance ${m.stance}">${m.stance==='agree'?'同意':'有异议'}</span>` : '';
  const concl = m.reason==='conclusion';
  const conclHead = concl&&!running ? `<div class="concl-head">${LOGO}团队结论<small>${m.consensus?'大家达成共识':m.awaitDecision?(m.decided?'老板已拍板':'仍有分歧，等你拍板'):'仍有分歧，已写明'}</small>${m.status==='done'?`<button class="save-skill" data-saveskill="${m.id}" title="把这次的做法沉淀到技能库，下次同类任务直接用"><svg class="i"><use href="#i-book"/></svg>存为技能</button>`:''}</div>` : '';
  let body;
  const WK={main:'思考中',review:'验收中',handoff:'接手中',initial:'独立思考中',discuss:'读队友的观点，思考中',conclusion:'整理团队结论',decided:'按你的拍板分工',fix:'返工中',replan:'调整中'};
  const sp=showProc(), anySteps=(m.process||[]).some(x=>x.k!=='say');
  const wlabel = !sp&&anySteps ? `<span class="lbl" data-raw data-fun="${m.id}">${esc(funLabel(m))}</span>` : `<span class="lbl">${WK[m.reason]||'正在做'}</span>`;
  // 边写边显示：队友正在写的字（服务器每 0.25 秒推一次），写完换成正式回复
  if(running&&!m.text) body=`<div class="working"><span class="beam"></span>${wlabel} · <span class="timer" data-start="${m.startedAt}">${dur(Date.now()-m.startedAt)}</span></div>`+(m.draft?`<div class="md draft" data-raw>${md(m.draft)}</div>`:'');
  else body=conclHead+reviewHead+`<div class="md" data-raw>${md(m.status==='error'&&!sp?friendlyErr(m.text):m.text)}</div>`+decideHTML(m)+planHTML(m)
    // 主脑的回答下面：老板觉得需要，再请大家开会
    +(m.reason==='main'&&m.status==='done'&&!m.escalated?`<button class="escalate" data-escalate="${m.id}" title="其他大脑先各自独立作答，再和主脑一起讨论出团队结论">让大家讨论一下</button>`:'')
    +(m.replanned?`<div class="mnote">已转到「<span data-raw>${esc(m.replanned.title)}</span>」那件事，按新要求调整</div>`:'')
    +(m.newMates||[]).map(x=>`<div class="nmcard">${stillImg(x.id,34)}<span class="nmt"><b><span>已新建</span> <span data-raw>${esc(x.name)}</span></b><small><span>底座</span> <span data-raw>${esc(x.base)}${x.model?' · '+esc(x.model):''}</span></small></span><button type="button" class="btn pri small" data-gomate="${esc(x.id)}">去私聊</button></div>`).join('')
    +(m.meetingRef&&m.from!=='system'?`<button class="linkbtn" data-openmeet="${m.meetingRef.group}">看讨论过程</button>`:'');
  const last=m.process.length?m.process[m.process.length-1]:null;
  const latest = !running ? '' : sp ? (last?`<div class="latest" data-raw>${esc(t(KIND[last.k]||''))}　${esc(last.t.split('\n')[0])}</div>`:'') : (m.text?`<div class="latest" data-raw data-fun="${m.id}">${esc(funLabel(m))}</div>`:'');
  const steps=m.process.filter(it=>it.k!=='say');
  const proc=!sp ? (!running&&m.endedAt&&m.startedAt&&m.from!=='boss'?`<div class="took">${window.HOLA_LANG==='en'?'Worked for ':'忙活了 '}${dur(m.endedAt-m.startedAt)}${usageLine(m)}</div>`:'') : steps.length?`<details class="proc"><summary><svg class="i"><use href="#i-chev"/></svg>过程 ${steps.length} 步${m.endedAt&&m.startedAt?' · 用时 '+dur(m.endedAt-m.startedAt):''}${usageLine(m)}</summary><div class="steps">${steps.map(stepHTML).join('')}</div></details>`:'';
  const state=m.status==='stopped'?' · 已叫停':m.status==='error'?' · 出错':'';
  const files = m.from==='boss' ? filesHTML(m.attachments,true,conv) : '';
  const out = m.from!=='boss' && m.files && m.files.length ? `<div class="filebar">产出 ${m.files.length} 个文件</div>${filesHTML(m.files,false,conv)}` : '';
  const showBubble = m.text || running || m.from!=='boss';
  const memb = m.from!=='boss';
  const bossPic = !memb && S.profile.avatar ? ` pic" style="background-image:url('${S.profile.avatar}')` : '';
  return `<div class="row ${memb?'mem':'boss'}${concl?' concl':''}" data-conv="${conv||S.cur}" data-ts="${m.ts}"${memb?` style="--mc:${colorOf(m.from)}"`:''}><span class="av ${memb?'mem':'boss'}${bossPic}">${memb?avStillHTML(m.from):''}</span><div class="col">
    <div class="meta"><span class="who">${esc(nameOf(m.from))}</span>${tag?`<span>${tag}</span>`:''}${stance}${reviewTag}${(m.skills||[]).map(k=>`<span class="skilltag" data-openskill="${esc(k.id)}" title="用了技能库里的这个技能"><svg class="i"><use href="#i-book"/></svg><span data-raw>${esc(k.name)}</span></span>`).join('')}<span>${fmtTime(m.ts)}${state}</span></div>
    ${files}${showBubble?`<div class="bubble${m.status==='error'?' err':''}">${body}${latest}</div>`:''}${out}${proc}</div></div>`;
}
function putMsg(m, stick, conv){
  if(!S.conv) return;
  conv=conv||S.cur;
  const keep=stick||nearBottom();
  if($('#feed .empty')) $('#feed').innerHTML='';
  const list=convMsgs(conv); if(!list) return;
  const i=list.findIndex(x=>x.id===m.id); if(i>=0) list[i]=m; else list.push(m);
  const w=document.createElement('div'); w.innerHTML=msgHTML(m, conv); const el=w.firstElementChild;
  const key=conv+':'+m.id, old=nodes.get(key);
  if(old){ const od=old.querySelector('details.proc'), nd=el.querySelector('details.proc'); if(od&&nd){nd.open=od.open; nd.querySelector('.steps').scrollTop=od.querySelector('.steps').scrollTop} old.replaceWith(el) }
  else feedFor(conv).appendChild(el);
  nodes.set(key,el); bindFiles(el);
  if(window.Merc) Merc.scan(el);
  if(keep) scrollDown();
}
function addStep(id,item,conv){
  conv=conv||S.cur;
  if(!S.conv) return; const m=(convMsgs(conv)||[]).find(x=>x.id===id); if(!m) return;
  m.process.push(item); const el=nodes.get(conv+':'+id); if(!el||item.k==='say') return;
  if(!showProc()){
    if(!el.querySelector('[data-fun]')) { putMsg(m,false,conv); return }
    el.querySelectorAll('[data-fun]').forEach(x=>x.textContent=funLabel(m)); return;
  }
  const keep=nearBottom(); let det=el.querySelector('details.proc');
  if(!det){putMsg(m,false,conv);return}
  const n=m.process.filter(x=>x.k!=='say').length;
  det.querySelector('summary').innerHTML=`<svg class="i"><use href="#i-chev"/></svg>过程 ${n} 步`;
  const st=det.querySelector('.steps'); const atEnd=st.scrollHeight-st.scrollTop-st.clientHeight<40;
  st.insertAdjacentHTML('beforeend',stepHTML(item)); if(atEnd) st.scrollTop=st.scrollHeight;
  let lt=el.querySelector('.latest'); if(!lt){lt=document.createElement('div');lt.className='latest';el.querySelector('.bubble')?.appendChild(lt)}
  lt.setAttribute('data-raw','');
  lt.textContent=t(KIND[item.k]||'')+'　'+item.t.split('\n')[0];
  if(keep) scrollDown();
}
const convAt=(b)=>{ const r=b.closest('[data-conv]'); return (r&&r.dataset.conv)||S.cur };
function bindFiles(el){
  el.querySelectorAll('[data-openskill]').forEach(b=>b.onclick=()=>{ const k=S.skills.find(x=>x.id===b.dataset.openskill); if(k) openSkill(k); else toast('这个技能已经不在技能库里了') });
  el.querySelectorAll('[data-saveskill]').forEach(b=>b.onclick=()=>distillSkill(b.dataset.saveskill));
  el.querySelectorAll('[data-escalate]').forEach(b=>b.onclick=async()=>{ b.disabled=true; const j=await api('discuss',{conv:convAt(b),msg:b.dataset.escalate}); if(j.error){ toast(j.error); b.disabled=false } });
  el.querySelectorAll('[data-decide]').forEach(b=>b.onclick=async()=>{
    el.querySelectorAll('[data-decide]').forEach(x=>x.disabled=true);
    const j=await api('decide',{conv:convAt(b),msg:b.dataset.decide,option:b.dataset.key}).catch(e=>({error:e.message}));
    if(j.error){ toast(j.error); el.querySelectorAll('[data-decide]').forEach(x=>x.disabled=false); }
  });
  el.querySelectorAll('[data-plan]').forEach(b=>b.onclick=async()=>{
    el.querySelectorAll('[data-plan]').forEach(x=>x.disabled=true);
    const j=await api('plan',{conv:convAt(b),msg:b.dataset.plan,action:b.dataset.act}).catch(e=>({error:e.message}));
    if(j.error){ toast(j.error); el.querySelectorAll('[data-plan]').forEach(x=>x.disabled=false) }
  });
  el.querySelectorAll('[data-openmem]').forEach(b=>b.onclick=()=>{ if(!$('#drawer').classList.contains('show')) $('#memBtn').click() });
  el.querySelectorAll('[data-img]').forEach(a=>a.onclick=e=>{e.preventDefault(); if(a.dataset.rel&&!matchMedia('(max-width:760px)').matches) return openPreview(a.dataset.rel, a.dataset.pconv||convAt(a)); const lb=$('#lightbox');lb.querySelector('img').src=a.dataset.img;lb.classList.add('show')});
  el.querySelectorAll('a.flink').forEach(a=>a.onclick=e=>{e.preventDefault();openFileLink(a.dataset.file)});
  el.querySelectorAll('[data-reveal]').forEach(b=>b.onclick=()=>api('open',{conv:b.dataset.pconv||convAt(b),file:b.dataset.reveal}));
  el.querySelectorAll('[data-preview]').forEach(b=>b.onclick=()=>openPreview(b.dataset.preview, b.dataset.pconv||convAt(b)));
  el.querySelectorAll('[data-openmeet]').forEach(b=>b.onclick=()=>openConv(b.dataset.openmeet));
  el.querySelectorAll('[data-quote-work]').forEach(b=>b.onclick=()=>{
    if(convAt(b)!==S.cur || S.conv?.kind!=='hub') return;
    const m=S.conv.messages.find(x=>x.id===b.dataset.quoteWork), ref=m&&(m.taskRef||m.meetingRef);
    if(!ref) return;
    S.quote={forConv:S.cur,msg:m.id,title:ref.title||m.text}; renderTray(); renderComposerState(); input.focus();
  });
  el.querySelectorAll('[data-opentask]').forEach(b=>b.onclick=()=>openTaskOwner(b.dataset.opentask));
}
$('#lightbox').onclick=()=>$('#lightbox').classList.remove('show');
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
function setView(v){
  document.body.classList.toggle('view-lib', v!=='chat');
  LIB.kind = v==='chat' ? null : v;
  $('#openImages').classList.toggle('on', v==='images'); $('#openFiles').classList.toggle('on', v==='files');
  if(v!=='chat'){ $('#title').textContent = v==='images'?'图片库':'文件库'; $('#crumb').hidden=true }
}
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
function openPreviewUrl(name, viewUrl, rawUrl, img, title){
  setWebMode(false);
  $('#spName').textContent=name; $('#spName').title=title||name;
  $('#spDown').href=rawUrl+(rawUrl.includes('?')?'&':'?')+'download'; $('#spOpen').href=viewUrl;
  const noPdf=/\.pdf$/i.test(name)&&navigator.pdfViewerEnabled===false;
  $('#spImg').hidden=!img; $('#spFrame').hidden=img||noPdf; $('#spMsg').hidden=!noPdf;
  if(img||noPdf){ if(img) $('#spImg').querySelector('img').src=viewUrl; $('#spFrame').src='about:blank' } else $('#spFrame').src=frameUrl(name, viewUrl, rawUrl);
  $('#split').hidden=false; $('#splitGrip').hidden=false;
}
// 换了浅色 / 深色：开着的预览页也跟着换
function previewTheme(){ const f=$('#spFrame'), u=f.getAttribute('src')||''; if(!$('#split').hidden&&/[?&]theme=(dark|light)/.test(u)) f.src=u.replace(/([?&]theme=)(dark|light)/,'$1'+themeNow()) }
function closePreview(){ setWebMode(false); $('#split').hidden=true; $('#splitGrip').hidden=true; $('#spFrame').src='about:blank'; $('#spImg').querySelector('img').removeAttribute('src') }
$('#spClose').onclick=closePreview;

// ---------- 内置浏览器（只在桌面版里有）：开在右侧分屏里，你和队友都能用
// 真正的网页由桌面版外壳摆在 #spWeb 的位置上，盖在页面上面；所以有弹窗、看大图时要先把它收起来
const BR=window.holaDesktop&&window.holaDesktop.browser||null;
let webOn=false, webHasPage=false, webAsks=0;
function setWebMode(on){ webOn=on; $('#split').classList.toggle('web',on); $('#browserBtn').classList.toggle('on',on); syncWeb() }
function syncWeb(){
  if(!BR) return;
  const covered=!!document.querySelector('dialog[open]')||$('#lightbox').classList.contains('show');
  const r=webOn&&webHasPage&&!$('#split').hidden&&!covered?$('#spWeb').getBoundingClientRect():null;
  BR.setBounds(r&&r.width>0&&r.height>0?{x:r.left,y:r.top,width:r.width,height:r.height}:null);
}
function openBrowser(){
  if(!BR) return;
  $('#split').hidden=false; $('#splitGrip').hidden=false;
  $('#spFrame').src='about:blank'; $('#spImg').querySelector('img').removeAttribute('src');
  setWebMode(true);
  if(!webHasPage) $('#bUrl').focus();
}
function webState(s){
  if(!s) return;
  webHasPage=!!s.url&&s.url!=='about:blank';
  if(document.activeElement!==$('#bUrl')) $('#bUrl').value=webHasPage?s.url:'';
  $('#bBack').disabled=!s.canBack; $('#bFwd').disabled=!s.canForward;
  $('#spBar').classList.toggle('loading',!!s.loading);
  if(s.error==='blocked') toast('内置浏览器不打开本机地址和本地文件');
  else if(s.error) toast('打不开这个网页');
  if(s.reveal&&!webOn) openBrowser(); else syncWeb();
}
// 谁正在用浏览器、谁在等你点头
function renderBrowser(){
  const b=S.browser||{};
  const d=b.driver;
  $('#bDriver').hidden=!d;
  if(d) $('#bDriver').textContent=window.HOLA_LANG==='en'?`${d.name} is using it`:`${d.name} 正在用`;
  const asks=b.asks||[];
  if(asks.length>webAsks&&!document.hasFocus()&&window.holaDesktop&&window.holaDesktop.attention) window.holaDesktop.attention();
  webAsks=asks.length;
  $('#bAsks').innerHTML=asks.map(a=>`<div class="bask" data-id="${esc(a.id)}"><div class="bq"><b data-raw>${esc(a.name)}</b> <span>${a.kind==='mcp'?t('想用外部工具'):a.kind==='cli'?t('想用飞书 / 钉钉命令改东西'):t('想在内置浏览器里操作')}</span></div><div class="bd" data-raw>${esc(a.detail)}</div>${a.convTitle?`<div class="bc"><span>来自对话</span> <span data-raw>${esc(a.convTitle)}</span></div>`:''}<div class="bb"><button class="btn pri" data-bans="once">允许</button><button class="btn" data-bans="conv">这个对话都允许</button><button class="btn" data-bans="no">不允许</button></div></div>`).join('');
  $('#bAsks').querySelectorAll('[data-bans]').forEach(btn=>btn.onclick=()=>{ btn.closest('.bask').classList.add('done'); api('browser/answer',{id:btn.closest('.bask').dataset.id,answer:btn.dataset.bans}) });
  // 队友要点网页了：把浏览器打开，让你看到它要点的是哪个网页
  if(asks.some(a=>a.kind!=='mcp'&&a.kind!=='cli')&&!webOn) openBrowser();
}
// 1.2 起直接发送由主脑回答：第一次打开时提示一下新用法
if(!store.get('hola.notice40')) $('#v12Notice').hidden=false;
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
$('#v12Ok').onclick=()=>{ $('#v12Notice').hidden=true; store.set('hola.notice40','1') };
if(BR){
  $('#browserBtn').hidden=false; $('#sBrowserField').hidden=false;
  $('#browserBtn').onclick=()=>webOn&&!$('#split').hidden?closePreview():openBrowser();
  $('#bClose').onclick=closePreview;
  $('#bBack').onclick=()=>BR.back().then(webState);
  $('#bFwd').onclick=()=>BR.forward().then(webState);
  $('#bReload').onclick=()=>BR.reload().then(webState);
  $('#bUrl').onkeydown=e=>{ if(e.key==='Enter'&&e.target.value.trim()){ e.preventDefault(); BR.open(e.target.value.trim()).then(webState); e.target.blur() } };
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
setInterval(()=>{
  document.querySelectorAll('.timer').forEach(t=>t.textContent=dur(Date.now()-Number(t.dataset.start)));
  if(S.conv) document.querySelectorAll('[data-fun]').forEach(x=>{ const m=S.conv.messages.find(y=>y.id===x.dataset.fun); if(m){ const v=funLabel(m); if(x.textContent!==v) x.textContent=v } });
},1000);

function renderComposerState(){
  const c=S.convs.find(x=>x.id===S.cur), k=c&&c.kind;
  const activeChildren=(c&&['hub','group'].includes(k)&&S.kids?[...S.kids.values()].filter(x=>x.parent===c.id&&x.running).length:0)+(k==='hub'?c.activeMeetings||0:0);
  const running=!!(c&&c.running)||activeChildren>0, send=$('#sendBtn'), stop=$('#stopBtn');
  stop.classList.toggle('show',running);
  stop.title=t(activeChildren?'叫停本对话和其中正在进行的工作':'叫停');
  stop.setAttribute('aria-label',stop.title);
  input.placeholder=t(k==='hub'&&activeChildren>1&&!S.quote?'有多项任务正在进行，可引用要补充的任务…':running||S.quote?'继续补充这项任务…':input.dataset.idle||'说说要做什么，@ 谁就让谁来');
  send.title=t(running?'发送补充':send.dataset.idle||'发送');
  send.setAttribute('aria-label',t(running?'发送补充':'发送'));
}
function renderRun(){
  renderComposerState();
  renderLights();
}

// ---------- composer
const input=$('#input');
function autoGrow(){input.style.height='auto';input.style.height=Math.min(input.scrollHeight,220)+'px'}
function updateSend(){ $('#sendBtn').disabled = $('#meetBtn').disabled = !(input.value.trim()||S.pending.some(p=>p.done)) || S.pending.some(p=>!p.done) }
input.addEventListener('input',()=>{autoGrow();updateSend();checkMention()});
input.addEventListener('keydown',e=>{
  if($('#mpop').classList.contains('show')&&['ArrowDown','ArrowUp','Enter','Tab','Escape'].includes(e.key)){mpopKey(e);return}
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send()}
});
async function ensureConv(){ if(S.cur&&S.conv) return S.cur; const {id}=await api('conv/new'); await openConv(id); return id }
async function send(mode){
  const text=input.value.trim(); const atts=S.pending.filter(p=>p.done).map(p=>({path:p.path}));
  if(!text&&!atts.length) return; if(S.pending.some(p=>!p.done)){toast('附件还在上传');return}
  const id=await ensureConv();
  const quote=S.quote?.forConv===id?{msg:S.quote.msg}:null;
  input.value=''; S.pending=[]; S.quote=null; renderTray(); renderComposerState(); autoGrow(); updateSend();
  try{
    const j=await api('send',{conv:id,text,attachments:atts,...(mode==='discuss'?{mode}:{}),...(quote?{quote}:{})});
    if(j.error) toast(j.error); else if(j.quoteLost) toast(t('引用的那条消息找不到了，这句话没带引用'));
  }catch(e){ toast('发送失败：Hola 后台可能没在运行') }
}
$('#sendBtn').onclick=()=>send();
$('#meetBtn').onclick=()=>send('discuss');
$('#stopBtn').onclick=()=>S.cur&&api('stop',{conv:S.cur});

// mentions popup
let mIdx=0, mStart=-1;
function mentionOptions(q){
  const all=[...enabledMembers().map(m=>({v:m.name,id:m.id,d:m.online?'':'不在线'})),{v:'全员',id:'all',d:'开会讨论'}];
  return all.filter(o=>o.v.toLowerCase().startsWith(q.toLowerCase()));
}
function checkMention(){
  const pos=input.selectionStart, before=input.value.slice(0,pos), m=before.match(/@([A-Za-z一-龥]*)$/);
  if(!m){hideMpop();return}
  mStart=pos-m[0].length; const opts=mentionOptions(m[1]); if(!opts.length){hideMpop();return}
  mIdx=Math.min(mIdx,opts.length-1);
  const p=$('#mpop'); p.innerHTML=opts.map((o,i)=>`<button class="${i===mIdx?'sel':''}" data-v="${esc(o.v)}">${o.id==='all'?'<span class="orb"><svg viewBox="0 0 256 256" style="fill:none;filter:none;color:#E9EBEE"><use href="#hola-logo"/></svg></span>':orbHTML(o.id)}${esc(o.v)}<small>${esc(o.d)}</small></button>`).join('');
  p.classList.add('show'); p.querySelectorAll('button').forEach(b=>b.onmousedown=e=>{e.preventDefault();pickMention(b.dataset.v)});
}
function hideMpop(){$('#mpop').classList.remove('show');mIdx=0}
function mpopKey(e){
  const bs=[...$('#mpop').querySelectorAll('button')];
  if(e.key==='Escape'){hideMpop();return}
  e.preventDefault();
  if(e.key==='ArrowDown'){mIdx=(mIdx+1)%bs.length;checkMention()}
  else if(e.key==='ArrowUp'){mIdx=(mIdx-1+bs.length)%bs.length;checkMention()}
  else pickMention(bs[mIdx].dataset.v);
}
function pickMention(v){
  const pos=input.selectionStart; input.value=input.value.slice(0,mStart)+'@'+v+' '+input.value.slice(pos);
  const np=mStart+v.length+2; input.setSelectionRange(np,np); hideMpop(); input.focus(); updateSend();
}
function insertMention(v){
  const pos=input.selectionStart??input.value.length; const pre=input.value.slice(0,pos); const sp=pre&&!/\s$/.test(pre)?' ':'';
  input.value=pre+sp+'@'+v+' '+input.value.slice(pos); const np=(pre+sp+'@'+v+' ').length; input.focus(); input.setSelectionRange(np,np); autoGrow(); updateSend();
}

// attachments
function renderTray(){
  const q=S.quote, quoted=q?`<div class="item" id="quoteBar"><span>${t('引用')}</span><span class="n" data-raw title="${esc(q.title)}">${esc(q.title)}</span><button type="button" class="rm" id="quoteX" aria-label="${t('不引用了')}"><svg class="i" style="width:14px;height:14px"><use href="#i-x"/></svg></button></div>`:'';
  $('#tray').innerHTML=quoted+S.pending.map((p,i)=>`<div class="item${p.done?'':' up'}">${p.preview?`<img src="${p.preview}" alt="">`:'<svg class="i" style="color:var(--ink3)"><use href="#i-file"/></svg>'}<span class="n" data-raw>${esc(p.name)}</span><button class="rm" data-rm="${i}" aria-label="移除"><svg class="i" style="width:14px;height:14px"><use href="#i-x"/></svg></button></div>`).join('');
  if(q) $('#quoteX').onclick=()=>{ S.quote=null; renderTray(); renderComposerState(); input.focus() };
  $('#tray').querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>{S.pending.splice(+b.dataset.rm,1);renderTray();updateSend()});
}
async function addFiles(files){
  if(!files.length) return;
  const id=await ensureConv();
  for(const f of files){
    const name=f.name&&f.name!=='image.png'?f.name:`粘贴图片-${new Date().toTimeString().slice(0,8).replace(/:/g,'')}.png`;
    const p={name,done:false,preview:f.type.startsWith('image/')?URL.createObjectURL(f):''}; S.pending.push(p); renderTray(); updateSend();
    try{
      const r=await fetch(`/api/upload?conv=${id}&name=${encodeURIComponent(name)}`,{method:'POST',headers:{'X-Hola':'1','Content-Type':'application/octet-stream'},body:f});
      const info=await r.json(); if(!r.ok||info.error) throw new Error(info.error);
      Object.assign(p,{done:true,path:info.path,name:info.name});
    }catch(e){ S.pending.splice(S.pending.indexOf(p),1); toast('上传失败：'+name) }
    renderTray(); updateSend();
  }
}
$('#attachBtn').onclick=()=>$('#fileInput').click();
$('#fileInput').onchange=e=>{addFiles([...e.target.files]);e.target.value=''};
input.addEventListener('paste',e=>{const fs=[...(e.clipboardData?.files||[])]; if(fs.length){e.preventDefault();addFiles(fs)}});
let dragN=0; const main=$('#main');
main.addEventListener('dragenter',e=>{if(e.dataTransfer.types.includes('Files')){dragN++;$('#drop').classList.add('show')}});
main.addEventListener('dragleave',()=>{if(--dragN<=0){dragN=0;$('#drop').classList.remove('show')}});
main.addEventListener('dragover',e=>e.preventDefault());
main.addEventListener('drop',e=>{e.preventDefault();dragN=0;$('#drop').classList.remove('show');(LIB.kind?libUploadFiles:addFiles)([...e.dataTransfer.files])});

// header buttons
$('#newConv').onclick=e=>{ e.stopPropagation(); popMenu('#plusMenu') };
$('#newClassic').onclick=async()=>{ popMenu(null); setView('chat'); const {id}=await api('conv/new'); await openConv(id); input.focus(); $('#side').classList.remove('show') };
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='n'){e.preventDefault();$('#newClassic').click()} if(e.key==='Escape'){if(!document.querySelector('dialog[open]')&&!$('#split').hidden&&!$('#lightbox').classList.contains('show')&&!$('#drawer').classList.contains('show'))closePreview();$('#lightbox').classList.remove('show');$('#drawer').classList.remove('show');$('#memBtn').classList.remove('on')}});
$('#dirBtn').onclick=async()=>{ if(LIB.kind) return api('open',{library:true}); await ensureConv(); openFolderDlg() };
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
// 顶栏的"文件夹"按钮：用的是自己选的文件夹时亮起来，提示里写上路径
function renderFolderTag(){
  const b=$('#dirBtn'), f=S.conv&&S.conv.folder;
  b.classList.toggle('on',!!f);
  b.title=f?t('工作文件夹')+'：'+f:t('工作文件夹');
}
// 输入框下面那一行也放一个看得见字的入口：新对话发消息之前就能先选好文件夹
function folderChip(){
  const f=S.conv&&S.conv.folder, name=f?f.replace(/[\\/]+$/,'').split(/[\\/]/).pop()||f:'';
  return `<button class="dirchip${f?' on':''}" id="dirChip" title="${esc(f?t('工作文件夹')+'：'+f:t('点这里换成你电脑上的文件夹'))}"><svg class="i"><use href="#i-folder"/></svg><span>${t('工作文件夹')}</span>${f?`<b data-raw>${esc(name)}</b>`:`<b>${t('默认位置')}</b>`}</button>`;
}
// ---------- 布局：侧栏可拖宽 / 收起，聊天区三档宽度，分屏预览可拖宽（都记在本机浏览器里）
const isNarrow=()=>matchMedia('(max-width:760px)').matches;
$('#menuBtn').onclick=()=>{ if(isNarrow()) return $('#side').classList.toggle('show'); store.set('hola.sideOff', document.body.classList.toggle('side-off')?'1':'') };
if(store.get('hola.sideOff')==='1') document.body.classList.add('side-off');
const WIDTHS=['normal','wide','full'], WIDTH_LABEL={normal:'标准宽度',wide:'加宽',full:'铺满'};
function applyWidth(w){ if(!WIDTHS.includes(w)) w='normal'; document.body.dataset.width=w; $('#widthLabel').textContent=WIDTH_LABEL[w]; store.set('hola.width',w) }
$('#widthBtn').onclick=()=>applyWidth(WIDTHS[(WIDTHS.indexOf(document.body.dataset.width)+1)%WIDTHS.length]);
applyWidth(store.get('hola.width'));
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
const setSplitW=px=>{ const side=document.body.classList.contains('side-off')?0:$('#side').offsetWidth; splitW=Math.round(Math.max(300,Math.min(innerWidth-side-380,px))); $('#split').style.width=splitW+'px' };
if(sideW) setSideW(sideW);
if(splitW) setSplitW(splitW);
dragGrip($('#sideGrip'),x=>setSideW(x),()=>store.set('hola.sideW',sideW));
dragGrip($('#splitGrip'),x=>setSplitW(innerWidth-x),()=>store.set('hola.splitW',splitW));
$('#sideGrip').ondblclick=()=>{ rootStyle.removeProperty('--side-w'); sideW=0; store.set('hola.sideW','') };
$('#splitGrip').ondblclick=()=>{ $('#split').style.width=''; splitW=0; store.set('hola.splitW','') };
const memoryPanel = window.createHolaMemoryPanel({ current:()=>S.cur, api, $, t, confirmReload:()=>ask('用最新记忆替换未保存的草稿？') });
$('#memBtn').onclick=async()=>{
  const d=$('#drawer'); const show=!d.classList.contains('show');
  if(show&&!S.cur){toast('先开始一个对话');return}
  d.classList.toggle('show',show); $('#memBtn').classList.toggle('on',show);
  if(show){const c=await memoryPanel.load();if(!c)return;memoryPanel.showContext();showRules(c);showDest(c);S.conv.ruleHints=c.ruleHints||[];renderHints()}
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

// theme
function applyTheme(t){ if(t) document.documentElement.dataset.theme=t; else delete document.documentElement.dataset.theme }
applyTheme(store.get('hola.theme'));
$('#toggleTheme').onclick=()=>{
  const dark=document.documentElement.dataset.theme==='dark'||(!document.documentElement.dataset.theme&&matchMedia('(prefers-color-scheme: dark)').matches);
  const t=dark?'light':'dark'; applyTheme(t); store.set('hola.theme',t); syncTitleBar(); if(window.Merc) Merc.redraw(); previewTheme();
};

// ---------- 桌面版：自己画的标题栏（拖动区域、给窗口按钮留位置、按钮颜色跟着深浅色走）
const DESKTOP = window.holaDesktop || null;
if (DESKTOP) document.body.classList.add('desktop', 'os-' + DESKTOP.platform);
// 外壳 3.0 起（Windows）：系统不画窗口按钮了，右上角自己画一个玻璃胶囊（最小化 / 最大化 / 关闭 = 缩到托盘），四周的缝一样宽；
// 老外壳还是系统画的按钮，页面照旧在最上面留一条标题栏
if (DESKTOP && DESKTOP.win) {
  document.body.classList.add('own-ctl');
  const c=document.createElement('div'); c.className='winctl'; c.setAttribute('role','toolbar'); c.setAttribute('aria-label','窗口');
  c.innerHTML='<button type="button" data-w="min" title="最小化" aria-label="最小化"><svg class="i"><use href="#i-wmin"/></svg></button><button type="button" data-w="max" title="最大化" aria-label="最大化"><svg class="i"><use href="#i-wmax"/></svg></button><button type="button" data-w="close" title="关闭（缩到右下角托盘，右键托盘图标才是退出）" aria-label="关闭"><svg class="i"><use href="#i-x"/></svg></button>';
  document.body.appendChild(c);
  c.querySelector('[data-w=min]').onclick=()=>DESKTOP.win.minimize();
  c.querySelector('[data-w=max]').onclick=()=>DESKTOP.win.toggleMaximize();
  c.querySelector('[data-w=close]').onclick=()=>DESKTOP.win.close();
  const setMax=(s)=>{ const b=c.querySelector('[data-w=max]'), m=!!(s&&s.max); b.title=m?'还原':'最大化'; b.setAttribute('aria-label',b.title); b.querySelector('use').setAttribute('href',m?'#i-wrestore':'#i-wmax'); document.body.classList.toggle('maxed',m) };
  DESKTOP.win.onState(setMax); DESKTOP.win.state().then(setMax).catch(()=>{});
}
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
const PAGE_DLG={account:'settings',general:'settings',team:'teamDlg',work:'settings',connect:'settings',spend:'settings',skills:'skillsDlg',profile:'profileDlg'};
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
  if(id==='settings') $('#settings').dataset.sec=sec;
  document.querySelectorAll('#setNav [data-go]').forEach(b=>b.classList.toggle('on',b.dataset.go===sec));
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
  document.querySelectorAll('.dock .ibtn').forEach(b=>b.classList.remove('on'));
  if(typeof syncWeb==='function') syncWeb();
}
function goSet(sec){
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
    const src = k.source==='conversation' ? `<span>从对话整理</span>${k.fromConv?`<span data-raw>${window.HOLA_LANG==='en'?': ':'：'}${esc(k.fromConv)}</span>`:''}` : `<span>${k.source==='import'?'导入':'手写'}</span>`;
    const meta = [src, `<span>${k.uses?`用过 ${k.uses} 次`:'还没用过'}</span>`, k.files.length?`<span>附带 ${k.files.length} 个文件</span>`:''].filter(Boolean);
    return `<div class="skill-row${k.enabled?'':' off'}"><span class="ic"><svg class="i"><use href="#i-book"/></svg></span>
      <div class="info"><b data-raw>${esc(k.name)}</b><p data-raw>${esc(k.description||'')}</p><small>${meta.join(' · ')}</small></div>
      <div class="acts"><button class="btn" data-kedit="${esc(k.id)}">编辑</button><button class="btn" data-ktoggle="${esc(k.id)}">${k.enabled?'停用':'启用'}</button></div></div>`;
  }).join('') : `<div class="skills-empty">技能库还是空的。<br>在团队结论旁点"存为技能"，或者点下面的"从当前对话整理"，让队友把这次的做法沉淀下来；也可以自己新建，或导入现成的 SKILL.md。</div>`;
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
$('#skillImport').onclick=()=>$('#skillFile').click();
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
function renderMe(){
  paintAva($('#meAva'));
  $('#meName').textContent = S.profile.name || t('你');
  const sub=[S.profile.title,S.profile.org].filter(Boolean).join(' · ');
  $('#meSub').textContent = sub; $('#meSub').hidden = !sub;
}
let pfDraft = {}, pfDirty = false;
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


// ---------- 聊天模式（4.0）：侧栏 = 主脑 + 群聊 + 队友；聊天区按对话种类显示
// hub 主脑私聊 / dm 队友私聊 / group 群（每场会是群下面的一个对话）；没有种类的是以前的对话（"经典"，照旧）
S.kids=new Map(); // 当前打开的群 / 主脑私聊的子对话（会议、事项）：id -> {摘要, messages, board}
S.busy=new Map(); // 每个对话谁在干活（隐藏的会议、事项也算）
S.busyPhase=new Map();
const MEETING_PH=['initial','discuss','conclusion'];
const busyWord=(id)=>{ for(const [cid,w] of S.busy) if(w.includes(id)) return MEETING_PH.includes(S.busyPhase.get(cid))?'开会中…':'打螺丝中…'; return '' };
const VBG={claude:'#D97757',openai:'#111827',gemini:'#4285F4',deepseek:'#4D6BFE',codebuddy:'#6C4DFF'};
const badgeBg=(id)=>VBG[vendorOf(member(id))]||'#6B7280';
const isMain=(id)=>!!id&&id===mainId();
function convMsgs(conv){ if(conv===S.cur) return S.conv&&S.conv.messages; const k=S.kids.get(conv); return k&&(k.messages||(k.messages=[])) }
function feedFor(conv){
  if(conv===S.cur||!S.kids.has(conv)||!S.conv||S.conv.kind!=='group') return $('#feed');
  let box=$('#feed').querySelector('.meet[data-meet="'+conv+'"] .mfeed');
  if(!box){ $('#feed').insertAdjacentHTML('beforeend', meetBlockHTML(S.kids.get(conv))); box=$('#feed').querySelector('.meet[data-meet="'+conv+'"] .mfeed') }
  return box;
}
function markSeen(id){ if(id) store.set('hola.seen.'+id, String(Date.now())) }
const busyOf=(id)=>{ for(const w of S.busy.values()) if(w.includes(id)) return true; return false };

// 头像：Hola 的水银（主脑三颗，队友一颗）+ 右下角模型小标。侧栏、顶部、主脑卡里会动，按 key 复用（重画侧栏不闪）；
// 聊天记录里每条消息用一张静止的图（mercury.js 的 avatarStill，画一次反复用）
const AVN=new Map();
const avSlot=(key,id,size)=>'<span class="avslot" data-avk="'+key+'" data-avid="'+(id||'')+'" data-avs="'+size+'"></span>';
// 群头像：一颗画布里摆几颗水银（最多 4 颗），这个群在开会时融在一起
const grpN=(c)=>Math.max(2,Math.min(4,gmem(c).length));
const grpSlot=(c,size,where)=>'<span class="avslot" data-avk="'+where+':'+c.id+':'+grpN(c)+'" data-avn="'+grpN(c)+'" data-avc="'+c.id+'" data-avs="'+size+'"></span>';
function makeAv(id,size,trio,grp){
  const n=document.createElement('span'); n.className='av2'+(trio?' trio':'')+(grp?' grp':''); n.style.setProperty('--s',size+'px'); n._trio=trio;
  n.innerHTML='<canvas class="avc" aria-hidden="true"></canvas><span class="avfb"></span><span class="avb"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#v-generic"/></svg></span>';
  if(window.Merc&&Merc.avatar) n._api=Merc.avatar(n.querySelector('canvas'),{trio,n:grp||0});
  return n;
}
function fillAvatars(root){
  root.querySelectorAll('.avslot').forEach(sl=>{
    const key=sl.dataset.avk, id=sl.dataset.avid, size=+sl.dataset.avs, trio=isMain(id);
    if(sl.dataset.avn){ const gn=+sl.dataset.avn, cv=S.convs.find(x=>x.id===sl.dataset.avc)||S.conv||{}; let g=AVN.get(key); if(!g){ g=makeAv('',size,false,gn); AVN.set(key,g) }
      sl.replaceWith(g); if(g._api){ g._api.revive(); g._api.set(!!cv.running) } return }
    let n=AVN.get(key);
    if(!n||n._trio!==trio){ n=makeAv(id,size,trio); AVN.set(key,n) }
    const b=n.querySelector('.avb'); b.style.background=badgeBg(id); b.querySelector('use').setAttribute('href','#v-'+vendorOf(member(id))); b.title=modelOf(id);
    sl.replaceWith(n);
    if(n._api){ n._api.revive(); n._api.set(busyOf(id)) }
  });
}
function stillImg(id,px){ const u=window.Merc&&Merc.avatarStill?Merc.avatarStill(isMain(id),px):''; return u?'<img class="avst" src="'+u+'" alt="" style="--s:'+px+'px">':'<span class="avst fb" style="--s:'+px+'px"></span>' }
function avStillHTML(id){ return stillImg(id,36)+'<span class="avb" style="background:'+badgeBg(id)+'">'+vendorSVG(id)+'</span>' }
function modelOf(id){ const m=member(id); return m.model||({claude:'Claude',openai:'Codex',gemini:'Gemini',deepseek:'DeepSeek'})[vendorOf(m)]||m.name||'' }
const gmem=(c)=>(c.members&&c.members.length?c.members:c.active&&c.active.length?c.active:enabledMembers().filter(m=>m.role!=='helper').map(m=>m.id));
const groupWho=(c)=>gmem(c).map(nameOf).join('、');

function renderEmptyIM(k){
  const who=k==='hub'?mainName():member(S.conv.peer).name;
  const p=k==='hub'
    ? '有事直接跟 '+mainName()+' 说：它回答你、给队友派活、替你验收。想听大家一起讨论，点它回答下面的「让大家讨论一下」，会在群里开，结论回到这里。'
    : '直接找 '+who+' 就在这里说。'+mainName()+' 派给 Ta 的活，会折叠成一行「几条消息往来」放在这里，点开就能看。';
  $('#feed').innerHTML='<div class="empty"><svg class="glow" viewBox="0 0 256 256" aria-hidden="true"><use href="#hola-logo"/></svg><h2>'+(S.profile.callMe?esc(S.profile.callMe)+'，':'')+(k==='hub'?'今天要做什么？':'找 '+esc(who)+' 做什么？')+'</h2><p>'+esc(p)+'</p></div>';
}
// ---------- 侧栏
function timeOf(ts){ if(!ts) return ''; const d=new Date(ts), now=new Date(); return d.toDateString()===now.toDateString()?fmtTime(ts):(EN_UI()?d.toLocaleDateString('en-US',{month:'short',day:'numeric'}):(d.getMonth()+1)+'月'+d.getDate()+'日') }
const seenAt=(id)=>+store.get('hola.seen.'+id)||0;
const unread=(c)=>!!(c&&c.id!==S.cur&&c.last&&c.last.from!=='boss'&&c.last.ts>seenAt(c.id));
const PHASE_WORD={initial:'开会中 · 各自思考',discuss:'开会中 · 讨论',conclusion:'开会中 · 写结论',decided:'按你的拍板分工',review:'验收中',memory:'整理记忆'};
function previewOf(c){ if(c.running) return PHASE_WORD[c.phase]||'干活中…'; if(!c.last) return ''; return (c.last.from==='boss'?t('你')+'：':'')+c.last.text }
function renderConvs(){
  const el=$('#convs');
  const groups=S.convs.filter(c=>c.kind==='group'||!c.kind).sort((a,b)=>((b.standing?1:0)-(a.standing?1:0))||(b.updated-a.updated));
  const dms=new Map(S.convs.filter(c=>c.kind==='dm').map(c=>[c.peer,c]));
  const mates=enabledMembers().filter(m=>m.id!==mainId());
  let h='<div class="sechead"><span>群聊</span></div>';
  h+=groups.map(c=>'<div class="conv grp'+(c.id===S.cur?' on':'')+'" data-id="'+c.id+'" role="button" tabindex="0">'+grpSlot(c,40,'grp')+'<span class="cm"><span class="cl"><span class="t" data-raw>'+esc(c.title)+'</span>'+(c.kind?'':'<em class="classic">经典</em>')+'<span class="tm">'+timeOf((c.last&&c.last.ts)||c.updated)+'</span></span><span class="cl"><span class="pv'+(c.running?' busy':'')+'" data-raw>'+esc(previewOf(c))+'</span>'+(unread(c)?'<i class="udot"></i>':'')+'</span></span>'+(c.standing?'':'<button class="x" data-menu title="更多" aria-label="更多"><svg class="i" style="width:15px;height:15px"><use href="#i-dots"/></svg></button>')+'</div>').join('');
  h+='<div class="sechead"><span>队友</span></div>';
  h+=mates.map(m=>{ const c=dms.get(m.id), busy=busyOf(m.id);
    const pv=busy?busyWord(m.id):!m.online?(m.problem||'不在线'):c&&c.last?previewOf(c):(m.strengths||'');
    return '<div class="conv mate'+(c&&c.id===S.cur?' on':'')+(m.online?'':' off')+'" data-mate="'+m.id+'" role="button" tabindex="0">'+avSlot('mate:'+m.id,m.id,40)+'<span class="cm"><span class="cl"><span class="t" data-raw>'+esc(m.name)+'</span>'+(m.role==='helper'?'<em class="chip">帮手</em>':'')+'<span class="tm">'+(c&&c.last?timeOf(c.last.ts):'')+'</span></span><span class="cl"><span class="pv'+(busy?' busy':'')+'" data-raw>'+esc(pv)+'</span>'+(unread(c)?'<i class="udot"></i>':'')+'</span></span></div>' }).join('');
  if(!mates.length) h+='<div class="phint">还没有别的队友。点上面的 + 添加。</div>';
  el.innerHTML=h; fillAvatars(el);
  el.querySelectorAll('.conv.grp').forEach(d=>{
    d.onclick=e=>{ if(e.target.closest('[data-menu]')) return; openConv(d.dataset.id); $('#side').classList.remove('show') };
    d.onkeydown=e=>{ if(e.key==='Enter'&&e.target===d) openConv(d.dataset.id) };
  });
  el.querySelectorAll('.conv.mate').forEach(d=>{ d.onclick=()=>{ openMate(d.dataset.mate); $('#side').classList.remove('show') }; d.onkeydown=e=>{ if(e.key==='Enter'&&e.target===d) openMate(d.dataset.mate) } });
  el.querySelectorAll('[data-menu]').forEach(b=>b.onclick=e=>{ e.stopPropagation(); convMenu(b, S.convs.find(x=>x.id===b.closest('.conv').dataset.id)) });
  renderHub(); renderCrumb();
}
function renderHub(){
  const hc=S.convs.find(c=>c.kind==='hub'&&!c.channel);
  $('#hubName').textContent=mainName();
  const slot=$('#hubAv'); slot.innerHTML=avSlot('hub:'+mainId(),mainId(),64); fillAvatars(slot);
  const wait=S.convs.reduce((n,c)=>n+(c.kind?(c.waiting||0):0),0);
  const p=$('#hubPend'); p.hidden=!wait; p.textContent=wait+' 件等你处理';
  $('#hubCard').classList.toggle('on', !!hc&&hc.id===S.cur);
  const hu=hc&&unread(hc); $('#hubCard').classList.toggle('unread', !!hu&&!wait);
}
$('#hubCard').onclick=()=>{ const go=id=>{ openConv(id); $('#side').classList.remove('show') }; if(S.hub) go(S.hub); else api('hub').then(j=>{ S.hub=j.hub; S.group=j.group; go(j.hub) }) };
async function openMate(id){
  if(isMain(id)){ if(S.hub) openConv(S.hub); return }
  const c=S.convs.find(x=>x.kind==='dm'&&x.peer===id);
  const cid=c?c.id:(await api('dm/open',{member:id})).id;
  if(cid) openConv(cid);
}
// 事项卡片上点一行：去接这件活的那位队友的私聊
function openTaskOwner(tid){ const k=S.kids.get(tid); const it=k&&k.board&&(k.board.items||[]).find(x=>x.member&&!isMain(x.member)); if(it) openMate(it.member) }

// ---------- 聊天区：按对话种类
function renderDingArrivals(){
  const pane=$('#dingArrivals'), rows=(S.dingArrivals||[]).filter(x=>S.conv?.channel==='dingtalk' && x.conv===S.cur);
  pane.hidden=!rows.length;
  if(!rows.length){pane.replaceChildren();return}
  const en=EN_UI();
  pane.setAttribute('aria-label',en?'Incoming DingTalk messages':'钉钉新消息');
  pane.innerHTML='<b>'+(en?'Received · awaiting summary':'已收到 · 待整理')+' ('+rows.length+')</b><ul>'+rows.map(x=>'<li data-arrival="'+esc(x.id)+'"><strong data-raw>'+esc(x.fromName||(en?'DingTalk':'钉钉'))+(x.chat?' · '+esc(x.chat):'')+'</strong><span data-raw>'+esc(x.text)+'</span></li>').join('')+'</ul>';
}
function renderConv(){
  const k=S.conv&&S.conv.kind;
  renderDingArrivals();
  document.body.dataset.kind=k||'';
  if(k==='group') renderGroupThread(); else renderConvCore();
  if(k==='dm') loadFolds();
  threadChrome();
}
function renderGroupThread(){
  const feed=$('#feed'); feed.innerHTML=''; nodes.clear();
  if(typeof renderFolderTag==='function') renderFolderTag();
  const meets=[...S.kids.values()].filter(x=>x.kind==='meeting');
  // 句子中间夹着名字，整句按界面语言写（翻译表认不出被名字拆开的半句）
  const who=groupWho(S.conv);
  if(!meets.length) feed.innerHTML='<div class="ghint" data-raw>'+esc(EN_UI()?'Talking here starts a discussion with '+who+': each answers on their own first, then they discuss and reach a conclusion.':'在群里说话，就是 '+who+' 一起讨论：各自先独立回答，再讨论出结论。')+'</div>';
  for(const k of meets){ feed.insertAdjacentHTML('beforeend', meetBlockHTML(k)); (k.messages||[]).forEach(m=>putMsg(m,false,k.id)) }
  (S.conv.messages||[]).forEach(m=>putMsg(m));
  scrollDown(); renderLights(); renderRun(); updateSend(); renderUnder(); renderBoard(); renderHints();
}
function meetBlockHTML(k){ return '<div class="meet" data-meet="'+k.id+'" data-conv="'+k.id+'"><div class="mtopic"><span>议题</span><b data-raw>'+esc(k.title||'')+'</b><small>'+timeOf(k.created)+'</small></div><div class="mfeed"></div></div>' }
// 主脑私聊里："已开工"的事项进度卡（读事项的任务板）、"已拉群讨论"卡
const T_ST={queued:'排队',running:'打螺丝中',done:'完成',error:'出错',cancelled:'已取消',skipped:'跳过',stopped:'已停'};
function quoteWorkButton(m,conv){ return S.conv?.kind==='hub'&&(!conv||conv===S.cur)?`<button type="button" class="btn small" data-quote-work="${esc(m.id)}">${t('引用')}</button>`:'' }
function taskCardHTML(m, conv){
  const k=S.kids.get(m.taskRef.conv), items=((k&&k.board&&k.board.items)||[]).filter(x=>x.member);
  const open=items.some(x=>x.status==='queued'||x.status==='running');
  const rows=items.map(x=>'<button class="trow s-'+x.status+'" data-gomate="'+x.member+'">'+stillImg(x.member,24)+'<span class="tn"><b data-raw>'+esc(nameOf(x.member))+'</b><small data-raw>'+esc(x.title||'')+'</small></span>'+(x.status==='running'?'<span class="dots"><i></i><i></i><i></i></span>':x.status==='done'?'<svg class="i ok"><use href="#i-check"/></svg>':'')+'<span class="ts">'+(T_ST[x.status]||'')+'</span></button>').join('');
  return '<div class="tcard" data-conv="'+(conv||S.cur)+'" data-task="'+m.taskRef.conv+'"><div class="th"><b>'+(open?'在办':'事项')+' · <span data-raw>'+esc(m.taskRef.title||'')+'</span></b><small>点一行，进那位队友的私聊看看</small></div>'+(rows||'<div class="sys">准备开工…</div>')+quoteWorkButton(m,conv)+'</div>';
}
function meetCardHTML(m, conv){ return '<div class="tcard meetc" data-conv="'+(conv||S.cur)+'"><div class="th"><b data-raw>'+esc(m.text)+'</b><small data-raw>议题：'+esc(m.meetingRef.title||'')+'</small></div><button class="btn" data-openmeet="'+m.meetingRef.group+'">进群看看</button>'+quoteWorkButton(m,conv)+'</div>' }
function refreshTaskCards(){ if(!S.conv) return; for(const m of S.conv.messages) if(m.taskRef&&m.from==='system') putMsg(m) }
// "在办"条：主脑私聊里显示各事项做到哪；别的对话照旧显示任务板
function renderBoard(){
  if(!(S.conv&&S.conv.kind==='hub')) return renderBoardBase();
  const el=$('#board');
  const open=[...S.kids.values()].filter(k=>k.kind==='task').map(k=>({k,items:((k.board&&k.board.items)||[]).filter(x=>x.status==='queued'||x.status==='running')})).filter(x=>x.items.length);
  if(!open.length){ el.hidden=true; el.innerHTML=''; return }
  el.hidden=false;
  el.innerHTML='<div class="strip"><span class="lbl">在办</span>'+open.map(({k,items})=>{ const r=items.find(x=>x.status==='running')||items[0]; return '<button class="schip" data-gomate="'+r.member+'"><i class="sdot"></i><span data-raw>'+esc(k.title)+'</span><span> · '+esc(nameOf(r.member))+(r.status==='running'?' 在做':' 排队')+'</span></button>' }).join('')+'</div>';
  el.querySelectorAll('[data-gomate]').forEach(b=>b.onclick=()=>openMate(b.dataset.gomate));
}
document.addEventListener('click',e=>{ const b=e.target.closest('.tcard [data-gomate], .nmcard [data-gomate]'); if(b) openMate(b.dataset.gomate) });

// 队友私聊：主脑和这位队友的工作往来折叠成一行，点开才看
const foldOpen=new Set(); let foldT=0;
function foldsSoon(){ if(S.conv&&S.conv.kind==='dm'){ clearTimeout(foldT); foldT=setTimeout(loadFolds,300) } }
const F_ST={working:'打螺丝中',waiting:'等前面的人',review:'等验收',done:'已完成'};
async function loadFolds(){
  if(!S.conv||S.conv.kind!=='dm') return;
  const cid=S.cur, peer=S.conv.peer;
  let j; try{ j=await (await fetch('/api/dm/work?member='+encodeURIComponent(peer))).json() }catch(_){ return }
  if(S.cur!==cid) return;
  const feed=$('#feed'); feed.querySelectorAll(':scope > .fold').forEach(x=>x.remove());
  if((j.tasks||[]).length&&feed.querySelector('.empty')) feed.innerHTML='';
  for(const t of j.tasks||[]){
    S.kids.set(t.id,t);
    const html='<div class="fold" data-task="'+t.id+'" data-conv="'+t.id+'"><button class="foldbtn" aria-expanded="'+foldOpen.has(t.id)+'"><span>'+t.messages.length+' 条消息往来：</span>'+stillImg(mainId(),20)+'<b data-raw>'+esc(mainName())+'</b><span class="fst">· '+(F_ST[t.state]||'')+'</span><svg class="i chev'+(foldOpen.has(t.id)?' up':'')+'"><use href="#i-chev"/></svg></button><div class="foldbody"'+(foldOpen.has(t.id)?'':' hidden')+'>'+t.messages.map(m=>msgHTML(m,t.id)).join('')+'</div></div>';
    const w=document.createElement('div'); w.innerHTML=html; const el=w.firstElementChild;
    const after=[...feed.children].find(r=>r.dataset&&r.dataset.ts&&+r.dataset.ts>t.created);
    if(after) feed.insertBefore(el,after); else feed.appendChild(el);
    el.querySelector('.foldbtn').onclick=()=>{ const body=el.querySelector('.foldbody'), open=body.hidden; body.hidden=!open; el.querySelector('.foldbtn').setAttribute('aria-expanded',open); el.querySelector('.chev').classList.toggle('up',open); if(open) foldOpen.add(t.id); else foldOpen.delete(t.id) };
    bindFiles(el); if(window.Merc) Merc.scan(el);
  }
}

// 顶部和输入框：跟着对话种类变
function threadChrome(){
  const c=S.conv, k=c&&c.kind, head=$('#headAv');
  let title=c?c.title:'HolaBot', sub='', edit=false, ph='说说要做什么，@ 谁就让谁来';
  head.innerHTML='';
  if(k==='hub'){ title=mainName(); sub='主脑 · 现在用 '+modelOf(mainId()); head.innerHTML=avSlot('head:'+mainId(),mainId(),36); edit=true; ph='跟 '+mainName()+' 说…（不用 @，有事都找我）' }
  else if(k==='dm'){ const m=member(c.peer); title=m.name; sub=(m.role==='helper'?'帮手 · 只接活，不开会':'大脑 · 参加开会')+' · 现在用 '+modelOf(c.peer); head.innerHTML=avSlot('head:'+c.peer,c.peer,36); edit=true; ph='直接找 '+m.name+'（'+mainName()+' 也看得到）' }
  else if(k==='group'){ sub=groupWho(c); head.innerHTML=grpSlot(c,36,'head'); edit=true; ph='在群里说话 = 这几位一起讨论' }
  if(!LIB.kind) $('#title').textContent=title;
  $('#tSub').textContent=sub; $('#tSub').hidden=!sub;
  $('#editThread').hidden=!edit;
  fillAvatars(head);
  input.dataset.idle=ph;
  $('#meetBtn').hidden = k==='dm'||k==='group';
  $('#meetBtn').title = k==='hub' ? '拉群讨论：拿到全员讨论组里开会' : '开会讨论：让几位大脑讨论出团队结论';
  $('#sendBtn').dataset.idle = k==='dm' ? '发送：由 Ta 回答' : k==='group' ? '发送：大家一起讨论' : '发送：由主脑回答';
  renderComposerState();
}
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

// 左上的 + 和左下"我"的菜单
function popMenu(sel){
  ['#plusMenu','#meMenu'].forEach(x=>{ if(x!==sel) $(x).hidden=true });
  if(sel){ const m=$(sel); m.hidden=!m.hidden; if(!m.hidden&&sel==='#meMenu') loadSpend() }
}
document.addEventListener('click',e=>{ if(!e.target.closest('#plusMenu,#meMenu,#newConv,#meBtn')) popMenu(null) });
$('#meMenu').addEventListener('click',e=>{ if(e.target.closest('button')) setTimeout(()=>popMenu(null),0) });
$('#meBtn').onclick=e=>{ e.stopPropagation(); popMenu('#meMenu') };
$('#newGroup').onclick=()=>{ popMenu(null); openGroupDlg(null) };
$('#addMate').onclick=()=>{ popMenu(null); openMember(null) };
$('#connPill').onclick=()=>{ $('#openSettings').click(); setTimeout(()=>goSet('connect'),0) };
async function loadSpend(){
  try{
    const j=await (await fetch('/api/spend')).json(); const day=(j.budget&&j.budget.perDay)||0, today=+j.today||0;
    $('#meSpend').hidden=false;
    $('#meSpendText').textContent='¥'+today.toFixed(2)+(day?' / ¥'+day:'');
    $('#meSpendBar').style.width=(day?Math.min(100,today/day*100):0)+'%';
  }catch(_){ $('#meSpend').hidden=true }
}
// "连接应用"按钮上：已经连上的外部工具（最多三个）
async function loadConnIcons(){ try{ S.mcp=await (await fetch('/api/mcp')).json(); renderConnIcons() }catch(_){} }
function renderConnIcons(){
  const on=((S.mcp&&S.mcp.servers)||[]).filter(x=>x.on);
  $('#connIcons').innerHTML=on.slice(0,3).map(x=>'<i data-raw>'+esc([...String(x.name||'?')][0])+'</i>').join('')+(on.length>3?'<small>+'+(on.length-3)+'</small>':'');
}

// ---------- live events
function connect(){
  const es=new EventSource('/api/events');
  es.onopen=()=>$('#conn').style.display='none';
  es.onerror=()=>$('#conn').style.display='block';
  es.onmessage=e=>{
    const ev=JSON.parse(e.data);
    if(ev.type==='init'||ev.type==='inboxItems'){S.dingArrivals=Array.isArray(ev.dingArrivals)?ev.dingArrivals:[];renderDingArrivals()}
    if(ev.type==='msg'&&S.dingArrivals?.length&&ev.msg?.inbox?.length){
      const ids=new Set(ev.msg.inbox.map(x=>x.id));S.dingArrivals=S.dingArrivals.filter(x=>x.conv!==ev.conv||!ids.has(x.id));renderDingArrivals();
    }
    if(ev.type==='init'){
      S.convs=ev.convs; S.members=ev.members; S.settings=ev.settings; S.profile=ev.profile||{}; S.skills=ev.skills||[]; S.projects=ev.projects||[]; renderMe(); renderBuild(ev.build); renderAccount(ev.account); whatsNew(); S.browser=ev.browser||null; renderBrowser(); document.body.dataset.ready='1'; if(window.hideSplash) hideSplash();
      if(!S.settings.uiLang){ api('settings',{uiLang:window.HOLA_LANG}); S.settings.uiLang=window.HOLA_LANG; }
      else if(S.settings.uiLang!==window.HOLA_LANG){ window.setHolaLang(S.settings.uiLang); location.reload(); return; }
      renderConvs();
      const pick=()=>{ const want=S.cur||store.get('hola.cur'); openConv(S.convs.some(c=>c.id===want)?want:(S.hub||S.convs[0]?.id||null), true) };
      api('hub').then(j=>{ S.hub=j.hub; S.group=j.group; pick() }).catch(pick);
      loadConnIcons();
    }
    else if(ev.type==='convs'){ S.convs=ev.convs; renderConvs(); if(S.conv){const c=S.convs.find(x=>x.id===S.cur); if(c){S.conv.title=c.title; Object.assign(S.conv,{members:c.members}); threadChrome()}} renderRun() }
    else if(ev.type==='state'){ const i=S.convs.findIndex(c=>c.id===ev.conv.id); if(i>=0) S.convs[i]=ev.conv; S.busy.set(ev.conv.id, ev.conv.working||[]); S.busyPhase.set(ev.conv.id, ev.conv.phase||''); const k=S.kids.get(ev.conv.id); if(k){ Object.assign(k, ev.conv); if(S.conv&&S.conv.kind==='hub'){ renderBoard(); refreshTaskCards() } } else if(i<0) foldsSoon(); renderConvs(); if(ev.conv.id===S.cur||k){ renderRun(); if(ev.conv.id===S.cur) renderUnder() } }
    else if(ev.type==='msg'){ if(ev.conv===S.cur){ putMsg(ev.msg, ev.msg.from==='boss'); markSeen(S.cur) } else if(S.kids.has(ev.conv)&&S.conv&&S.conv.kind==='group') putMsg(ev.msg, ev.msg.from==='boss', ev.conv); else if(!S.convs.some(c=>c.id===ev.conv)) foldsSoon(); if(LIB.kind&&(ev.msg.files||ev.msg.attachments)) libReload() }
    else if(ev.type==='library'){ if(LIB.kind) libReload() }
    else if(ev.type==='hints'){ if(ev.conv===S.cur&&S.conv){ S.conv.ruleHints=ev.hints; renderHints() } }
    else if(ev.type==='board'){ if(ev.conv===S.cur&&S.conv){ S.conv.board=ev.board; renderBoard() } else if(S.kids.has(ev.conv)){ S.kids.get(ev.conv).board=ev.board; if(S.conv&&S.conv.kind==='hub'){ renderBoard(); refreshTaskCards() } } else foldsSoon() }
    else if(ev.type==='child'){ if(ev.parent===S.cur&&S.conv){ S.kids.set(ev.conv.id,{...ev.conv,messages:[],board:null}); if(S.conv.kind==='group'){ const g=$('#feed .ghint'); if(g) g.remove(); feedFor(ev.conv.id) } else renderBoard() } }
    else if(ev.type==='officeCli'){ S.officeCli=ev.officeCli; cliRefresh() }
    else if(ev.type==='officeAlert') cliAlert(ev.alert);
    else if(ev.type==='mcp'){ S.mcp=ev.mcp; renderConnIcons(); if($('#settings').open&&setSec==='connect'&&!(document.activeElement&&document.activeElement.closest('#mcpForm'))) renderMcp() }
    else if(ev.type==='browser'){ S.browser=ev.browser; renderBrowser() }
    else if(ev.type==='proc'){ if(ev.conv===S.cur||S.kids.has(ev.conv)) addStep(ev.id,ev.item,ev.conv) }
    else if(ev.type==='draft'){ if((ev.conv===S.cur||S.kids.has(ev.conv))&&S.conv){ const m=(convMsgs(ev.conv)||[]).find(x=>x.id===ev.id); if(m&&m.status==='running'){ m.draft=ev.text; putMsg(m,false,ev.conv) } } }
    else if(ev.type==='projects'){ S.projects=ev.projects||[]; renderConvs() }
    else if(ev.type==='skills'){ S.skills=ev.skills||[]; if($('#skillsDlg').open) renderSkills() }
    else if(ev.type==='account'){ renderAccount(ev.account) }
    else if(ev.type==='profile'){ S.profile=ev.profile; renderMe(); if(S.conv) renderConv() }
    else if(ev.type==='memory'){ memoryPanel.event(ev); }
    else if(ev.type==='members'){ S.members=ev.members; renderConvs(); threadChrome(); renderLights(); if($('#feed .empty')) renderEmpty(); if($('#teamDlg').open) renderTeam() }
    else if(ev.type==='settings'){ const pv=!!S.settings.showProcess; S.settings=ev.settings; S.members=ev.members; renderConvs(); threadChrome(); renderLights(); if(pv!==!!S.settings.showProcess&&S.conv) renderConv() }
  };
}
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
if(window.Merc){ Merc.wall($('#wall')); Merc.bead(); Merc.scan(document) }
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
renderUnder(); connect();

// ---------- 5.0：侧栏顶上的模式切换：创作、编程在新页面（/web/），点了就过去；聊天就是这一页
document.querySelectorAll('#modes [data-go]').forEach(b=>b.addEventListener('click',()=>{ const g=b.dataset.go; if(g!=='chat') location.href='/web/#'+g; }));
