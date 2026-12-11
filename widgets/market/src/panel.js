import {connectHost} from './host.js';
import {QUOTE_FRESH_MS,usableMarketQuote} from './chart-subscription.js';
import {observeMinute} from './price.js';
import {createPanelSubscription} from './panel-subscription.js';
import {trendWindow} from './panel-trend.js';
import {updateCandleWindow} from './chart-candles.js';
import {createCandleUpdates} from './candle-updates.js';
import {$,marketId,marketName,pair,quoteKey,quoteId,percentage,tone,timeText,element,canvasContext,drawLine,formatQuote} from './market-ui.js';

const ranges = [
  {hours:1,label:'1小时',short:'1h',period:'1m',minutes:1}, {hours:4,label:'4小时',short:'4h',period:'5m',minutes:5},
  {hours:6,label:'6小时',short:'6h',period:'5m',minutes:5}, {hours:8,label:'8小时',short:'8h',period:'5m',minutes:5},
  {hours:12,label:'12小时',short:'12h',period:'15m',minutes:15}, {hours:24,label:'24小时',short:'24h',period:'30m',minutes:30},
  {hours:72,label:'3天',short:'3d',period:'1h',minutes:60}, {hours:168,label:'7天',short:'7d',period:'4h',minutes:240},
];
const sizeWidths={small:320,medium:430,large:540};
const statusText={connected:'在线',connecting:'连接中',reconnecting:'恢复中',idle:'未订阅',stopped:'已停止'};
const host = await connectHost();
const query=new URLSearchParams(location.search);
const isDetail=query.get('role')==='details';
document.body.className='market-body';
document.body.innerHTML=`<main class="market-panel"><div class="market-top"><span>币安</span><button id="panel-more" type="button" aria-label="警报和历史" aria-expanded="false">⋯</button></div>
  <div class="panel-tools"><h1 id="watch-title">市场观察</h1><div class="tool-row"><button id="show-list" type="button">列表</button><button id="show-grid" type="button">网格</button><button class="market-accent" id="watch-add" type="button">＋ 添加</button></div></div>
  <div class="range-bar"><label>走势 <select id="watch-range" aria-label="走势区间"></select></label><select id="watch-size" aria-label="组件尺寸"><option value="" disabled>自定义</option><option value="small">小</option><option value="medium">中</option><option value="large">大</option></select><span id="market-status">等待行情</span></div>
  <div id="panel-menu" class="panel-menu" hidden><button data-detail="rules" type="button">全部警报</button><button data-detail="history" type="button">触发历史</button></div>
  <div id="panel-message" class="market-message" role="status" hidden></div>
  <div id="watch-rows" class="watch-rows" aria-label="自选标的"></div><div class="market-footer"><span id="watch-count"></span><span>虚线 · 警报价位</span></div></main>
  <dialog id="watch-editor" class="market-dialog"><form id="watch-form"><div class="dialog-head"><h2 id="watch-editor-title"></h2><button id="watch-cancel" type="button">关闭</button></div>
  <label>搜索<input id="watch-search" placeholder="交易对或基础资产" maxlength="40" autocomplete="off"></label>
  <label>市场<select id="watch-market"><option value="">全部</option><option value="spot">现货</option><option value="usd_m">USDT 永续</option></select></label>
  <label>交易对<select id="watch-choice" required></select></label><label>显示别名<input id="watch-alias" maxlength="32" placeholder="可选" autocomplete="off"></label>
  <p id="watch-hint" class="market-hint"></p><p id="watch-error" class="market-message" role="alert" hidden></p><div class="tool-row"><button id="move-up" type="button">上移</button><button id="move-down" type="button">下移</button><button id="watch-remove" type="button">移出</button><button id="watch-save" class="market-accent" type="submit">保存</button></div></form></dialog>`;

const message = (id,text='') => { $(id).textContent=text; $(id).hidden=!text; };
let panelMessageSource;
const report = (error,source='panel') => {
  panelMessageSource=source;
  message('panel-message',error?.message ?? String(error ?? ''));
};
const clearQuoteError=()=>{ if (panelMessageSource==='quotes') report(); };
let items=[], catalog=new Map(), rules=[], quotes=new Map(), marketTickers={}, marketStatus={};
let minuteQuotes=new Map();
let quoteSnapshotAt=0, quoteExpiryTimer;
let firstFrameSent=false;
let layout='list', range=ranges[1], editing=null, dragging=null, saving=false;
let catalogVersion=null, catalogKeys='', infoRequest=null;
let searchResults=new Map(), searchState='waiting', searchSequence=0, searchTimer;
const history=new Map();
const emptyHistory=[];
let scrollHistoryTimer;
const rowMap=new Map();
const root=$('watch-rows');
const rowVisibility=new IntersectionObserver(entries=>{
  let needsPaint=false;
  for (const {target,isIntersecting} of entries) {
    const row=rowMap.get(target.dataset.item);
    if (row?.row!==target||row.visible===isIntersecting) continue;
    row.visible=isIntersecting;
    if (isIntersecting) {
      row.paintKey=row.linesKey=null;
      needsPaint=true;
    }
  }
  if (needsPaint) paintRows();
},{root});
const selectedItem = () => searchResults.get($('watch-choice').value) ?? items.find(item=>marketId(item)===$('watch-choice').value);

for (const option of ranges) $('watch-range').append(new Option(option.label,String(option.hours)));
$('watch-size').hidden=isDetail;
function paintControls() {
  $('show-list').setAttribute('aria-pressed',layout==='list');
  $('show-grid').setAttribute('aria-pressed',layout==='grid');
  $('watch-range').value=String(range.hours);
}
function setSizeLabel() {
  const width=document.documentElement.clientWidth;
  $('watch-size').value=Object.keys(sizeWidths).find(size=>Math.abs(width-sizeWidths[size])<=3) ?? '';
  document.body.dataset.density=width<360?'small':width>=500?'large':'medium';
}
function setMenu(open) { $('panel-menu').hidden=!open; $('panel-more').setAttribute('aria-expanded',open); }
$('panel-more').onclick=()=>setMenu($('panel-menu').hidden);
document.addEventListener('click',event=>{ if (!event.target.closest('#panel-menu,#panel-more')) setMenu(false); });
document.addEventListener('keydown',event=>{ if (event.key==='Escape') setMenu(false); });
for (const button of document.querySelectorAll('[data-detail]')) button.onclick=()=>{
  setMenu(false);
  void host.request('view.openDetails',{page:button.dataset.detail}).catch(report);
};
$('watch-size').onchange=async()=>{
  const control=$('watch-size'); control.disabled=true;
  try { await host.request('view.resizeMarket',{size:control.value}); report(); }
  catch (error) { report(error); }
  finally { control.disabled=false; setSizeLabel(); }
};

async function setLayout(next) {
  if (layout===next) return;
  try { await host.request('market.preferences',{layout:next}); layout=next; paintControls(); buildRows(); report(); }
  catch (error) { report(error); }
}
$('show-list').onclick=()=>void setLayout('list');
$('show-grid').onclick=()=>void setLayout('grid');
$('watch-range').onchange=async()=>{
  const next=ranges.find(option=>option.hours===Number($('watch-range').value));
  if (!next || next===range) return;
  $('watch-range').disabled=true;
  try {
    await host.request('market.preferences',{rangeHours:next.hours});
    range=next; history.clear();
    for (const row of rowMap.values()) row.trend=null;
    paintRows(); report(); void loadHistory();
  } catch (error) { report(error); }
  finally { $('watch-range').disabled=false; paintControls(); }
};

function buildRows() {
  rowVisibility.disconnect();
  root.classList.toggle('watch-grid',layout==='grid'); root.replaceChildren(); rowMap.clear();
  for (const item of items) {
    const id=marketId(item);
    const row=element('article',undefined,'watch-row'); row.dataset.item=id;
    row.innerHTML=`<button type="button" class="watch-grip" draggable="true" aria-label="拖动排序或打开编辑">⠿</button>
      <div class="watch-name"><b></b><small class="watch-market"></small><small class="daily-change"><span>24h</span> <strong>—</strong></small></div>
      <button type="button" class="watch-trend"><canvas aria-hidden="true"></canvas><span class="trend-status" hidden></span></button>
      <div class="watch-value"><div class="last-price quote-value">—</div><div class="range-change"><span></span> <strong>—</strong></div></div>
      <div class="watch-actions"><button type="button" class="edit-watch" aria-label="编辑自选">⋯</button></div>`;
    const by=selector=>row.querySelector(selector);
    by('.watch-grip').onclick=by('.edit-watch').onclick=()=>openEditor(id);
    const chart=by('.watch-trend');
    chart.onclick=()=>void host.request('view.openDetails',{page:`market-chart:${id}`}).catch(report);
    rowMap.set(id,{row,name:by('b'),market:by('.watch-market'),daily:by('.daily-change strong'),last:by('.last-price'),range:by('.range-change strong'),rangeLabel:by('.range-change span'),canvas:by('canvas'),trendStatus:by('.trend-status'),chart});
    root.append(row);
    rowVisibility.observe(row);
  }
  if (!items.length) root.append(element('p','从「添加」选择币安现货或 USDT 永续。','watch-empty'));
  $('watch-count').textContent=`${items.length} / 20 个自选`;
  paintRows();
}

function drawTrend(canvas,{start,end,segments},active) {
  const context=canvasContext(canvas);
  if (!context || !segments.length) return;
  const {ctx,width,height}=context;
  const values=segments.flatMap(points=>points.map(point=>point.price));
  const rawLow=Math.min(...values),rawHigh=Math.max(...values);
  const span=rawHigh-rawLow || rawHigh*.004;
  const near=active.map(({rule})=>Number(rule.threshold)).filter(p=>p>=rawLow-span*.5&&p<=rawHigh+span*.5);
  const low=Math.min(rawLow,...near)-span*.12,high=Math.max(rawHigh,...near)+span*.12;
  const x=time=>2+(width-4)*(time-start)/(end-start);
  const y=p=>height-4-(height-8)*(p-low)/(high-low);
  for (const points of segments) {
    const color=points.at(-1).price>=points[0].price?'#74dabb':'#fa9a92';
    ctx.strokeStyle=color; ctx.lineWidth=1.4; ctx.beginPath();
    for (const [index,{time,price}] of points.entries()) {
      if (index===0) ctx.moveTo(x(time),y(price)); else ctx.lineTo(x(time),y(price));
    }
    ctx.stroke();
    ctx.lineTo(x(points.at(-1).time),height); ctx.lineTo(x(points[0].time),height);
    ctx.closePath(); ctx.fillStyle=`${color}18`; ctx.fill();
  }
  let above=0, below=0;
  for (const {rule} of active) {
    const value=Number(rule.threshold);
    if (value>high) { above++; continue; }
    if (value<low) { below++; continue; }
    drawLine(ctx,1,y(value),width-1,y(value),'#e9bc83',rule.key.priceKind==='mark'?[2,3]:[5,3]);
  }
  ctx.fillStyle='#e9bc83'; ctx.font='9px Consolas, monospace'; ctx.textAlign='right';
  if (above) ctx.fillText(`↑${above}`,width-2,9);
  if (below) ctx.fillText(`↓${below}`,width-2,height-1);
}

function paintRows(force=false) {
  if (document.hidden) return;
  const elapsed=performance.now()-quoteSnapshotAt;
  for (const item of items) {
    const id=marketId(item), row=rowMap.get(id), instrument=catalog.get(id) ?? item;
    if (!row?.visible) continue;
    const quote=quotes.get(`${id}:last`), ticker=marketTickers[id];
    const live=usableMarketQuote(quote,elapsed);
    const last=quote?.quality==='fresh'&&!live?{...quote,quality:'stale'}:quote;
    const direction=live?(minuteQuotes.get(`${id}:last`)?.direction ?? null):null;
    const active=rules.filter(({rule,state})=>rule.enabled&&!state.completed&&marketId(rule.key)===id);
    const series=history.get(id);
    const now=marketStatus[item.market]?.sourceNow ?? Date.now(), step=range.minutes*60_000;
    const linesKey=JSON.stringify(active.map(({rule})=>[rule.key.priceKind,rule.direction,rule.threshold]));
    const trend=trendWindow(series?.rows??emptyHistory,now,range.hours,step,live,row.trend);
    const repaint=force||row.trend!==trend||row.linesKey!==linesKey;
    const rowKey=JSON.stringify([linesKey,range.short,item.alias,pair(instrument),instrument.status,
      last?.price,last?.quality,last?.sourceUtcMs,direction,ticker?.changePercent,ticker?.fresh,ticker?.time,series?.error]);
    if (!repaint&&row.paintKey===rowKey) continue;
    row.name.textContent=item.alias || pair(instrument);
    row.name.title=pair(instrument);
    row.market.textContent=`${item.alias ? `${pair(instrument)} · ` : ''}${marketName(instrument)}`;
    row.market.title=instrument.status&&instrument.status!=='TRADING'?`币安状态 ${instrument.status}`:'';
    formatQuote(row.last,last,direction);
    const daily=typeof ticker?.changePercent==='string'?Number(ticker.changePercent):NaN;
    row.daily.textContent=percentage(daily); row.daily.className=ticker?.fresh?tone(daily):'stale';
    row.daily.title=ticker?`${ticker.fresh?'':'上次统计 · '}滚动24小时 · ${timeText(ticker.time)}`:'等待24小时统计';
    const hasHistory=trend.segments.length>0;
    row.rangeLabel.textContent=range.short;
    const updating=trend.updating&&!series?.error;
    row.range.textContent=trend.complete||!series?percentage(trend.change):updating?'更新中':'历史不足';
    row.range.className=series?.error||!trend.complete?'stale':tone(trend.change);
    row.range.title=trend.complete?'按覆盖区间起点的 K 线开盘价计算':updating?'等待当前周期首根 K 线':'等待所选区间的连续 K 线';
    row.trendStatus.hidden=hasHistory;
    row.trendStatus.textContent=series?.error?'走势暂不可用':'加载走势';
    row.chart.title=['打开 K 线与警报',series?.error?(hasHistory?'上次走势 · 更新失败':'走势暂不可用'):'',...active.map(({rule})=>`${rule.key.priceKind==='mark'?'标记':'成交'} ${rule.direction==='up'?'≥':'≤'} ${rule.threshold}`)].filter(Boolean).join(' · ');
    row.chart.setAttribute('aria-label',`打开 ${pair(instrument)} ${marketName(instrument)}的 K 线与警报${active.length?`，${active.length} 条警报监控中`:''}`);
    if (repaint) drawTrend(row.canvas,trend,active);
    row.paintKey=rowKey; row.trend=trend; row.linesKey=linesKey;
  }
  if (!firstFrameSent && [...rowMap.values()].some(row=>row.visible&&row.trend?.segments.some(segment=>segment.length>=2))) {
    firstFrameSent=true;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      void host.request('market.surfacePainted').catch(()=>{});
    }));
  }
}

function historyRequests() {
  if (document.hidden) return [];
  const selected=range;
  const limit=Math.ceil(selected.hours*60/selected.minutes)+2;
  const viewport=root.getBoundingClientRect();
  if (!viewport.height) return [];
  const requests=[];
  for (const item of items) {
    const id=marketId(item), rect=rowMap.get(id)?.row.getBoundingClientRect();
    if (!rect||rect.bottom<=viewport.top||rect.top>=viewport.bottom) continue;
    requests.push({key:quoteKey(item),interval:selected.period,limit,knownRevision:history.get(id)?.revision,tailUpdates:true});
  }
  return requests;
}

const historyUpdates=createCandleUpdates(host,{
  read:historyRequests,
  apply(series) { applyHistory(series); paintRows(); },
  fail(_error,views) {
    for (const {key} of views) {
      const id=marketId(key);
      history.set(id,{...history.get(id),rows:history.get(id)?.rows??emptyHistory,error:true});
    }
    paintRows();
  },
});
const loadHistory=()=>historyUpdates.restart();
function queueHistory() {
  clearTimeout(scrollHistoryTimer);
  scrollHistoryTimer=setTimeout(loadHistory,120);
}

function applyHistory(series) {
  for (const {key,rows,revision,warning,windowStart} of series) {
    const id=marketId(key);
    const previous=history.get(id), error=!!warning;
    if (!rows&&previous?.revision===revision&&previous.error===error) continue;
    history.set(id,{rows:updateCandleWindow(previous?.rows??emptyHistory,rows,windowStart),revision,error});
  }
}

function paintStatus() {
  const status=$('market-status');
  const label=[['spot','现货'],['usd_m','永续']].filter(([market])=>items.some(item=>item.market===market)).map(([market,label])=>`${label} ${statusText[marketStatus[market]?.status] ?? '等待'}`).join(' · ') || '未订阅';
  const title=[marketStatus.spot?.error,marketStatus.usd_m?.error].filter(Boolean).join('\n');
  if (status.textContent!==label) status.textContent=label;
  if (status.title!==title) status.title=title;
}

function scheduleQuoteExpiry() {
  clearTimeout(quoteExpiryTimer);
  if (document.hidden) return;
  const elapsed=performance.now()-quoteSnapshotAt;
  let wait=Infinity;
  for (const quote of quotes.values()) {
    if (usableMarketQuote(quote,elapsed)) wait=Math.min(wait,QUOTE_FRESH_MS-quote.ageMs-elapsed);
  }
  if (!Number.isFinite(wait)) return;
  quoteExpiryTimer=setTimeout(()=>{
    paintRows();
    scheduleQuoteExpiry();
  },Math.floor(wait)+1);
}

function applyQuoteSnapshot(snapshot) {
  if (snapshot.error && !snapshot.marketStatus) {
    minuteQuotes.clear();
    quotes=new Map([...quotes].map(([id,quote])=>[id,{...quote,quality:'unavailable'}]));
    scheduleQuoteExpiry();
    paintRows(); report(snapshot.error,'quotes'); return;
  }
  clearQuoteError();
  const previous=quotes, received=performance.now(), elapsed=received-quoteSnapshotAt;
  quoteSnapshotAt=received;
  quotes=new Map(snapshot.quotes.map(quote=>[quoteId(quote.key),quote]));
  minuteQuotes=new Map([...quotes].map(([id,quote])=>{
    const baseline=usableMarketQuote(previous.get(id),elapsed)?minuteQuotes.get(id):null;
    return [id,usableMarketQuote(quote,0)?observeMinute(baseline,quote):null];
  }));
  marketTickers=snapshot.marketTickers; marketStatus=snapshot.marketStatus;
  paintStatus(); paintRows();
  scheduleQuoteExpiry();
}

const quoteSubscription=createPanelSubscription(
  (keys,receive)=>host.subscribe(keys,receive),
  applyQuoteSnapshot,
  error=>report(error,'quotes'),
  query.get('marketSubscriptionRetry')==='1',
);

function subscribe() {
  if (!items.length) { clearQuoteError(); paintStatus(); }
  return quoteSubscription.replace(items.map(item=>quoteKey(item)));
}

function applyDirectory(directory, keys) {
  if (!directory) return;
  catalogVersion=directory.version;
  catalogKeys=keys;
  if (directory.items) catalog=new Map(directory.items.map(item=>[marketId(item),item]));
}

function refreshInfo() {
  const keys=items.map(marketId).join('|');
  infoRequest??=Promise.all([
    items.length ? host.request('market.instruments',{
      keys:items.map(item=>quoteKey(item)), knownVersion:keys===catalogKeys?catalogVersion:null,
    }) : null,
    host.request('alerts.list'),
  ]).then(([directory,loadedRules])=>{
    if (keys===items.map(marketId).join('|')) applyDirectory(directory,keys);
    rules=loadedRules;
    paintRows();
  }).finally(()=>{ infoRequest=null; });
  return infoRequest;
}

function renderChoices(selected=$('watch-choice').value || editing) {
  const visible=[...searchResults.values()];
  const existing=items.find(item=>marketId(item)===editing);
  if (existing && !searchResults.has(editing)) visible.unshift(catalog.get(editing) ?? existing);
  const preferred=visible.find(item=>marketId(item)===selected);
  $('watch-choice').replaceChildren(...visible.map(item=>new Option(`${pair(item)} · ${marketName(item)}`,marketId(item))));
  if (preferred) $('watch-choice').value=marketId(preferred);
  $('watch-save').disabled=saving || !$('watch-choice').value || (editing?!existing:items.length>=20);
  $('watch-hint').textContent=searchState==='loading'?'正在搜索交易对…':searchState==='waiting'?(searchResults.size?'币安目录仍在加载，已显示可用结果。':'等待币安目录。'):
    editing?'替换或移出自选后，已设置的警报继续运行。':visible.length?'同名现货和永续可同时添加。':'没有匹配的交易对。';
}

function searchChoices(delay=120) {
  const selected=$('watch-choice').value || editing;
  const sequence=++searchSequence;
  clearTimeout(searchTimer);
  searchResults.clear();
  searchState='loading';
  message('watch-error');
  renderChoices();
  searchTimer=setTimeout(async()=>{
    try {
      const {ready,items:found}=await host.request('market.searchInstruments',{
        query:$('watch-search').value, market:$('watch-market').value||null,
        exclude:items.filter(item=>marketId(item)!==editing).map(item=>quoteKey(item)),
      });
      if (sequence!==searchSequence || !$('watch-editor').open) return;
      searchResults=new Map(found.map(item=>[marketId(item),item]));
      searchState=ready?'ready':'waiting';
      renderChoices(selected);
    } catch(error) {
      if (sequence!==searchSequence || !$('watch-editor').open) return;
      searchState='waiting';
      renderChoices(); message('watch-error',error?.message??String(error));
    }
  },delay);
}

function openEditor(id=null) {
  editing=id;
  $('watch-form').reset(); message('watch-error');
  const index=items.findIndex(item=>marketId(item)===id);
  $('watch-editor-title').textContent=id?'编辑自选':'添加自选';
  $('watch-alias').value=items[index]?.alias ?? '';
  for (const control of ['move-up','move-down','watch-remove']) $(control).hidden=!id;
  updateEditorActions();
  $('watch-editor').showModal(); $('watch-search').focus();
  searchChoices(0);
}

async function saveItems(next,animate=false) {
  if (saving) return;
  saving=true;
  const before=new Map(animate?[...rowMap].map(([id,row])=>[id,row.row.getBoundingClientRect()]):[]);
  try {
    const oldIds=new Set(items.map(marketId));
    items=await host.request('watchlist.setItems',{expectedItems:items,items:next});
    $('watch-editor').close(); buildRows(); report();
    if (animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches) for (const [id,{row}] of rowMap) {
      const a=before.get(id), b=row.getBoundingClientRect();
      if (a&&(a.x!==b.x||a.y!==b.y)) row.animate([{transform:`translate(${a.x-b.x}px,${a.y-b.y}px)`},{transform:'translate(0,0)'}],{duration:230,easing:'cubic-bezier(.2,.8,.2,1)'});
    }
    if (oldIds.size!==items.length||items.some(item=>!oldIds.has(marketId(item)))) {
      void subscribe().catch(report); void loadHistory();
      void refreshInfo().catch(report);
    }
  } catch(error) {
    if (error.message.includes('WATCHLIST_CONFLICT')) {
      try {
        items=await host.request('watchlist.getItems'); buildRows();
        void subscribe().catch(report); void loadHistory();
        if ($('watch-editor').open) { updateEditorActions(); searchChoices(0); }
      } catch(refreshError) { report(refreshError); }
    }
    if ($('watch-editor').open) message('watch-error',error.message); else report(error);
  }
  finally { saving=false; if ($('watch-editor').open) renderChoices(); }
}

function updateEditorActions() {
  const index=items.findIndex(item=>marketId(item)===editing);
  $('move-up').disabled=index<=0;
  $('move-down').disabled=index<0||index>=items.length-1;
  $('watch-remove').disabled=index<0;
}

$('watch-add').onclick=()=>openEditor(); $('watch-cancel').onclick=()=>$('watch-editor').close();
$('watch-search').oninput=()=>searchChoices();
$('watch-market').onchange=()=>searchChoices(0);
$('watch-editor').addEventListener('close',()=>{
  if ($('watch-editor').open) return;
  searchSequence++; clearTimeout(searchTimer); searchResults.clear();
  $('watch-choice').replaceChildren();
});
$('watch-form').onsubmit=event=>{
  event.preventDefault(); const item=selectedItem(); if (!item||saving) return;
  $('watch-save').disabled=true;
  const entry={market:item.market,symbol:item.symbol,alias:$('watch-alias').value.trim()};
  void saveItems(editing?items.map(old=>marketId(old)===editing?entry:old):[...items,entry]);
};
$('watch-remove').onclick=()=>void saveItems(items.filter(item=>marketId(item)!==editing));
function move(from,to,after) {
  if (from<0||to<0||from===to) return;
  const position=after===undefined?to:to+Number(after)-Number(from<to);
  if (position===from) return;
  const next=[...items]; const [entry]=next.splice(from,1); next.splice(position,0,entry);
  void saveItems(next,true);
}
for (const [id,step] of [['move-up',-1],['move-down',1]]) $(id).onclick=()=>{ const from=items.findIndex(item=>marketId(item)===editing); const to=from+step; if (to<items.length) move(from,to); };
function clearDragging() { dragging=null; for (const {row} of rowMap.values()) row.classList.remove('dragged','drop-before','drop-after'); }
const afterRow=(event,row)=>{ const rect=row.getBoundingClientRect(); return layout==='grid'?event.clientX>rect.left+rect.width/2:event.clientY>rect.top+rect.height/2; };
root.ondragstart=event=>{
  const row=event.target.closest('[data-item]');
  if (saving||!row||!event.target.matches('.watch-grip')) { event.preventDefault(); return; }
  dragging=row.dataset.item; event.dataTransfer.setData('text/plain',dragging); event.dataTransfer.effectAllowed='move'; row.classList.add('dragged');
};
root.ondragover=event=>{
  const row=event.target.closest('[data-item]'); if (!dragging||!row||row.dataset.item===dragging) return;
  event.preventDefault(); const after=afterRow(event,row); row.classList.toggle('drop-after',after); row.classList.toggle('drop-before',!after);
};
root.ondragleave=event=>{ const row=event.target.closest('[data-item]'); if (row&&!row.contains(event.relatedTarget)) row.classList.remove('drop-before','drop-after'); };
root.ondrop=event=>{
  const row=event.target.closest('[data-item]'); if (!dragging||!row) return;
  event.preventDefault(); const from=items.findIndex(item=>marketId(item)===dragging), to=items.findIndex(item=>marketId(item)===row.dataset.item);
  clearDragging(); move(from,to,afterRow(event,row));
};
root.ondragend=clearDragging;
new ResizeObserver(()=>{setSizeLabel();paintRows(true);queueHistory();}).observe(document.documentElement);

paintControls(); buildRows(); setSizeLabel();
const ready=host.ready();
if (host.preview) {
  await ready;
  $('market-status').textContent='隔离试加载';
}
else {
  try {
    const [{settings,items:saved,quotes:initialQuotes,series,directory}]=await Promise.all([host.request('market.openWatchlist'),ready]);
    $('watch-title').textContent=settings.title ?? '市场观察';
    layout=settings.layout==='grid'?'grid':'list'; range=ranges.find(option=>option.hours===settings.rangeHours) ?? ranges[1];
    applyHistory(series);
    items=saved; applyDirectory(directory,items.map(marketId).join('|')); paintControls(); buildRows();
    applyQuoteSnapshot(initialQuotes);
    void subscribe().catch(report);
    void loadHistory();
    void refreshInfo().catch(report);
  } catch(error) { report(error); }
  setInterval(()=>{
    if (document.hidden) return;
    void quoteSubscription.refresh();
    void refreshInfo().catch(report);
    if ($('watch-editor').open && searchState==='waiting') searchChoices(0);
  },5000);
  root.addEventListener('scroll',queueHistory,{passive:true});
  document.addEventListener('visibilitychange',()=>{
    scheduleQuoteExpiry();
    if (document.hidden) { clearTimeout(scrollHistoryTimer); historyUpdates.stop(); return; }
    void quoteSubscription.refresh();
    void refreshInfo().catch(report);
    paintRows(true);
    void loadHistory();
  });
}
