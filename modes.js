/* Mode navigation, match generation, group hubs and isolated knockout tournaments. */
const ArenaModes = (() => {
  'use strict';
  const labels = { duel: 'Duels · 1v1', doubles: 'Teams · 2v2', triples: 'Teams · 3v3' };
  let rows = [], groups = { universes: [], factions: [] };
  let groupSelection = { universes: '', factions: '' };
  let groupPage = { universes: 0, factions: 0 };
  let groupListPage = { universes: 0, factions: 0 };
  let selectedTournament = null, tournamentPage = 0, tournamentListPage = 0;
  let randomDraft = null;

  const label = mode => labels[mode] || 'Tournament';
  function options(values, first) {
    return '<option value="">' + esc(first) + '</option>' + values.map(value => '<option value="' + esc(value) + '">' + esc(value) + '</option>').join('');
  }
  function selectors(prefix) {
    return '<select id="' + prefix + 'Verse" aria-label="Universe pool"></select>' +
      '<select id="' + prefix + 'Faction" aria-label="Faction pool"></select>';
  }
  function pool(prefix) {
    const verse = $(prefix + 'Verse').value, faction = $(prefix + 'Faction').value;
    return fighters.filter(f => (!verse || f.verse === verse) && (!faction || (f.factions || []).includes(faction)));
  }
  function updateSelectors(prefix) {
    for (const [suffix, values] of [['Verse', groups.universes.map(g => g.name)], ['Faction', groups.factions.map(g => g.name)]]) {
      const element = $(prefix + suffix);
      if (!element) continue;
      const previous = element.value;
      element.innerHTML = options(values, suffix === 'Verse' ? 'All universes' : 'All factions');
      element.value = values.includes(previous) ? previous : '';
    }
  }
  function fighterCard(fighter) {
    return '<div class="contender">' + avatar(fighter) + '<div><strong>' + esc(fighter.name) + '</strong><small>' + esc(fighter.verse) + '</small></div></div>';
  }
  function matchupHTML(ids, roster = fighters) {
    const map = new Map(roster.map(f => [f.id, f]));
    const half = ids.length / 2;
    return '<div class="versus-layout"><div class="team-side"><span class="eyebrow purple">TEAM A</span>' +
      ids.slice(0, half).map(id => map.get(id) ? fighterCard(map.get(id)) : '<p>Combatant removed. Draw again.</p>').join('') +
      '</div><div class="versus">VS</div><div class="team-side"><span class="eyebrow purple">TEAM B</span>' +
      ids.slice(half).map(id => map.get(id) ? fighterCard(map.get(id)) : '<p>Combatant removed. Draw again.</p>').join('') + '</div></div>';
  }

  function init() {
    const markup = `
      <section id="hub"><div class="heading"><div><div class="eyebrow purple">CHOOSE YOUR BATTLEGROUND</div><h1>One roster.<br><em>Endless rivalries.</em></h1><p>Pick a mode, build a matchup, and write the next chapter.</p></div><div class="hub-emblem" aria-hidden="true">⚔</div></div>
      <div class="mode-grid">${Object.entries(labels).map(([mode, name], index) => `<button class="mode-card" data-mode="${mode}"><span class="mode-number">0${index + 1}</span><span class="mode-icon">${['⚔', '◈', '❖'][index]}</span><h2>${name}</h2><p>${['One against one. Settle the score.', 'Four contenders. Two teams. One victory.', 'Six contenders. Three fighters on each side.'][index]}</p><span class="mode-link">Enter arena ↗</span></button>`).join('')}
      <button class="mode-card tournament-card" data-view="tournaments"><span class="mode-number">04</span><span class="mode-icon">♜</span><h2>Knockout tournaments</h2><p>Survive every clash. Crown the last combatant standing.</p><span class="mode-link">Create or continue ↗</span></button></div>
      <div class="hub-strip"><span id="hubSummary">Loading your archive…</span><button class="button" data-view="universes">Explore universes →</button><button class="button" data-view="factions">Explore factions →</button></div></section>
      <section id="matchups" hidden><div class="heading"><div><div class="eyebrow purple">LET CHANCE CHOOSE</div><h1>Random <em>matchup.</em></h1><p id="drawDescription"></p></div></div>
      <div class="panel"><div class="filters">${selectors('draw')}<button class="button primary" id="drawMatch">⚄ Draw combatants</button></div><p id="poolCount" class="muted"></p><div id="drawResult" class="empty"><h2>Your next rivalry is waiting.</h2><p>Draw distinct combatants from the selected pool.</p></div></div></section>
      ${['universes', 'factions'].map(kind => `<section id="${kind}" hidden><div class="heading"><div><div class="eyebrow purple">EXPLORE YOUR ROSTER</div><h1>${kind === 'universes' ? 'Worlds' : 'Factions'} <em>collide.</em></h1><p>Browse leaders and members using the current mode’s rankings.</p></div></div><div class="filters"><input id="${kind}Search" type="search" aria-label="Search ${kind}" placeholder="Search ${kind}…"><select id="${kind}Sort" aria-label="Sort ${kind}"><option value="best">Best combatant MMR</option><option value="size">Most members</option><option value="name">Name A–Z</option></select></div><div id="${kind}Content"></div></section>`).join('')}
      <section id="tournaments" hidden><div class="heading"><div><div class="eyebrow purple">ONE SURVIVOR. ONE CHAMPION.</div><h1>Knockout <em>arena.</em></h1><p>Saved separately. Eliminations apply inside each tournament.</p></div><button class="button primary" id="newTournament">＋ Create tournament</button></div><div id="tournamentContent"></div></section>`;
    $('rankings').insertAdjacentHTML('beforebegin', markup);
    $('drawMatch').onclick = drawMatch;
    $('drawVerse').onchange = $('drawFaction').onchange = updatePoolCount;
    $('newTournament').onclick = createTournamentForm;
    for (const kind of ['universes', 'factions']) {
      $(kind + 'Search').oninput = debounce(() => { groupListPage[kind] = 0; renderGroups(kind); }, 150);
      $(kind + 'Sort').onchange = () => { groupListPage[kind] = 0; renderGroups(kind); };
    }
    document.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      handleAction(button).catch(error => toast(error.message));
    });
  }

  async function handleAction(button) {
    if (button.dataset.mode) {
      matchMode = button.dataset.mode;
      page = 0; historyPage = 0; randomDraft = null;
      publishRoster(); showView('rankings');
    }
    if (button.dataset.view) showView(button.dataset.view);
    if (button.dataset.groupKind) {
      groupSelection[button.dataset.groupKind] = button.dataset.groupName;
      groupPage[button.dataset.groupKind] = 0;
      renderGroups(button.dataset.groupKind);
    }
    if (button.dataset.groupBack) { groupSelection[button.dataset.groupBack] = ''; renderGroups(button.dataset.groupBack); }
    if (button.dataset.groupPage) {
      const kind = button.dataset.groupPage;
      groupPage[kind] += Number(button.dataset.step); renderGroups(kind);
    }
    if (button.dataset.groupListPage) {
      const kind = button.dataset.groupListPage;
      groupListPage[kind] += Number(button.dataset.step); renderGroups(kind);
    }
    if (button.dataset.groupAdd) {
      const kind = button.dataset.groupAdd, name = groupSelection[kind];
      fighterForm(undefined, kind === 'universes' ? { verse: name } : { factions: [name] });
    }
    if (button.id === 'recordDraw') teamForm(randomDraft);
    if (button.dataset.tournament) {
      selectedTournament = button.dataset.tournament; tournamentPage = 0; renderTournaments();
    }
    if (button.id === 'allTournaments') { selectedTournament = null; renderTournaments(); }
    if (button.dataset.tournamentListPage) { tournamentListPage += Number(button.dataset.tournamentListPage); renderTournaments(); }
    if (button.dataset.tournamentPage) { tournamentPage += Number(button.dataset.tournamentPage); renderTournaments(); }
    if (button.id === 'drawTournament') await drawTournament();
    if (button.id === 'resolveTournament') tournamentResultForm();
    if (button.id === 'undoTournament') await undoTournament();
  }

  function refresh() {
    rows = Arena.rank(Arena.stats(fighters, battles, matchMode));
    groups = { universes: [], factions: [] };
    for (const kind of ['universes', 'factions']) {
      const map = new Map();
      for (const fighter of rows) {
        const names = kind === 'universes' ? [fighter.verse] : (fighter.factions || []);
        for (const name of names) {
          if (!map.has(name)) map.set(name, { name, members: [], best: fighter });
          map.get(name).members.push(fighter);
        }
      }
      groups[kind] = [...map.values()];
    }
    $('modeLabel').textContent = label(matchMode);
    $('leaderboardTitle').textContent = label(matchMode) + ' leaderboard';
    $('hubSummary').textContent = fighters.length.toLocaleString() + ' combatants · ' + groups.universes.length + ' universes · ' + tournaments.length + ' saved tournaments';
    updateSelectors('draw');
    render(currentView);
  }

  function render(view) {
    if (view === 'matchups') { updatePoolCount(); renderDraw(); }
    if (view === 'universes' || view === 'factions') renderGroups(view);
    if (view === 'tournaments') renderTournaments();
  }

  function updatePoolCount() {
    const count = pool('draw').length, needed = Arena.SIZES[matchMode] * 2;
    $('poolCount').textContent = count.toLocaleString() + ' eligible combatants · ' + needed + ' needed';
    $('drawMatch').disabled = count < needed;
    $('drawDescription').textContent = label(matchMode) + ' · Every eligible fighter has the same chance. No duplicate fighters in a draw.';
  }

  function drawMatch() {
    try {
      randomDraft = Arena.sample(pool('draw'), Arena.SIZES[matchMode] * 2).map(f => f.id);
      renderDraw();
    } catch (error) { toast(error.message); }
  }

  function renderDraw() {
    if (!randomDraft) {
      $('drawResult').className = 'empty';
      $('drawResult').innerHTML = '<h2>Your next rivalry is waiting.</h2><p>Draw distinct combatants from the selected pool.</p>';
      return;
    }
    $('drawResult').className = '';
    $('drawResult').innerHTML = matchupHTML(randomDraft) + '<div class="dialog-actions"><button class="button primary" id="recordDraw">Record this result</button></div>';
  }

  function teamForm(ids) {
    const mode = matchMode, size = Arena.SIZES[mode], total = size * 2;
    if (fighters.length < total) { toast('Add at least ' + total + ' combatants for this mode.'); return; }
    selected = {};
    modal('<div class="eyebrow purple">' + esc(label(mode)) + '</div><h2>Record a matchup</h2><form id="teamForm">' +
      Array.from({ length: total }, (_, index) => {
        const key = 'slot' + index, fighter = byId.get(ids?.[index]);
        selected[key] = fighter?.id || null;
        return '<label class="field">Team ' + (index < size ? 'A' : 'B') + ' · fighter ' + (index % size + 1) +
          '<input type="search" id="' + key + 'Search" autocomplete="off" value="' + esc(fighter?.name || '') + '" placeholder="Search combatants…"></label>' +
          '<div class="picked" id="' + key + 'Picked">' + (fighter ? 'Selected: ' + esc(fighter.name) : 'No combatant selected') + '</div><div class="picker-results" id="' + key + 'Results"></div>';
      }).join('') +
      '<label class="field">Winning team<select name="winner"><option value="a">Team A</option><option value="b">Team B</option></select></label>' +
      '<label class="field">Result<select name="result"><option value="close">Hard-fought (+10 / −10 per fighter)</option><option value="easy">Easy victory (+20 / −20 per fighter)</option></select></label>' +
      '<label class="field">Notes<textarea name="notes" maxlength="5000"></textarea></label><p id="formError" class="error" role="alert"></p><div class="dialog-actions"><button type="submit" class="button primary">Save result</button></div></form>');
    for (let index = 0; index < total; index++) {
      const key = 'slot' + index, input = $(key + 'Search');
      const search = debounce(() => worker.postMessage({ type: 'lookup', key, q: input.value.trim() }), 120);
      input.oninput = () => { selected[key] = null; $(key + 'Picked').textContent = 'No combatant selected'; search(); };
      input.onfocus = search;
    }
    $('teamForm').onsubmit = async event => {
      event.preventDefault(); event.submitter.disabled = true;
      try {
        const values = Object.fromEntries(new FormData(event.target));
        const teamA = Array.from({ length: size }, (_, i) => selected['slot' + i]);
        const teamB = Array.from({ length: size }, (_, i) => selected['slot' + (i + size)]);
        const record = { id: crypto.randomUUID(), mode, winners: values.winner === 'a' ? teamA : teamB,
          losers: values.winner === 'a' ? teamB : teamA, result: values.result, notes: values.notes, date: new Date().toISOString(), voided: false };
        await mutate(async () => {
          const valid = Arena.validateBattle(record, new Set(fighters.map(f => f.id)));
          await write(tx => tx.objectStore('battles').add(valid));
        });
        randomDraft = null; close(); renderDraw(); toast('Result saved to ' + label(mode) + '.');
      } catch (error) { formError(error); }
      finally { event.submitter.disabled = false; }
    };
  }

  function renderGroups(kind) {
    const name = groupSelection[kind];
    if (name) {
      const group = groups[kind].find(g => g.name === name);
      const members = group?.members || [];
      groupPage[kind] = Math.min(groupPage[kind], Math.max(0, Math.ceil(members.length / 30) - 1));
      const pageIndex = groupPage[kind];
      $(kind + 'Content').innerHTML = '<div class="group-heading"><button class="button" data-group-back="' + kind + '">← All ' + kind + '</button><h2>' + esc(name) + '</h2><button class="button primary" data-group-add="' + kind + '">＋ Add combatant here</button></div><p class="muted">' + members.length + ' members · Ranked by ' + esc(label(matchMode)) + ' MMR</p><div class="group-members">' +
        members.slice(pageIndex * 30, (pageIndex + 1) * 30).map((f, index) => '<article class="member-row"><span class="rank">#' + (pageIndex * 30 + index + 1) + '</span>' + person(f) + '<span class="muted">' + esc(f.verse) + '</span><b>' + f.mmr + ' MMR</b></article>').join('') + '</div><div class="pagination"><span>Page ' + (pageIndex + 1) + '</span><div><button class="button" data-group-page="' + kind + '" data-step="-1" ' + (pageIndex === 0 ? 'disabled' : '') + '>← Previous</button><button class="button" data-group-page="' + kind + '" data-step="1" ' + ((pageIndex + 1) * 30 >= members.length ? 'disabled' : '') + '>Next →</button></div></div>';
      return;
    }
    const search = $(kind + 'Search').value.trim().toLowerCase(), sort = $(kind + 'Sort').value;
    const list = groups[kind].filter(group => group.name.toLowerCase().includes(search));
    list.sort((a, b) => sort === 'size' ? b.members.length - a.members.length : sort === 'name' ? a.name.localeCompare(b.name) : b.best.mmr - a.best.mmr || a.name.localeCompare(b.name));
    groupListPage[kind] = Math.min(groupListPage[kind], Math.max(0, Math.ceil(list.length / 24) - 1));
    const offset = groupListPage[kind] * 24;
    $(kind + 'Content').innerHTML = '<div class="group-grid">' + list.slice(offset, offset + 24).map(group =>
      '<button class="group-card" data-group-kind="' + kind + '" data-group-name="' + esc(group.name) + '"><small>' + group.members.length + ' COMBATANTS</small><h2>' + esc(group.name) + '</h2><div class="group-leader">' + avatar(group.best) + '<span><small>TOP COMBATANT</small><strong>' + esc(group.best.name) + '</strong><b>' + group.best.mmr + ' MMR</b></span></div><span class="mode-link">View roster →</span></button>').join('') + '</div>' +
      (!list.length ? '<div class="empty"><h2>No ' + kind + ' found.</h2><p>' + (kind === 'factions' ? 'Edit a combatant profile and add its factions to start grouping your roster.' : 'Add a combatant to create its universe hub.') + '</p></div>' : '') +
      '<div class="pagination"><span>' + list.length + ' ' + kind + '</span><div><button class="button" data-group-list-page="' + kind + '" data-step="-1" ' + (!offset ? 'disabled' : '') + '>← Previous</button><button class="button" data-group-list-page="' + kind + '" data-step="1" ' + (offset + 24 >= list.length ? 'disabled' : '') + '>Next →</button></div></div>';
  }

  function createTournamentForm() {
    if (fighters.length < 2) { toast('Add at least two combatants first.'); return; }
    modal('<h2>Create a knockout tournament</h2><form id="createTournamentForm"><label class="field">Tournament name<input name="name" maxlength="120" required placeholder="e.g. Multiverse Championship"></label><label class="field">Entrant pool</label><div class="filters">' + selectors('tournament') + '</div><label class="field">Entrants<select name="size" id="tournamentSize"><option value="all">All eligible combatants</option><option value="4">4 random entrants</option><option value="8">8 random entrants</option><option value="16">16 random entrants</option><option value="32">32 random entrants</option><option value="64">64 random entrants</option><option value="128">128 random entrants</option></select></label><p id="tournamentPoolSize" class="muted"></p><div class="notice">Entrants start at 100 tournament MMR. Each defeat eliminates one entrant. Matchups are drawn from the remaining contenders until one champion remains. Tournament progress and portraits are saved as a separate snapshot.</div><p id="formError" class="error" role="alert"></p><div class="dialog-actions"><button class="button primary" type="submit">Create tournament</button></div></form>');
    updateSelectors('tournament');
    const count = () => { $('tournamentPoolSize').textContent = pool('tournament').length + ' eligible combatants'; };
    $('tournamentVerse').onchange = $('tournamentFaction').onchange = count; count();
    $('createTournamentForm').onsubmit = async event => {
      event.preventDefault(); event.submitter.disabled = true;
      try {
        const values = Object.fromEntries(new FormData(event.target));
        const verse = $('tournamentVerse').value, faction = $('tournamentFaction').value;
        const id = crypto.randomUUID();
        await mutate(async () => {
          const eligible = fighters.filter(f => (!verse || f.verse === verse) && (!faction || (f.factions || []).includes(faction)));
          const count = values.size === 'all' ? eligible.length : Number(values.size);
          if (count < 2) throw Error('Choose at least two entrants.');
          const tournament = Arena.validateTournament({ id, name: values.name, createdAt: new Date().toISOString(),
            participants: Arena.sample(eligible, count), matches: [], pending: [] });
          await write(tx => tx.objectStore('tournaments').add(tournament));
        });
        selectedTournament = id; tournamentPage = 0; close(); showView('tournaments'); toast('Tournament created and saved.');
      } catch (error) { formError(error); }
      finally { event.submitter.disabled = false; }
    };
  }

  function currentTournament() { return tournaments.find(t => t.id === selectedTournament); }

  async function updateTournament(transform) {
    const id = selectedTournament;
    await mutate(async () => {
      const tournament = tournaments.find(t => t.id === id);
      if (!tournament) throw Error('This tournament is no longer available.');
      const updated = Arena.validateTournament(transform(structuredClone(tournament)));
      await write(tx => tx.objectStore('tournaments').put(updated));
    });
  }

  async function drawTournament() {
    await updateTournament(tournament => {
      tournament.pending = Arena.sample(Arena.tournamentState(tournament).active, 2).map(f => f.id);
      return tournament;
    });
    toast('Random matchup saved. You can resume it on another device.');
  }

  function tournamentResultForm() {
    const tournament = currentTournament();
    if (!tournament || tournament.pending.length !== 2) { toast('Draw the next matchup first.'); return; }
    const pending = [...tournament.pending], historyLength = tournament.matches.length;
    const map = new Map(tournament.participants.map(f => [f.id, f]));
    modal('<h2>Record knockout</h2>' + matchupHTML(pending, tournament.participants) + '<form id="tournamentResultForm"><label class="field">Winner<select name="winner">' + pending.map(id => '<option value="' + esc(id) + '">' + esc(map.get(id).name) + '</option>').join('') + '</select></label><label class="field">Result<select name="result"><option value="close">Hard-fought victory (+10 / −10)</option><option value="easy">Easy victory (+20 / −20)</option></select></label><label class="field">Notes<textarea name="notes" maxlength="5000"></textarea></label><p class="notice">The loser leaves this tournament’s active standings and matchup pool.</p><p id="formError" class="error" role="alert"></p><div class="dialog-actions"><button class="button primary" type="submit">Confirm knockout</button></div></form>');
    $('tournamentResultForm').onsubmit = async event => {
      event.preventDefault(); event.submitter.disabled = true;
      try {
        const values = Object.fromEntries(new FormData(event.target));
        await updateTournament(latest => {
          if (latest.matches.length !== historyLength || JSON.stringify(latest.pending) !== JSON.stringify(pending)) {
            throw Error('This tournament changed on another device. Reopen the current matchup.');
          }
          latest.matches.push({ id: crypto.randomUUID(), winner: values.winner, loser: pending.find(id => id !== values.winner),
            result: values.result, date: new Date().toISOString(), notes: values.notes, voided: false });
          latest.pending = [];
          return latest;
        });
        close(); toast('Knockout saved.');
      } catch (error) { formError(error); }
      finally { event.submitter.disabled = false; }
    };
  }

  async function undoTournament() {
    const tournament = currentTournament(), previous = tournament?.matches.at(-1);
    if (!previous || !confirm('Undo the last knockout and restore its loser? The current pending matchup will be replaced with that fight.')) return;
    await updateTournament(latest => {
      if (latest.matches.at(-1)?.id !== previous.id) throw Error('Another result was saved. Refresh and review the latest fight.');
      latest.matches.pop(); latest.pending = [previous.winner, previous.loser]; return latest;
    });
    toast('Last elimination undone. Both combatants are active again.');
  }

  function renderTournaments() {
    const tournament = currentTournament();
    if (!tournament) {
      selectedTournament = null;
      const ordered = [...tournaments].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      tournamentListPage = Math.min(tournamentListPage, Math.max(0, Math.ceil(ordered.length / 24) - 1));
      const offset = tournamentListPage * 24;
      $('tournamentContent').innerHTML = '<div class="group-grid">' + ordered.slice(offset, offset + 24).map(t => {
        const state = Arena.tournamentState(t);
        return '<button class="group-card" data-tournament="' + esc(t.id) + '"><small>' + (state.champion ? 'COMPLETED' : 'IN PROGRESS') + '</small><h2>' + esc(t.name) + '</h2><p>' + state.active.length + ' / ' + t.participants.length + ' contenders remaining</p><p>' + (state.champion ? '♜ ' + esc(state.champion.name) : t.matches.length + ' knockouts recorded') + '</p><span class="mode-link">' + (state.champion ? 'View champion' : 'Load tournament') + ' →</span></button>';
      }).join('') + '</div>' + (!ordered.length ? '<div class="empty"><h2>A new champion awaits.</h2><p>Create a tournament to begin. Every knockout and pending matchup is saved.</p></div>' : '') +
        '<div class="pagination"><span>' + ordered.length + ' saved tournaments</span><div><button class="button" data-tournament-list-page="-1" ' + (!offset ? 'disabled' : '') + '>← Previous</button><button class="button" data-tournament-list-page="1" ' + (offset + 24 >= ordered.length ? 'disabled' : '') + '>Next →</button></div></div>';
      return;
    }
    const state = Arena.tournamentState(tournament);
    const standings = Arena.rank(Arena.stats(tournament.participants, tournament.matches)).filter(f => !state.eliminated.has(f.id));
    const map = new Map(tournament.participants.map(f => [f.id, f]));
    tournamentPage = Math.min(tournamentPage, Math.max(0, Math.ceil(standings.length / 50) - 1));
    const offset = tournamentPage * 50;
    $('tournamentContent').innerHTML = '<div class="group-heading"><button class="button" id="allTournaments">← Saved tournaments</button><h2>' + esc(tournament.name) + '</h2><span class="pill">' + state.active.length + ' REMAINING</span></div>' +
      '<p class="muted">' + tournament.matches.length + ' knockouts · ' + Math.max(0, state.active.length - 1) + ' fights to the crown</p>' +
      (state.champion ? '<div class="champion-banner"><span class="eyebrow">TOURNAMENT CHAMPION</span><h2>♜ ' + esc(state.champion.name) + '</h2>' + fighterCard(state.champion) + '</div>' :
        '<div class="panel"><div class="group-heading"><h2>Next matchup</h2><button class="button primary" id="drawTournament">⚄ ' + (tournament.pending.length ? 'Redraw matchup' : 'Draw two contenders') + '</button></div>' +
        (tournament.pending.length ? matchupHTML(tournament.pending, tournament.participants) + '<div class="dialog-actions"><button class="button primary" id="resolveTournament">Record knockout</button></div>' : '<p>Draw a random pair from the surviving contenders.</p>') + '</div>') +
      '<div class="section-title spaced"><h2>Active leaderboard</h2><span class="pill">TOURNAMENT MMR</span></div><div class="group-members">' +
      standings.slice(offset, offset + 50).map((f, index) => '<article class="member-row"><span class="rank">#' + (offset + index + 1) + '</span>' + fighterCard(f) + '<span class="muted">' + f.wins + ' wins</span><b>' + f.mmr + ' MMR</b></article>').join('') + '</div><div class="pagination"><span>' + standings.length + ' active contenders</span><div><button class="button" data-tournament-page="-1" ' + (!offset ? 'disabled' : '') + '>← Previous</button><button class="button" data-tournament-page="1" ' + (offset + 50 >= standings.length ? 'disabled' : '') + '>Next →</button></div></div>' +
      '<div class="group-heading spaced"><h2>Recent knockouts</h2>' + (tournament.matches.length ? '<button class="button" id="undoTournament">Undo last knockout</button>' : '') + '</div>' +
      tournament.matches.slice(-20).reverse().map(m => '<article class="match-card"><div><strong class="win">' + esc(map.get(m.winner).name) + '</strong> eliminated <strong>' + esc(map.get(m.loser).name) + '</strong><p>' + esc(m.notes || Arena.RULES[m.result].label) + '</p></div><small>' + esc(new Date(m.date).toLocaleString()) + '</small></article>').join('') +
      (tournament.matches.length > 20 ? '<p class="muted">Showing the latest 20 knockouts. Full history is included in your backup.</p>' : '');
  }

  function record() {
    if (currentView === 'tournaments') {
      if (selectedTournament) tournamentResultForm(); else createTournamentForm();
    } else battleForm();
  }
  function reset() {
    selectedTournament = null; randomDraft = null;
    groupSelection = { universes: '', factions: '' };
  }
  return { init, refresh, render, label, record, reset, teamForm };
})();
