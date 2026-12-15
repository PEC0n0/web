'use strict';
(()=>{
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const chapters=['概述','一次与二次系统','IEC 61850 标准','关键技术','新一代解决方案','典型设计 · 汤城站'];
const chapter=c=>'第'+'一二三四五六'[c-1]+'章';
const key='peco-substation-v1';
let state={at:0,done:{},stars:{},answers:{},notes:{}};
const warning=()=>$('warn').textContent=' 当前浏览器未允许保存，关闭后记录可能丢失。';
try{Object.assign(state,JSON.parse(localStorage.getItem(key)||'{}'))}catch{warning()}
const save=()=>{try{localStorage.setItem(key,JSON.stringify(state))}catch{warning()}};
const linkId=()=>pages.findIndex(p=>p.k===location.hash.slice(1));
let at=linkId()>=0?linkId():(pages[state.at]?state.at:0);
const pic=k=>$('pic-'+k)?'data:image/webp;base64,'+$('pic-'+k).textContent:'pages/'+k+'.webp';
const studied=arr=>arr.filter(p=>state.done[p.k]).length;
function outline(){
 let books=chapters.map((title,i)=>{
  const items=pages.filter(p=>p.c===i+1);
  return `<details ${pages[at].c===i+1?'open':''}><summary><span>0${i+1}</span>${title}<small>${studied(items)}/${items.length}</small></summary>${units.filter(u=>u.c===i+1).map(u=>`<button class="unit ${u===units[pages[at].u]?'on':''}" data-to="${u.start}">${u.name}<small>${pages.slice(u.start,u.end+1).every(p=>state.done[p.k])?'✓ ':''}${pages[u.start].n}–${pages[u.end].n}</small></button>`).join('')}</details>`
 }).join('');
 let num=studied(pages.slice(0,259));
 return `<div class="progress"><div class="row"><b>课件进度</b><span>${num} / 259 页</span></div><progress value="${num}" max="259"></progress><div class="row"><small>另附案例 ${studied(pages.slice(259))} / 5 页</small><button class="resume" data-to="${Math.max(0,pages.findIndex(p=>!state.done[p.k]))}">${studied(pages)===264?'回到开头':'首个未学页'} ↗</button></div></div><div class="out">${books}</div>`
}
function progress(){
 const p=pages[at];
 $('outline').innerHTML=outline();
 $('done').textContent=state.done[p.k]?'✓ 已学完':'标为已学';
 $('star').textContent=state.stars[p.k]?'★ 已收藏':'☆ 收藏本页';
 $('star').setAttribute('aria-pressed',!!state.stars[p.k]);
 $('done').setAttribute('aria-pressed',!!state.done[p.k]);
 $('go').textContent=at===263?'学完，看进度':state.done[p.k]?'继续下一页 →':'学完，下一页 →';
}
function go(i){
 if(!pages[i])return;
 $('drawer').close();$('zoom').close();
 at=i;
 try{history.replaceState(null,'','#'+pages[i].k)}catch{}
 render()
}
function render(){
 const p=pages[at],u=units[p.u],count=pages.filter(t=>t.c===p.c).length;
 state.at=at;save();progress();
 document.title=p.title+' · 智能变电站技术';
 $('crumb').textContent=chapter(p.c)+'　/　'+u.name;
 $('where').textContent=(p.c===6?'典型设计 PDF':'课件原页 · PPT')+'　'+String(p.n).padStart(2,'0')+' / '+count;
 $('slide').src=pic(p.k);$('slide').alt=chapter(p.c)+'第'+p.n+'页　'+p.title;
 $('sheet').className=p.c===6?'pdf':'';
 $('total').textContent=count;$('num').max=count;$('num').value=p.n;
 $('prev').disabled=!at;$('next').textContent=at===263?'看进度':p.n===count?'下一章 →':'下一页 →';
 $('tag').textContent='逐页导学　/　'+String(p.u+1).padStart(2,'0')+'　'+u.name;
 $('title').textContent=p.title;$('guide').textContent=p.note;
 $('transcript').textContent=p.src+'\n\n文字取自课件，公式、图片及版式请对照原页。';
 $('source').open=false;$('notes').open=false;
 $('memo').value=state.notes[p.k]||'';
 $('notes').querySelector('summary').textContent='本页笔记'+($('memo').value?' · 已记录':'');
 $('extra').innerHTML=extra(p);
 const ids=quiz.map((q,i)=>q.page===at?i:-1).filter(i=>i>=0);
 $('exercise').innerHTML=ids.map(i=>`<div class="practice" data-id="${i}">${question(i,false)}</div>`).join('');
 if(!ids.length)$('exercise').innerHTML=`<button class="launch" data-q="${quiz.findIndex(q=>!q.orig&&q.page===u.end)}">本节自测　·　${u.name}<span>↗</span></button>`;
 $('paper').querySelector('.label').title=p.title;
 window.scrollTo(0,0)
}
function question(i,review){
 const q=quiz[i],v=state.answers[i],answered=v!==undefined,p=pages[q.page];
 return `<div class="row"><strong>${q.orig?(p.c===1?'例题辨析 · 参考判断':'课件例题'):'本节自测 · 自编'}</strong>${review?`<button data-to="${q.page}">第${p.c}章 P${p.n} ↗</button>`:''}</div><p>${esc(q.q)}</p>${q.opts.map((s,j)=>`<button class="opt ${answered&&q.ok===j?'yes':v===j?'no':''}" data-pick="${j}" ${answered?'disabled':''}><b>${'ABCD'[j]}</b> ${esc(s)}</button>`).join('')}${answered?`<div class="why" role="status"><b>${v===q.ok?'答对了':'再想一下，参考选项为 '+'ABCD'[q.ok]}</b>　${esc(q.why)} <button data-retry>重做</button></div>`:''}`
}
const glossary=[
 ['一次 / 二次','一次设备接入电能主回路，二次设备负责测量、保护、控制与监视。','1-10'],
 ['三层两网','过程层接触现场，间隔层负责局部判断，站控层管理全站。两网按连接层次分为过程层网与站控层网。','1-28'],
 ['CT / TA　PT / TV','前一组指电流互感器，后一组指电压互感器。','2-15'],
 ['MU · 合并单元','汇集、对齐多路采样值，向保护或测控装置传送。','2-46'],
 ['智能终端','上报状态，将控制信息转换成接点输出。','2-48'],
 ['IED · 智能电子设备','例如保护和测控装置。一个 IED 可以包含多个逻辑设备和逻辑节点。','3-28'],
 ['SV · 采样值','想看电流波形，需连续取得一组组瞬时值。典型路径为 MU 到保护装置，可经交换机或点对点传送。','1-32'],
 ['GOOSE · 事件与控制','开关变位、联锁信息、保护跳闸等都可用 GOOSE 传递。直跳也能采用 GOOSE。','1-32'],
 ['MMS · 制造报文规范','站控层常见，支持监控主机与 IED 之间的数据读写、报告及控制服务。','1-33'],
 ['四遥','遥测读数值，遥信读状态，遥控发分合命令，遥调改变设定。','2-54'],
 ['XML / SCL','XML 给出标记与嵌套语法，SCL 用 XML 表达变电站配置。','3-29'],
 ['LD → LN → DO → DA','逻辑设备、逻辑节点、数据对象、数据属性。从功能逐层定位到具体的数据项。','3-28'],
 ['ICD / SSD / SCD / CID / CCD','ICD 设备能力、SSD 系统需求、SCD 全站配置、CID 单台实例、CCD 过程层回路。','3-34'],
 ['PPS / IRIG-B / PTP','秒脉冲给出秒边界，B 码还携带编码时间，PTP 通过网络高精度对时。','4-11'],
 ['插值 / 序号 / 乒乓同步','按共同目标时刻估值、按源端同步后的序号配对、借助往返时间估计通道延时。','4-23'],
 ['采集执行单元','新方案整合 MU 和智能终端，兼顾采样、状态与控制。','5-23']
];
const paths=[
 ['网采网跳','采样与跳闸都经过交换机，便于共享数据。'],
 ['直采网跳','采样用专线，跳闸命令经过交换机。'],
 ['直采直跳','两条保护路径都用点对点连接，其他业务仍可组网。']
];
function scheme(i){
 return `<div class="mini"><b>沿着信号走一遍</b><div class="switch">${paths.map((p,j)=>`<button data-path="${j}" aria-pressed="${i===j}">${p[0]}</button>`).join('')}</div>
 <div class="flow">互感器 → 合并单元 <em>SV</em> → ${!i?'交换机 → ':''}保护</div>
 <div class="flow">保护 <em>GOOSE</em> → ${i<2?'交换机 → ':''}智能终端 → 断路器</div>
 <small>${paths[i][1]}</small></div>`
}
function extra(p){
 if(p.k==='1-1'||p.c===1&&p.n>=35)return scheme(p.n===1||p.n>40?2:p.n>37?1:0);
 if(['1-28','1-32','1-33','3-2','3-3','3-14'].includes(p.k))return `<div class="mini"><b>补充讲解 · 三种报文怎样选</b>${glossary.slice(6,9).map(([t,s])=>`<details><summary>${t}</summary>${s}</details>`).join('')}</div>`;
 if(p.c===3&&p.n>=34&&p.n<=42)return `<div class="mini"><b>从需求到实例</b><div class="flow">SSD + ICD → SCD → CID</div><small>系统需求和设备能力汇成全站配置，再提取单台实例。国内工程还会用 CCD 描述过程层回路。</small></div>`;
 if(p.c===4&&p.n>=25&&p.n<=28)return `<div class="mini"><b>试算 · 假设去回程延时相同</b><label>总耗时 <input type="number" id="round" value="12" min="0"> ms</label><label>从站等待 <input type="number" id="wait" value="2" min="0"> ms</label><div class="flow" id="answer" aria-live="polite">单程 (12 − 2) ÷ 2 = 5 ms</div></div>`;
 return ''
}
function panel(title,html){
 $('panelTitle').textContent=title;
 $('content').innerHTML=html;
 if(!$('drawer').open)$('drawer').showModal();
 $('content').scrollTop=0
}
function listing(items,notes=false){
 return items.map(p=>`<button class="result" data-to="${pages.indexOf(p)}"><small>第${p.c}章 · P${p.n}　${units[p.u].name} ${state.done[p.k]?'✓':''}</small>${esc(p.title)}${notes&&state.notes[p.k]?`<small>${esc(state.notes[p.k])}</small>`:''}</button>`).join('')||'<p>暂无记录。可换个关键词，或先去课件页学习。</p>'
}
function find(){
 panel('搜索全课',`<input type="search" id="query" placeholder="输入关键词或页码，如 3-28" aria-label="搜索全课"><div id="hits"></div>`);
 const query=$('query'),norm=s=>s.toLowerCase().replace(/\s/g,'');
 query.oninput=()=>{
  const q=norm(query.value),arr=pages.filter(p=>/^\d-\d+$/.test(q)?q===p.k:norm([p.title,p.note,p.src,state.notes[p.k],units[p.u].name].join(' ')).includes(q));
  $('hits').innerHTML=`<p>${arr.length} 页</p>`+listing(arr)
 };
 query.oninput();query.focus()
}
let run=[],cursor=0;
function tests(mode='all'){
 const wrong=i=>state.answers[i]!==undefined&&state.answers[i]!==quiz[i].ok;
 const count=quiz.filter((q,i)=>state.answers[i]===q.ok).length;
 panel('练习与错题',`<h2>已答对 ${count} / ${quiz.length} 题</h2><p>33 道小节自测，另有 11 道课件例题与辨析。</p><div class="switch">${[['all','全部'],['wrong','错题'],['new','未答'],['here','本章']].map(([k,t])=>`<button data-mode="${k}" aria-pressed="${mode===k}">${t}</button>`).join('')}</div><div id="list"></div>`);
 run=quiz.map((q,i)=>i).filter(i=>mode==='wrong'?wrong(i):mode==='new'?state.answers[i]===undefined:mode==='here'?pages[quiz[i].page].c===pages[at].c:true).sort((a,b)=>quiz[a].page-quiz[b].page);
 $('list').innerHTML=run.map(i=>{const p=pages[quiz[i].page];return `<button class="result" data-q="${i}"><small>第${p.c}章 P${p.n}　${state.answers[i]===undefined?'未答':wrong(i)?'待订正':'✓ 正确'}</small>${esc(quiz[i].q)}</button>`}).join('')||'<p>这里暂时没有题目。</p>'
}
function ask(i){
 if(!run.includes(i))run=[i];
 cursor=run.indexOf(i);
 panel('练习　'+(cursor+1)+' / '+run.length,`<div class="practice" data-id="${i}">${question(i,true)}</div><div class="row"><button data-mode="all">全部练习</button>${cursor+1<run.length?`<button class="primary" data-q="${run[cursor+1]}">下一题 →</button>`:'<button data-mode="wrong">看错题</button>'}</div>`)
}
function summary(){
 const left=pages.filter(p=>!state.done[p.k]);
 panel('学习进度',`<h2>课件 ${studied(pages.slice(0,259))} / 259 页</h2><p>设计案例 ${studied(pages.slice(259))} / 5 页</p><button data-mode="all" class="primary">进入自测</button><h3>${left.length?'尚未标记学完':'全部学完，可以回顾错题了'}</h3>${left.length?listing(left):''}`)
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 const d=b.dataset;
 if(b.classList.contains('close'))b.closest('dialog').close();
 if('to' in d)go(+d.to);
 if('path' in d)$('extra').innerHTML=scheme(+d.path);
 if('mode' in d)tests(d.mode);
 if('q' in d){if(!b.closest('dialog'))run=[];ask(+d.q)}
 if('pick' in d||'retry' in d){
  const holder=b.closest('.practice'),i=Number(holder.dataset.id);
  if('retry' in d)delete state.answers[i];else state.answers[i]=+d.pick;
  save();
  document.querySelectorAll('[data-id="'+i+'"]').forEach(el=>el.innerHTML=question(i,!!el.closest('dialog')))
 }
});
$('memo').oninput=()=>{state.notes[pages[at].k]=$('memo').value;save()};
$('extra').addEventListener('input',()=>{
 const x=$('round').valueAsNumber,y=$('wait').valueAsNumber;
 $('answer').textContent=x>=y&&y>=0&&Number.isFinite(x)?`单程 (${x} − ${y}) ÷ 2 = ${+(0.5*(x-y)).toFixed(6)} ms`:'请输入非负数，等待时间不能超过总耗时。'
});
$('terms').onclick=()=>panel('术语速查 · 点按看原页',glossary.map(([t,s,k])=>`<button class="result" data-to="${pages.findIndex(p=>p.k===k)}"><b>${t} ↗</b><small>${s}</small></button>`).join(''));
$('find').onclick=find;$('test').onclick=()=>tests();
$('menu').onclick=()=>panel('课程目录',outline());
$('saved').onclick=()=>panel('收藏与笔记',listing(pages.filter(p=>state.stars[p.k]||state.notes[p.k]),true));
$('star').onclick=()=>{let k=pages[at].k;state.stars[k]=!state.stars[k];save();progress()};
$('done').onclick=()=>{let k=pages[at].k;state.done[k]=!state.done[k];save();progress()};
$('go').onclick=()=>{state.done[pages[at].k]=true;save();progress();$('next').click()};
$('prev').onclick=()=>go(at-1);
$('next').onclick=()=>at===263?summary():go(at+1);
$('num').onchange=()=>{let n=$('num').valueAsNumber;if(Number.isInteger(n)&&n>=1&&n<=+$('num').max)go(at+n-pages[at].n);else $('num').value=pages[at].n};
$('num').onkeydown=e=>{if(e.key==='Enter')$('num').blur()};
$('num').onfocus=()=>$('num').select();
let factor=1;
function scale(n){
 const pane=$('pan'),img=$('big'),ratio=pages[at].c===6?595/842:4/3;
 factor=Math.max(1,Math.min(8,n));
 img.style.width=Math.floor(Math.min(pane.clientWidth,pane.clientHeight*ratio)*factor)+'px';
}
$('enlarge').onclick=$('sheet').onclick=()=>{$('big').src=$('slide').src;$('zoom').showModal();scale(1);$('pan').scrollTo(0,0)};
$('minus').onclick=()=>scale(factor/1.5);$('plus').onclick=()=>scale(factor*1.5);
$('fit').onclick=()=>scale(1);$('big').onclick=()=>scale(factor>1?1:2);
window.addEventListener('resize',()=>{if($('zoom').open)scale(factor)});
document.addEventListener('keydown',e=>{
 if(e.altKey||e.ctrlKey||e.metaKey||document.querySelector('dialog[open]')||/INPUT|TEXTAREA/.test(e.target.tagName))return;
 if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();go(at+(e.key==='ArrowRight'?1:-1))}
});
window.addEventListener('hashchange',()=>{if(linkId()>=0)go(linkId())});
render()
})();
