const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const scope={self:{},URL,crypto:require('node:crypto').webcrypto};vm.createContext(scope);vm.runInContext(fs.readFileSync('core.js','utf8'),scope);const A=scope.self.Arena;
const fighters=Array.from({length:6},(_,i)=>A.fighter({id:String(i),name:'Fighter '+i,verse:'World',factions:'Heroes, Heroes'}));
assert.equal(fighters[0].factions.length,1);
const ids=new Set(fighters.map(f=>f.id)),date=new Date().toISOString();
for(const [mode,size] of Object.entries(A.SIZES)){
 const b=A.validateBattle({id:mode,mode,winners:fighters.slice(0,size).map(f=>f.id),losers:fighters.slice(size,size*2).map(f=>f.id),result:'easy',date},ids);
 const rows=A.stats(fighters,[b],mode);assert.equal(rows[0].mmr,120);assert.equal(rows[size].mmr,80);
 if(mode!=='duel')assert.equal(A.stats(fighters,[b],'duel')[0].mmr,100);
 assert.throws(()=>A.validateBattle({...b,losers:b.winners},ids));
 for(let i=0;i<100;i++)assert.equal(new Set(A.sample(fighters,size*2).map(f=>f.id)).size,size*2);
}
let draws=0;assert.equal(A.randomIndex(3,buffer=>buffer[0]=draws++===0?0xffffffff:4),1);assert.equal(draws,2);
assert.throws(()=>A.sample(fighters,7));
const originalOrder=fighters.map(f=>f.id).join();A.sample(fighters,6);assert.equal(fighters.map(f=>f.id).join(),originalOrder);
let t=A.validateTournament({id:'cup',name:'Cup',createdAt:date,participants:fighters,matches:[],pending:['0','1']});
for(let i=1;i<6;i++)t=A.validateTournament({...t,matches:[...t.matches,{id:'m'+i,winner:'0',loser:String(i),date,result:'close'}],pending:[]});
assert.equal(A.tournamentState(t).champion.id,'0');assert.equal(A.tournamentState(t).active.length,1);
assert.equal(A.stats(fighters,[])[1].mmr,100);
assert.throws(()=>A.validateTournament({...t,pending:['0','1']}));
assert.throws(()=>A.validateTournament({...t,matches:[...t.matches,{id:'again',winner:'1',loser:'0',date,result:'easy'}]}));
t=A.validateTournament({...t,matches:t.matches.slice(0,-1)});assert.equal(A.tournamentState(t).active.length,2);
assert.equal(A.validate({version:2,fighters:[],battles:[],tournaments:[t]}).tournaments.length,1,'Snapshots survive roster removal');
assert.equal(A.validate({version:1,fighters,battles:[]}).tournaments.length,0);
console.log('Mode scoring, unbiased sampling, unique teams, tournament isolation, knockout validation and undo tests passed.');
