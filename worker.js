importScripts('core.js?v=3');
let ranked = [];
self.onmessage = ({ data }) => {
  if (data.type === 'data') {
    ranked = Arena.rank(Arena.stats(data.fighters, data.battles, data.mode || 'duel'));
    postMessage({ type: 'ready', total: ranked.length,
      verses: [...new Set(ranked.map(f => f.verse))].sort(),
      factions: [...new Set(ranked.flatMap(f => f.factions || []))].sort(),
      battles: data.battles.filter(b => !b.voided && Arena.modeOf(b) === (data.mode || 'duel')).length });
  }
  if (data.type === 'query') {
    let rows = ranked.filter(f => (!data.q || (f.name + ' ' + f.verse).toLowerCase().includes(data.q.toLowerCase())) &&
      (!data.verse || f.verse === data.verse) && (!data.faction || (f.factions || []).includes(data.faction)) && (!data.played || f.played > 0));
    if (data.sort === 'name') rows.sort((a, b) => a.name.localeCompare(b.name));
    if (data.sort === 'wins') rows.sort((a, b) => b.wins - a.wins || a.rank - b.rank);
    if (data.sort === 'rate') rows.sort((a, b) => b.rate - a.rate || b.played - a.played || a.rank - b.rank);
    if (data.sort === 'low') rows.reverse();
    postMessage({ type: 'results', seq: data.seq, count: rows.length, page: data.page, rows: rows.slice(data.page * 50, (data.page + 1) * 50) });
  }
  if (data.type === 'lookup') postMessage({ type: 'lookup', key: data.key, q: data.q,
    rows: ranked.filter(f => (f.name + ' ' + f.verse).toLowerCase().includes(data.q.toLowerCase())).slice(0, 12) });
  if (data.type === 'profile') postMessage({ type: 'profile', fighter: ranked.find(f => f.id === data.id) });
};
