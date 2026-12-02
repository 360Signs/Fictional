/* Archive validation and scoring shared by the UI and ranking worker. */
(function (root) {
  'use strict';
  const RULES = {
    close: { label: 'Hard-fought victory', win: 10, loss: -10 },
    easy: { label: 'Easy victory', win: 20, loss: -20 }
  };
  const SIZES = { duel: 1, doubles: 2, triples: 3 };
  const modeOf = battle => battle.mode || 'duel';
  const sides = battle => ({ winners: battle.winners || [battle.winner], losers: battle.losers || [battle.loser] });

  function stats(fighters, battles, mode = 'duel') {
    const map = new Map(fighters.map(f => [f.id, { ...f, mmr: 100, wins: 0, losses: 0, streak: 0 }]));
    for (const battle of battles) {
      if (battle.voided || modeOf(battle) !== mode) continue;
      const rule = RULES[battle.result];
      if (!rule) continue;
      const teams = sides(battle);
      for (const id of teams.winners) {
        const fighter = map.get(id);
        if (!fighter) continue;
        fighter.mmr += rule.win;
        fighter.wins++;
        fighter.streak = Math.max(0, fighter.streak) + 1;
      }
      for (const id of teams.losers) {
        const fighter = map.get(id);
        if (!fighter) continue;
        fighter.mmr += rule.loss;
        fighter.losses++;
        fighter.streak = Math.min(0, fighter.streak) - 1;
      }
    }
    return [...map.values()].map(f => ({ ...f, played: f.wins + f.losses,
      rate: f.wins + f.losses ? f.wins / (f.wins + f.losses) * 100 : 0,
      ratio: f.losses ? f.wins / f.losses : f.wins ? Infinity : 0 }));
  }

  function rank(rows) {
    return [...rows].sort((a, b) => b.mmr - a.mmr || b.wins - a.wins || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((fighter, index) => ({ ...fighter, rank: index + 1 }));
  }

  function imageURL(value) {
    if (!value) return '';
    if (typeof value !== 'string' || value.length > 3000) throw Error('Image URL is too long.');
    let url;
    try { url = new URL(value); } catch { throw Error('Use a complete https:// image URL.'); }
    if (url.protocol !== 'https:') throw Error('Image URLs must use HTTPS.');
    return url.href;
  }

  function fighter(value) {
    if (!value || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120 ||
      typeof value.verse !== 'string' || !value.verse.trim() || value.verse.length > 120) {
      throw Error('Each combatant needs a name and universe (up to 120 characters).');
    }
    let factions = value.factions || [];
    if (typeof factions === 'string') factions = factions.split(',');
    if (!Array.isArray(factions) || factions.length > 20 || factions.some(f => typeof f !== 'string' || f.length > 120)) {
      throw Error('Use up to 20 factions, each up to 120 characters.');
    }
    factions = [...new Set(factions.map(f => f.trim()).filter(Boolean))];
    return {
      id: typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 100 ? value.id : crypto.randomUUID(),
      name: value.name.trim(), verse: value.verse.trim(), image: imageURL(value.image || ''), factions,
      notes: typeof value.notes === 'string' ? value.notes.slice(0, 5000) : '',
      createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString()
    };
  }

  function validateBattle(value, ids) {
    if (!value || typeof value.id !== 'string' || !value.id || value.id.length > 100 ||
      !Object.hasOwn(RULES, value.result) || !Number.isFinite(Date.parse(value.date))) throw Error('Invalid battle record.');
    const mode = modeOf(value);
    if (!Object.hasOwn(SIZES, mode)) throw Error('Invalid battle mode.');
    const { winners, losers } = sides(value);
    if (!Array.isArray(winners) || !Array.isArray(losers) || winners.length !== SIZES[mode] || losers.length !== SIZES[mode] ||
      new Set([...winners, ...losers]).size !== SIZES[mode] * 2 || [...winners, ...losers].some(id => !ids.has(id))) {
      throw Error('A battle needs distinct combatants on two equal teams.');
    }
    return { id: value.id, winner: winners[0], loser: losers[0], winners, losers, mode,
      result: value.result, date: value.date, notes: typeof value.notes === 'string' ? value.notes.slice(0, 5000) : '', voided: !!value.voided };
  }

  // Rejection sampling avoids modulo bias; partial Fisher–Yates gives unique, equally likely picks.
  function randomIndex(max, random = buffer => crypto.getRandomValues(buffer)) {
    if (!Number.isInteger(max) || max < 1 || max > 0x100000000) throw Error('Invalid random range.');
    const limit = Math.floor(0x100000000 / max) * max;
    const buffer = new Uint32Array(1);
    do { random(buffer); } while (buffer[0] >= limit);
    return buffer[0] % max;
  }

  function sample(pool, count, random) {
    if (!Number.isInteger(count) || count < 0 || count > pool.length) throw Error('Not enough eligible combatants for this matchup.');
    const copy = [...pool];
    for (let index = 0; index < count; index++) {
      const swap = index + randomIndex(copy.length - index, random);
      [copy[index], copy[swap]] = [copy[swap], copy[index]];
    }
    return copy.slice(0, count);
  }

  function tournamentState(tournament) {
    const eliminated = new Set(tournament.matches.map(match => match.loser));
    const active = tournament.participants.filter(f => !eliminated.has(f.id));
    return { eliminated, active, champion: active.length === 1 ? active[0] : null };
  }

  function validateTournament(value) {
    if (!value || typeof value.id !== 'string' || !value.id || value.id.length > 100 ||
      typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120 ||
      !Array.isArray(value.participants) || value.participants.length < 2 || value.participants.length > 100000 ||
      !Array.isArray(value.matches) || !Number.isFinite(Date.parse(value.createdAt))) throw Error('Invalid tournament.');
    const participants = value.participants.map(fighter);
    const ids = new Set(participants.map(f => f.id));
    if (ids.size !== participants.length) throw Error('Tournament entrants must be unique.');
    const alive = new Set(ids), matchIds = new Set();
    const matches = value.matches.map(raw => {
      const match = validateBattle({ ...raw, mode: 'duel' }, ids);
      if (match.voided || matchIds.has(match.id) || !alive.has(match.winner) || !alive.has(match.loser)) {
        throw Error('Tournament history contains a duplicate or eliminated entrant.');
      }
      matchIds.add(match.id);
      alive.delete(match.loser);
      return match;
    });
    const pending = value.pending || [];
    if (!Array.isArray(pending) || (pending.length !== 0 && pending.length !== 2) ||
      new Set(pending).size !== pending.length || pending.some(id => !alive.has(id))) throw Error('Invalid saved tournament matchup.');
    return { id: value.id, name: value.name.trim(), createdAt: value.createdAt, participants, matches, pending };
  }

  function validate(data) {
    if (!data || ![1, 2].includes(data.version) || !Array.isArray(data.fighters) || !Array.isArray(data.battles)) {
      throw Error('Not a supported Multiverse Arena backup.');
    }
    if (data.fighters.length > 100000 || data.battles.length > 1000000) throw Error('Backup exceeds supported import limits.');
    const fighters = data.fighters.map(fighter), ids = new Set(fighters.map(f => f.id));
    if (ids.size !== fighters.length) throw Error('Duplicate combatant IDs.');
    const battles = data.battles.map(b => validateBattle(b, ids));
    if (new Set(battles.map(b => b.id)).size !== battles.length) throw Error('Duplicate battle IDs.');
    if (data.tournaments !== undefined && !Array.isArray(data.tournaments)) throw Error('Invalid tournament archive.');
    const tournaments = (data.tournaments || []).map(validateTournament);
    if (new Set(tournaments.map(t => t.id)).size !== tournaments.length) throw Error('Duplicate tournament IDs.');
    return { fighters, battles, tournaments };
  }

  function csv(text) {
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let index = 0; index < text.length; index++) {
      const character = text[index];
      if (character === '"') {
        if (quoted && text[index + 1] === '"') { cell += '"'; index++; }
        else quoted = !quoted;
      } else if (character === ',' && !quoted) { row.push(cell); cell = ''; }
      else if ((character === '\n' || character === '\r') && !quoted) {
        if (character === '\r' && text[index + 1] === '\n') index++;
        row.push(cell);
        if (row.some(value => value.trim())) rows.push(row);
        row = []; cell = '';
      } else cell += character;
    }
    if (quoted) throw Error('Unclosed CSV quote.');
    row.push(cell);
    if (row.some(value => value.trim())) rows.push(row);
    if (!rows.length) throw Error('CSV is empty.');
    const headers = rows.shift().map(s => s.replace(/^\uFEFF/, '').trim().toLowerCase());
    if (!headers.includes('name') || !headers.includes('verse')) throw Error('CSV headers must include name,verse. Optional: image,notes,factions.');
    return rows.map(values => fighter(Object.fromEntries(headers.map((header, index) => [header, values[index] || '']))));
  }

  root.Arena = { RULES, SIZES, modeOf, sides, stats, rank, imageURL, fighter, validateBattle, validateTournament,
    validate, randomIndex, sample, tournamentState, csv };
})(typeof self !== 'undefined' ? self : globalThis);
