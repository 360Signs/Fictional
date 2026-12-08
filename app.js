'use strict';
const $=id=>document.getElementById(id), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let matchMode='duel', tournaments=[];
let db,fighters=[],battles=[],byId=new Map(),page=0,historyPage=0,seq=0,resultCount=0,selected={},currentView='hub',busy=false,worker;
const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('multiverse-arena'):null;
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').hidden=true,6500);}
function avatar(f){const initials=f.name.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();return '<span class="avatar"><span>'+esc(initials)+'</span>'+(f.image?'<img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="'+esc(f.image)+'" alt="">':'')+'</span>';}
document.addEventListener('error',e=>{if(e.target.tagName==='IMG')e.target.remove();},true);
function person(f){return '<button class="person" data-profile="'+esc(f.id)+'">'+avatar(f)+'<span><strong>'+esc(f.name)+'</strong><small>'+f.played+' battles'+(f.streak>1?' · '+f.streak+' win streak':'')+'</small></span></button>';}
function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function request(req){return new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
async function openDB(){db=await new Promise((resolve,reject)=>{const req=indexedDB.open('multiverse-arena-v1',2);req.onupgradeneeded=()=>{for(const name of ['fighters','battles','tournaments'])if(!req.result.objectStoreNames.contains(name))req.result.createObjectStore(name,{keyPath:'id'});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>toast('Close other Arena tabs to upgrade storage.');});db.onversionchange=()=>db.close();}
async function readLocalArchive() {
  const transaction = db.transaction(['fighters', 'battles', 'tournaments'], 'readonly');
  const [localFighters, localBattles, localTournaments] = await Promise.all([
    request(transaction.objectStore('fighters').getAll()),
    request(transaction.objectStore('battles').getAll()),
    request(transaction.objectStore('tournaments').getAll())
  ]);
  return { fighters: localFighters, battles: localBattles, tournaments: localTournaments };
}

let loadSequence = 0;
async function load() {
  const sequence = ++loadSequence;
  const accountId = ArenaCloud.user?.id || null;
  const archive = accountId ? await ArenaCloud.read() : await readLocalArchive();
  if (sequence !== loadSequence || accountId !== (ArenaCloud.user?.id || null)) return;
  fighters = archive.fighters;
  tournaments = archive.tournaments || [];
  battles = [...archive.battles].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  byId = new Map(fighters.map(fighter => [fighter.id, fighter]));
  publishRoster();
  renderHistory();
  updateCloudStatus(accountId ? 'Cloud saved · ' + new Date().toLocaleTimeString() : 'Saved on this device');
}
function write(changes){if (ArenaCloud.user) return ArenaCloud.write(changes);return new Promise((resolve,reject)=>{const tx=db.transaction(['fighters','battles','tournaments'],'readwrite');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Save aborted.'));try{changes(tx);}catch(e){tx.abort();reject(e);}});}
async function mutate(action){if(busy)throw Error('A save is already in progress.');busy=true;try{const run=async()=>{await load();await action();await load();channel?.postMessage('changed');};if(navigator.locks)await navigator.locks.request('multiverse-arena-write',run);else await run();}finally{busy=false;}}
function query(){worker.postMessage({type:'query',seq:++seq,q:$('search').value.trim(),verse:$('verse').value,sort:$('sort').value,played:$('played').checked,faction:$('faction').value,page});}
function renderRows(d){if(d.seq!==seq)return;resultCount=d.count;if(page>0&&page*50>=d.count){page=Math.max(0,Math.ceil(d.count/50)-1);query();return;}$('rows').innerHTML=d.rows.map(f=>'<tr><td class="rank '+(f.rank<=3?'top':'')+'">'+String(f.rank).padStart(2,'0')+'</td><td>'+person(f)+'</td><td class="muted">'+esc(f.verse)+'</td><td><span class="win">'+f.wins+'</span> <span class="muted">/</span> <span class="loss">'+f.losses+'</span></td><td>'+f.rate.toFixed(1)+'%</td><td>'+(f.ratio===Infinity?'∞':f.ratio.toFixed(2))+'</td><td>'+f.mmr+'</td></tr>').join('');$('empty').hidden=d.count>0;if(!fighters.length){$('empty').querySelector('h2').textContent='Your arena starts here.';$('empty').querySelector('p').textContent='Add your first combatant or import an entire roster.';$('emptyAdd').hidden=false;$('demo').hidden=false;}else{$('empty').querySelector('h2').textContent='No combatants found.';$('empty').querySelector('p').textContent='Try a different search or universe filter.';$('emptyAdd').hidden=true;$('demo').hidden=true;}$('resultCount').textContent=d.count?('Showing '+(page*50+1)+'–'+Math.min((page+1)*50,d.count)+' of '+d.count.toLocaleString()):'0 combatants';$('pageText').textContent=(page+1)+' / '+Math.max(1,Math.ceil(d.count/50));$('prev').disabled=page===0;$('next').disabled=(page+1)*50>=d.count;}
function showView(view){currentView=view;for(const v of ['hub','rankings','history','data','matchups','universes','factions','tournaments'])$(v).hidden=v!==view;document.querySelectorAll('.nav').forEach(n=>n.classList.toggle('active',n.dataset.view===view));if(view==='history')renderHistory();ArenaModes.render(view);}
function modal(html){$('dialogBody').innerHTML=html;if(!$('dialog').open)$('dialog').showModal();}
function close(){$('dialog').close();}
function formError(e){const error=$('formError');if(error)error.textContent=e.message||String(e);else toast(e.message||String(e));}
function fighterForm(id,prefill={}){const f=byId.get(id);modal('<div class="eyebrow purple">COMBATANT FILE</div><h2>'+(f?'Edit combatant':'Add a new contender')+'</h2><form id="fighterForm"><label class="field">Name<input name="name" maxlength="120" required value="'+esc(f?.name||'')+'"></label><label class="field">Fictional universe<input name="verse" maxlength="120" required value="'+esc(f?.verse||prefill.verse||'')+'" placeholder="e.g. Star Wars"></label><label class="field">Factions (comma-separated)<input name="factions" maxlength="2400" value="'+esc((f?.factions||prefill.factions||[]).join(', '))+'" placeholder="e.g. Jedi Order, Rebel Alliance"></label><label class="field">Portrait URL (optional)<input name="image" type="url" maxlength="3000" value="'+esc(f?.image||'')+'" placeholder="https://…"></label><label class="field">Version, equipment or notes<textarea name="notes" maxlength="5000">'+esc(f?.notes||'')+'</textarea></label><p class="muted">New combatants start at 100 MMR. Ratings change through recorded battles.</p><p id="formError" class="error" role="alert"></p><div class="dialog-actions">'+(f?'<button class="button danger" type="button" id="deleteFighter">Delete</button>':'')+'<button class="button primary" type="submit">Save combatant</button></div></form>');
$('fighterForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{const values=Object.fromEntries(new FormData(e.target)),next=Arena.fighter({...f,...values});await mutate(async()=>{if(id&&!byId.has(id))throw Error('This combatant was removed on another device.');if(id&&JSON.stringify(byId.get(id))!==JSON.stringify(f))throw Error('This profile changed on another device. Reopen it before editing.');if(fighters.some(x=>x.id!==next.id&&x.name.toLowerCase()===next.name.toLowerCase()&&x.verse.toLowerCase()===next.verse.toLowerCase()))throw Error('That name already exists in this universe. Add a version to the name if needed.');await write(tx=>tx.objectStore('fighters').put(next));});close();toast('Combatant saved.');}catch(err){formError(err);}finally{button.disabled=false;}};
if(f)$('deleteFighter').onclick=async()=>{if(!confirm('Delete '+f.name+'? Combatants with battle records cannot be deleted.'))return;try{await mutate(async()=>{if(battles.some(b=>[...Arena.sides(b).winners,...Arena.sides(b).losers].includes(id)))throw Error('This combatant has battle history. You can edit the profile instead.');await write(tx=>tx.objectStore('fighters').delete(id));});close();toast('Combatant deleted.');}catch(e){formError(e);}};}
function battleForm(){if(matchMode!=='duel'){ArenaModes.teamForm();return;}if(fighters.length<2){toast('Add at least two combatants first.');return;}selected={winner:null,loser:null};modal('<div class="eyebrow purple">ENTER THE ARENA</div><h2>Record a battle</h2><p>Select the winner and loser, then choose how decisive the result was.</p><form id="battleForm">'+['winner','loser'].map(key=>'<label class="field">'+(key==='winner'?'Winner':'Loser')+'<input type="search" id="'+key+'Search" autocomplete="off" placeholder="Search name or universe…"></label><div class="picked" id="'+key+'Picked">No combatant selected</div><div class="picker-results" id="'+key+'Results"></div>').join('')+'<label class="field">Battle result<select name="result" id="battleResult"><option value="close">Hard-fought win (+10) / loss (−10)</option><option value="easy">Easy win (+20) / brutal loss (−20)</option></select></label><label class="field">Battle notes<textarea name="notes" maxlength="5000" placeholder="Location, conditions, equipment, how the fight ended…"></textarea></label><div class="notice">Both ratings update together. Negative MMR is allowed.</div><p id="formError" class="error" role="alert"></p><div class="dialog-actions"><button class="button primary" type="submit">Confirm & update rankings</button></div></form>');
for(const key of ['winner','loser']){const input=$(key+'Search');const search=debounce(()=>worker.postMessage({type:'lookup',key,q:input.value.trim()}),120);input.oninput=()=>{selected[key]=null;$(key+'Picked').textContent='No combatant selected';search();};input.onfocus=()=>worker.postMessage({type:'lookup',key,q:input.value.trim()});}
$('battleForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{if(!selected.winner||!selected.loser)throw Error('Select both combatants from the search results.');if(selected.winner===selected.loser)throw Error('A combatant cannot fight themselves.');const values=Object.fromEntries(new FormData(e.target)),record={id:crypto.randomUUID(),winner:selected.winner,loser:selected.loser,result:values.result,notes:values.notes,date:new Date().toISOString(),voided:false};await mutate(async()=>{if(!byId.has(record.winner)||!byId.has(record.loser))throw Error('A selected combatant no longer exists.');await write(tx=>tx.objectStore('battles').add(record));});close();toast('Battle recorded. Both ratings updated.');}catch(err){formError(err);}finally{button.disabled=false;}};}
function lookup(d){const target=$(d.key+'Results');if(!target||selected[d.key]||$(d.key+'Search').value.trim()!==d.q)return;target.innerHTML=d.rows.length?d.rows.map(f=>'<button type="button" data-pick="'+esc(f.id)+'" data-key="'+d.key+'"><span>'+esc(f.name)+' <small class="muted">· '+esc(f.verse)+'</small></span><b>'+f.mmr+'</b></button>').join(''):'<p class="muted">No matching combatants.</p>';}
function matchHTML(b,allowUndo=true) {
  const teams=Arena.sides(b),rule=Arena.RULES[b.result];
  const names=ids=>ids.map(id=>byId.get(id)?.name||'Unknown').join(' + ');
  return '<article class="match-card '+(b.voided?'voided':'')+'"><div><small>'+esc(new Date(b.date).toLocaleString())+' · '+esc(ArenaModes.label(Arena.modeOf(b)))+(b.voided?' · UNDONE':'')+'</small><h3><span class="win">'+esc(names(teams.winners))+'</span> <span class="muted">defeated</span> '+esc(names(teams.losers))+'</h3><small>'+rule.label+'</small>'+(b.notes?'<p>'+esc(b.notes)+'</p>':'')+'</div><div class="match-score"><span class="win">+'+rule.win+'</span> / <span class="loss">'+rule.loss+'</span>'+(allowUndo&&!b.voided?'<div><button class="button" data-undo="'+esc(b.id)+'">Undo result</button></div>':'')+'</div></article>';
}
function renderHistory() {
  const queryText=$('historySearch').value.trim().toLowerCase();
  const list=battles.filter(b=>Arena.modeOf(b)===matchMode && ($('showVoided').checked||!b.voided) &&
    (!queryText || [...Arena.sides(b).winners,...Arena.sides(b).losers].map(id=>{const f=byId.get(id);return (f?.name||'')+' '+(f?.verse||'');}).concat(b.notes).join(' ').toLowerCase().includes(queryText))).reverse();
  historyPage=Math.min(historyPage,Math.max(0,Math.ceil(list.length/50)-1));
  $('historyRows').innerHTML=list.slice(historyPage*50,(historyPage+1)*50).map(b=>matchHTML(b)).join('')||'<div class="empty"><h2>No battles here yet.</h2><p>Record a battle to start building your archive.</p></div>';
  $('historyCount').textContent=list.length+' results · Page '+(historyPage+1)+' of '+Math.max(1,Math.ceil(list.length/50));
  $('historyPrev').disabled=historyPage===0;
  $('historyNext').disabled=(historyPage+1)*50>=list.length;
}
function profile(f){if(!f)return;const history=battles.filter(b=>!b.voided&&Arena.modeOf(b)===matchMode&&[...Arena.sides(b).winners,...Arena.sides(b).losers].includes(f.id)).reverse();modal('<div class="eyebrow purple">COMBATANT PROFILE · RANK #'+f.rank+'</div><div class="profile-head">'+avatar(f)+'<div><h2>'+esc(f.name)+'</h2><span class="muted">'+esc(f.verse)+'</span></div></div><div class="profile-stats"><div><b>'+f.mmr+'</b><small>MMR</small></div><div><b>'+f.wins+'</b><small>WINS</small></div><div><b>'+f.losses+'</b><small>LOSSES</small></div><div><b>'+f.rate.toFixed(0)+'%</b><small>WIN RATE</small></div></div>'+(f.notes?'<p class="profile-notes">'+esc(f.notes)+'</p>':'')+'<button class="button" data-edit="'+esc(f.id)+'">Edit profile</button><h3>Recent battles</h3>'+history.slice(0,10).map(b=>matchHTML(b,false)).join('')+(!history.length?'<p>No battles recorded.</p>':'')+(history.length>10?'<p class="muted">Showing latest 10 of '+history.length+' battles. Search the Battle history tab for all results.</p>':''));}
function debounce(fn,ms){let timer;return (...args)=>{clearTimeout(timer);timer=setTimeout(()=>fn(...args),ms);};}
async function chooseFile(accept,action){$('file').accept=accept;$('file').value='';$('file').onchange=async()=>{const file=$('file').files[0];if(!file)return;try{if(file.size>100*1024*1024)throw Error('Choose a file smaller than 100 MB.');await action(await file.text());}catch(e){toast(e.message||String(e));}};$('file').click();}
function csvCell(x){let s=String(x??'');if(/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
async function exportBackup(){await load();download('multiverse-arena-'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify({version:2,exportedAt:new Date().toISOString(),fighters,battles,tournaments}),'application/json');try{localStorage.setItem('arena-last-backup',new Date().toISOString());}catch{}backupLabel();toast('Backup download started. Keep this file safe.');}
function backupLabel(){try{const value=localStorage.getItem('arena-last-backup');if(value)$('backupTime').textContent='Last export: '+new Date(value).toLocaleString();}catch{}}
async function csvImport(text){
  const imported=Arena.csv(text);
  if(imported.length>100000)throw Error('Import at most 100,000 combatants per file.');
  await mutate(async()=>{
    const key=f=>(f.name+'\u0000'+f.verse).toLowerCase();
    const known=new Map(), seen=new Set(), fresh=[], portraits=[];
    for(const f of fighters){
      const k=key(f);
      // An ambiguous existing match must never update an arbitrary fighter.
      known.set(k,known.has(k)?null:f);
    }
    let skipped=0;
    for(const f of imported){
      const k=key(f);
      if(seen.has(k)){skipped++;continue;}
      seen.add(k);
      if(!known.has(k)){fresh.push(f);continue;}
      const existing=known.get(k);
      if(existing&&!existing.image&&f.image)portraits.push({...existing,image:f.image});
      else skipped++;
    }
    const summary=fresh.length+' new combatants, '+portraits.length+' missing portraits to fill, '+skipped+' rows to skip.';
    if(!fresh.length&&!portraits.length){toast('No changes. '+summary);return;}
    if(!confirm(summary+'\n\nExisting portraits and battle history will not change. Apply import?'))return;
    await write(tx=>{
      const roster=tx.objectStore('fighters');
      for(const f of fresh)roster.add({...f,id:crypto.randomUUID()});
      for(const f of portraits)roster.put(f);
    });
    toast(fresh.length+' imported; '+portraits.length+' portraits filled; '+skipped+' rows skipped.');
  });
}
function wire(){

$('add').onclick=$('emptyAdd').onclick=()=>fighterForm();$('record').onclick=()=>ArenaModes.record();$('closeDialog').onclick=close;
$('search').oninput=debounce(()=>{page=0;query();},150);for(const id of ['verse','sort','played','faction'])$(id).onchange=()=>{page=0;query();};$('prev').onclick=()=>{page--;query();};$('next').onclick=()=>{page++;query();};
$('historySearch').oninput=debounce(()=>{historyPage=0;renderHistory();},150);$('showVoided').onchange=()=>{historyPage=0;renderHistory();};$('historyPrev').onclick=()=>{historyPage--;renderHistory();};$('historyNext').onclick=()=>{historyPage++;renderHistory();};
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;try{if(b.dataset.profile)worker.postMessage({type:'profile',id:b.dataset.profile});if(b.dataset.edit)fighterForm(b.dataset.edit);if(b.dataset.pick){const key=b.dataset.key,f=byId.get(b.dataset.pick);if(!f)return;selected[key]=f.id;$(key+'Picked').textContent='Selected: '+f.name+' · '+f.verse;$(key+'Search').value=f.name;$(key+'Results').innerHTML='';}if(b.dataset.undo){if(!confirm('Undo this result? Both MMR changes and W/L counts will be reversed. The record stays in your archive marked as undone.'))return;await mutate(async()=>{const record=battles.find(x=>x.id===b.dataset.undo);if(!record||record.voided)throw Error('That result was already undone.');await write(tx=>tx.objectStore('battles').put({...record,voided:true}));});toast('Result undone. Rankings recalculated.');}}catch(err){toast(err.message);}});
$('export').onclick=()=>exportBackup().catch(formError);
$('restore').onclick=()=>chooseFile('.json,application/json',async text=>{const data=Arena.validate(JSON.parse(text));if(!confirm('Replace the currently open archive (including all devices signed into this account) with '+data.fighters.length+' combatants and '+data.battles.length+' battles and '+data.tournaments.length+' tournaments? Export a backup first if you need to keep current data.'))return;await mutate(()=>write(tx=>{tx.objectStore('fighters').clear();tx.objectStore('battles').clear();tx.objectStore('tournaments').clear();data.tournaments.forEach(t=>tx.objectStore('tournaments').add(t));data.fighters.forEach(f=>tx.objectStore('fighters').add(f));data.battles.forEach(b=>tx.objectStore('battles').add(b));}));page=0;historyPage=0;toast('Backup restored.');});
$('csvImport').onclick=()=>chooseFile('.csv,text/csv',csvImport);
$('template').onclick=()=>download('arena-roster-template.csv','name,verse,image,notes\nDarth Vader,Star Wars,,Original trilogy\nMaster Chief,Halo,,Standard equipment\n','text/csv');
$('csvExport').onclick=async()=>{try{await load();const rows=Arena.rank(Arena.stats(fighters,battles,matchMode));download('arena-leaderboard.csv','rank,name,verse,wins,losses,win_percentage,wl_ratio,mmr,image,notes,factions,mode\r\n'+rows.map(f=>[f.rank,f.name,f.verse,f.wins,f.losses,f.rate.toFixed(2),f.ratio===Infinity?'Infinity':f.ratio.toFixed(2),f.mmr,f.image,f.notes,(f.factions||[]).join(', '),matchMode].map(csvCell).join(',')).join('\r\n'),'text/csv');}catch(e){formError(e);}};
$('demo').onclick=async()=>{try{await mutate(async()=>{if(fighters.length)throw Error('Starter roster is only available for an empty archive.');const names=[['Darth Vader','Star Wars'],['Master Chief','Halo'],['Gandalf','The Lord of the Rings'],['Batman','DC'],['Spider-Man','Marvel'],['Kratos','God of War'],['Geralt of Rivia','The Witcher'],['Goku','Dragon Ball']];await write(tx=>names.forEach(([name,verse])=>tx.objectStore('fighters').add(Arena.fighter({name,verse,notes:'Starter entry — add the specific version, equipment and portrait you want to use.'}))));});toast('8 starter characters added. All begin at 100 MMR.');}catch(e){formError(e);}};
$('persist').onclick=async()=>{try{toast(await navigator.storage?.persist?.()?'Persistent storage granted. Keep exporting backups too.':'Persistent storage was not granted by this browser. Keep regular backups.');}catch(e){toast(e.message);}};
}
async function start(){try{worker=new Worker('worker.js?v=3');worker.onerror=()=>toast('Ranking worker failed to load. Reload the site; make sure worker.js and core.js are deployed.');worker.onmessage=({data:d})=>{if(d.type==='ready'){const v=$('verse').value;$('total').textContent=d.total.toLocaleString();$('battleCount').textContent=d.battles.toLocaleString();$('verseCount').textContent=d.verses.length.toLocaleString();$('verse').innerHTML='<option value="">All universes</option>'+d.verses.map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join('');$('verse').value=d.verses.includes(v)?v:'';const faction=$('faction').value;$('faction').innerHTML='<option value="">All factions</option>'+(d.factions||[]).map(f=>'<option value="'+esc(f)+'">'+esc(f)+'</option>').join('');$('faction').value=(d.factions||[]).includes(faction)?faction:'';query();}if(d.type==='results')renderRows(d);if(d.type==='lookup')lookup(d);if(d.type==='profile')profile(d.fighter);};await openDB();
wire();
wireCloud();
ArenaModes.init();
showView('hub');
backupLabel();
try {
  await ArenaCloud.init(() => {
    close();
    fighters = [];
    battles = [];
    tournaments = [];
    ArenaModes.reset();
    byId = new Map();
    publishRoster();
    renderHistory();
    refreshCloud();
  });
} catch (error) {
  updateCloudStatus(error.message);
  toast(error.message);
}
await refreshCloud();
if (channel) channel.onmessage = () => { if (!busy) refreshCloud(); };
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !busy) refreshCloud();
});
window.addEventListener('online', () => { if (!busy) refreshCloud(); });
setInterval(() => {
  if (ArenaCloud.user && !document.hidden && !busy) refreshCloud();
}, 30000);}catch(e){$('resultCount').textContent='Archive unavailable';$('empty').hidden=false;$('empty').innerHTML='<h2>Could not open your archive.</h2><p>'+esc(e.message)+'</p><p>Allow browser storage and reload the page. Your existing data has not been deleted.</p>';toast('Storage could not be opened.');}}
function updateCloudStatus(message) {
  $('cloudStatus').textContent = message;
  $('accountLabel').textContent = ArenaCloud.user ? ArenaCloud.user.email : 'Device archive';
  $('signInButton').hidden = !!ArenaCloud.user;
  $('signOutButton').hidden = !ArenaCloud.user;
  $('migrateLocal').hidden = !ArenaCloud.user;
  $('archiveMode').textContent = ArenaCloud.user ? 'CLOUD ARCHIVE' : 'DEVICE ARCHIVE';
}

async function refreshCloud() {
  try {
    await load();
  } catch (error) {
    updateCloudStatus(error.message + ' Existing data remains available through your backups.');
    toast(error.message);
  }
}

function signInForm() {
  modal(
    '<h2>Sign in to your archive</h2>' +
    '<p>Use the same account on your phone and PC. Your device archive can be transferred after signing in.</p>' +
    '<form id="signInForm">' +
    '<label class="field">Email<input name="email" type="email" autocomplete="username" required></label>' +
    '<label class="field">Password<input name="password" type="password" autocomplete="current-password" required></label>' +
    '<p id="formError" class="error" role="alert"></p>' +
    '<div class="dialog-actions"><button class="button primary" type="submit">Sign in</button></div></form>'
  );
  $('signInForm').onsubmit = async event => {
    event.preventDefault();
    event.submitter.disabled = true;
    try {
      if (busy) throw new Error('Wait for the current save to finish.');
      const values = new FormData(event.target);
      await ArenaCloud.signIn(values.get('email').trim(), values.get('password'));
      close();
    } catch (error) {
      formError(error);
      event.submitter.disabled = false;
    }
  };
}

function wireCloud() {
  $('signInButton').onclick = signInForm;
  $('syncNow').onclick = () => { if (!busy) refreshCloud(); };
  $('signOutButton').onclick = async () => {
    try {
      if (busy) throw new Error('Wait for the current save to finish.');
      await ArenaCloud.signOut();
    } catch (error) {
      toast(error.message);
    }
  };
  $('exportLocal').onclick = async () => {
    try {
      const local = await readLocalArchive();
      download('arena-device-backup.json', JSON.stringify({ version: 2, ...local }), 'application/json');
    } catch (error) {
      toast(error.message);
    }
  };
  $('migrateLocal').onclick = async () => {
    try {
      if (!ArenaCloud.user) throw new Error('Sign in first.');
      const local = Arena.validate({ version: 2, ...await readLocalArchive() });
      if (!local.fighters.length && !local.battles.length && !local.tournaments.length) throw new Error('This device archive is empty.');
      if (!confirm('Upload ' + local.fighters.length + ' combatants and ' + local.battles.length +
        ' battles to your empty cloud archive? Your device copy will also be retained.')) return;
      await mutate(async () => {
        if (!ArenaCloud.user) throw new Error('Sign in first.');
        if (fighters.length || battles.length || tournaments.length) {
          throw new Error('The cloud archive already contains records. Export both archives before choosing a backup to restore.');
        }
        await write(transaction => {
          for (const fighter of local.fighters) transaction.objectStore('fighters').add(fighter);
          for (const battle of local.battles) transaction.objectStore('battles').add(battle);
          for (const tournament of local.tournaments) transaction.objectStore('tournaments').add(tournament);
        });
      });
      toast('Device archive uploaded. Sign in with the same account on your other device.');
    } catch (error) {
      toast(error.message);
    }
  };
}

function publishRoster(){worker.postMessage({type:'data',fighters,battles,mode:matchMode});ArenaModes.refresh();}
start();
