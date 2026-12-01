import {formatMatchDate, loadMatchPicker, matchStageLabel} from './match-picker.js?v=api-catalogue';
import {buildPassNetwork, drawPasses, drawPassMap, drawPassSummary, passNetworkNote, selectPassWindow} from './passes.js?v=padroes';
import {graphic, graphicControl, html, pitch} from './field.js';
import {drawDribbles} from './dribbles.js?v=action-map';
import {drawGoalkeepers} from './goalkeepers.js?v=coverage';
import {drawGoalView} from './goal-view.js?v=coverage';
import {drawDefense} from './defense.js?v=palettes';
import {mapCircle, mapStyle, mixedOutline, readPalette, savePalette} from './palettes.js';

const byId = (id) => document.getElementById(id);
const team = byId('team');
const player = byId('player');
const period = byId('period');
const mapKind = byId('map-kind');
const shotOutcome = byId('shot-outcome');
const networkTeam = byId('network-team');
const overviewWindow = byId('network-window');
const passesWindow = byId('passes-window');
const passesTeam = byId('passes-team');
const passesOutcome = byId('passes-outcome');
const url = new URL(location.href);
const metrics = {
  'shots.total': 'Finalizações',
  'shots.shots_on_target': 'Chutes ao alvo',
  'shots.xg': 'xG',
  'passes.completion_pct': 'Aproveitamento de passes',
};
const outcomes = {
  goal: 'Gol', saved: 'Defendido', saved_to_post: 'Defendido na trave',
  saved_off_target: 'Defendido fora do alvo', blocked: 'Bloqueado',
  off_target: 'Para fora', post: 'Na trave', wayward: 'Sem direção',
};
const onTarget = new Set(['goal', 'saved', 'saved_to_post']);
const palette = byId('map-palette');
palette.value = readPalette();
const number = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 2});
const pageSlugs = {attack:'ataque', defense:'defesa', dribble:'drible', goalkeepers:'goleiros', passes:'passes'};
const initialPage = Object.keys(pageSlugs).find((page) => pageSlugs[page] === url.searchParams.get('pagina'));
const defenseGroup = byId('defense-group');
const dribbleResult = byId('dribble-result');
const goalkeeperResult = byId('goalkeepers-result');
const state = {page: initialPage || 'overview',
  goalViews: {
    attack:initialPage === 'attack' && url.searchParams.get('visao') === 'gol',
    goalkeepers:initialPage === 'goalkeepers' && url.searchParams.get('visao') === 'gol',
  },
  passWindowKey: url.searchParams.get('trecho'),
  passesView: url.searchParams.get('visao') === 'rede' || url.searchParams.has('rede_equipe') ? 'network' : 'map',
  metric: url.searchParams.get('metrica')?.startsWith('shots.') ? url.searchParams.get('metrica') : null,
  selected: null, request: null};
async function api(path, signal) {
  const response = await fetch(path, {signal});
  if (!response.ok) {
    const messages = {409: 'Os dados analíticos da partida ainda não estão disponíveis no banco.',
      503: 'O PostgreSQL local não respondeu. Confira se o banco está em execução.'};
    throw new Error(messages[response.status] || 'A consulta falhou (HTTP ' + response.status + ').');
  }
  return response.json();
}

function options(select, initial, entries, value) {
  select.replaceChildren(...(initial ? [new Option(initial, '')] : []),
    ...entries.map(([id, name]) => new Option(name, id)));
  if ([...select.options].some((option) => option.value === value)) select.value = value;
}

function teamName(id) {
  return state.badges.get(id)?.name ||
    state.entities.find((item) => String(item.team_id) === id)?.team_name || id;
}

function teamIdentity(id, name = teamName(id)) {
  const label = html('span');
  label.className = 'team-identity';
  const badge = state.badges.get(id);
  if (badge?.url) {
    const image = html('img');
    image.src = badge.url;
    image.alt = '';
    image.width = 24;
    image.height = 18;
    image.addEventListener('error', () => image.remove(), {once:true});
    label.append(image);
  }
  label.append(name);
  return label;
}

function playerName(id) {
  return state.players.get(id)?.player_name || (id ? 'Jogador ' + id : 'Jogador desconhecido');
}

function teamStyle(id) {
  const away = state.awayId === id;
  return mapStyle(palette.value, id === null ? 'mixed' : away ? 'away' : 'home');
}

function drawMapLegend() {
  const groups = state.entities.map((entry) => {
    const id = String(entry.team_id);
    return [teamName(id), teamStyle(id)];
  });
  groups.push(['Grupo misto', teamStyle(null)]);
  byId('map-legend').replaceChildren(...groups.map(([name, style]) => {
    const item = html('li');
    const icon = graphic('svg', {viewBox:'0 0 18 18', 'aria-hidden':'true'});
    const point = {cx:9, cy:9, r:7};
    icon.append(mapCircle(style, point, {border:1.35}));
    if (style.double) icon.append(mixedOutline(point, 2));
    item.append(icon, name);
    return item;
  }));
}

function refreshPlayers(selected) {
  const goalkeepers = state.page === 'goalkeepers';
  const available = [...state.players].filter(([id, entry]) =>
    (!team.value || entry.team === team.value) && (!goalkeepers || state.goalkeepers.has(id)));
  options(player, goalkeepers ? 'Todos os goleiros' : 'Todos',
    available.map(([id]) => [id, playerName(id)]), selected);
}

function scope() {
  const query = new URLSearchParams();
  if (team.value) query.set('team_id', team.value);
  if (player.value) query.set('player_id', player.value);
  if (period.value) query.append('period', period.value);
  return query;
}

function syncURL() {
  const next = new URL(location.href);
  next.search = scope();
  if (url.searchParams.has('match') || url.searchParams.has('temporada')) next.searchParams.set('match', state.match.id);
  if (pageSlugs[state.page]) next.searchParams.set('pagina', pageSlugs[state.page]);
  if (state.goalViews[state.page]) next.searchParams.set('visao', 'gol');
  if (state.page === 'defense' && defenseGroup.value !== 'all') {
    next.searchParams.set('acao', defenseGroup.value);
  }
  if (state.page === 'passes') {
    if (state.passesView === 'network') {
      next.searchParams.set('visao', 'rede');
      if (!team.value && passesTeam.value) next.searchParams.set('rede_equipe', passesTeam.value);
    } else if (passesOutcome.value) next.searchParams.set('resultado', passesOutcome.value);
  }
  if (state.page === 'goalkeepers' && goalkeeperResult.value) {
    next.searchParams.set('resultado', goalkeeperResult.value);
  }
  if (state.page === 'dribble' && dribbleResult.value) {
    next.searchParams.set('resultado', dribbleResult.value);
  }
  if ((state.page === 'attack' || (state.page === 'overview' && mapKind.value === 'shots')) && shotOutcome.value) {
    next.searchParams.set('resultado', shotOutcome.value);
  }
  if (state.page === 'attack') {
    if (Object.hasOwn(metrics, state.metric)) next.searchParams.set('metrica', state.metric);
  }
  if ((state.page === 'passes' && state.passesView === 'network') ||
      (state.page === 'overview' && mapKind.value === 'network')) {
    if (state.passWindowKey) next.searchParams.set('trecho', state.passWindowKey);
  }
  if (mapKind.value === 'network') next.searchParams.set('mapa', 'passes');
  history.replaceState(null, '', next);
}

function metricValue(row, id) {
  const metric = row?.values.find((value) => value.metric_id === id);
  if (metric?.value == null) {
    if (metric?.status === 'incomplete') {
      const partial = row.values.find((value) => value.metric_id === 'shots.xg_available');
      if (partial?.value != null) return number.format(partial.value) + ' (parcial)';
      return '— (incompleto)';
    }
    return ({unknown:'— (desconhecido)', not_applicable:'— (não aplicável)'})[metric?.status] || '—';
  }
  return number.format(metric.value) + (metric.unit === 'percent' ? '%' : '') +
    (metric.status === 'incomplete' ? ' (parcial)' : '');
}

function drawMetrics() {
  const table = byId('metrics');
  const head = html('thead');
  const row = html('tr');
  for (const content of ['Indicador', ...state.summary.rows.map((entry) =>
    entry.player_id ? playerName(entry.player_id) : teamIdentity(entry.team_id))]) {
    const cell = html('th');
    cell.scope = 'col';
    cell.append(content);
    row.append(cell);
  }
  head.append(row);
  const body = html('tbody');
  for (const [id, label] of Object.entries(metrics)) {
    const tr = html('tr');
    const th = html('th');
    th.scope = 'row';
    if (id.startsWith('shots.')) {
      const link = html('button', label);
      link.type = 'button';
      link.addEventListener('click', () => openPage('attack', id));
      th.append(link);
    } else th.textContent = label;
    tr.append(th, ...state.summary.rows.map((entry) => html('td', metricValue(entry, id))));
    body.append(tr);
  }
  table.replaceChildren(head, body);
}

function clock(shot) {
  const offsets = [0, 0, 45, 90, 105];
  const minute = Math.floor(shot.timestamp_ms / 60_000);
  const limit = shot.period < 3 ? 45 : 15;
  return minute >= limit ? (offsets[shot.period] + limit) + '+' + (minute - limit + 1) + '′' :
    offsets[shot.period] + minute + 1 + '′';
}

function shotLabel(shot) {
  return [clock(shot), playerName(shot.external_player_id), outcomes[shot.shot.outcome],
    shot.shot.statsbomb_xg == null ? 'xG desconhecido' : number.format(shot.shot.statsbomb_xg) + ' xG'].join(' · ');
}

function updateShotDetails() {
  const shot = state.shots.find((entry) => entry.external_event_id === state.selected);
  if (shot && (state.page !== 'attack' || !state.goalViews.attack)) byId('map-note').textContent = shotLabel(shot);
  const panel = byId('overlapping-shots');
  const group = state.shotGroups.get(state.selected) || [];
  panel.hidden = group.length < 2;
  if (panel.hidden) {
    panel.replaceChildren();
    return;
  }
  const key = group.map((entry) => entry.external_event_id).join(',');
  if (panel.dataset.group !== key || !panel.firstChild) {
    const buttons = html('div');
    for (const entry of group) {
      const button = html('button', shotLabel(entry));
      button.type = 'button';
      chooseShot(button, entry.external_event_id);
      buttons.append(button);
    }
    panel.dataset.group = key;
    panel.replaceChildren(html('h3', group.length + ' finalizações no mesmo ponto'), buttons);
  }
}

function selectShot(id) {
  state.selected = id;
  const shot = state.shots.find((entry) => entry.external_event_id === id);
  const excluded = shotOutcome.value && shot?.shot.outcome !== shotOutcome.value;
  if (state.page === 'overview' && (mapKind.value === 'network' || excluded)) {
    mapKind.value = 'shots';
    if (excluded) shotOutcome.value = '';
    visiblePanels();
    drawShots();
    syncURL();
  }
  updateShotDetails();
  for (const mark of document.querySelectorAll('[data-shot]')) {
    mark.setAttribute('aria-pressed', String(mark.dataset.shot === id));
  }
  for (const [marker, shots] of state.groupMarkers) {
    marker.setAttribute('aria-pressed', String(shots.some((shot) => shot.external_event_id === id)));
  }
}

function chooseShot(element, id) {
  element.dataset.shot = id;
  element.setAttribute('aria-pressed', String(state.selected === id));
  element.addEventListener('click', () => selectShot(id));
}

function graphicButton(mark, shot) {
  graphicControl(mark, shotLabel(shot));
  chooseShot(mark, shot.external_event_id);
}

function drawEvolution() {
  const {series, period_boundaries: bounds, match_duration_ms: duration} = state.evolution;
  const top = Math.max(1, ...series.map(({points}) => Number(points.at(-1)?.xg_available || 0)));
  const x = (value) => 38 + 530 * Math.min(Math.max(value, 0), duration) / duration;
  const y = (value) => 154 - 130 * value / top;
  const svg = graphic('svg', {viewBox: '0 0 590 186', role: 'group', 'aria-label': 'Evolução de xG acumulado'});
  const axes = graphic('path', {d: 'M38 24V154H568 M38 89H568 M38 24H568', fill: 'none', stroke: '#a5b4aa'});
  svg.append(axes);
  for (const fraction of [0, .5, 1]) {
    const label = graphic('text', {x: 32, y: y(top * fraction) + 4, 'text-anchor': 'end', fill: '#495d50', 'font-size': 13, 'font-family': 'sans-serif'});
    label.textContent = number.format(top * fraction);
    svg.append(label);
  }
  for (const minute of [0, 30, 60, 90, 120].filter((minute) => minute * 60_000 <= duration)) {
    const label = graphic('text', {x: x(minute * 60_000), y: 177, 'text-anchor': 'middle', fill: '#495d50', 'font-size': 13, 'font-family': 'sans-serif'});
    label.textContent = minute + '′';
    svg.append(label);
  }
  for (const {team_id: id, points} of series) {
    const summaryRow = state.summary.rows.find((row) => row.team_id === id);
    const status = summaryRow?.values.find((metric) => metric.metric_id === 'shots.xg')?.status;
    if (['unknown','not_applicable'].includes(status) ||
        (points.length && points.at(-1).missing_xg === points.length)) continue;
    const style = teamStyle(id);
    const selectedPeriod = bounds.find((bound) => String(bound.period) === period.value);
    let line = 'M' + x(selectedPeriod?.start_elapsed_ms || 0) + ' 154';
    for (const point of points) line += 'H' + x(point.elapsed_ms) + 'V' + y(point.xg_available);
    svg.append(graphic('path', {d: line + 'H' + x(selectedPeriod?.end_elapsed_ms || duration), fill: 'none', stroke: style.color, 'stroke-width': 2.4,
      'stroke-dasharray': style.hollow ? '6 4' : 'none'}));
    for (const point of points) {
      const shot = state.shots.find((item) => item.external_event_id === point.event_id);
      if (!shot) continue;
      const mark = mapCircle(style, {cx:x(point.elapsed_ms), cy:y(point.xg_available), r:4}, {border:1.2});
      graphicButton(mark, shot);
      svg.append(mark);
    }
  }
  byId('evolution').replaceChildren(svg);
  const partial = series.some(({points}) => points.at(-1)?.missing_xg);
  const legend = series.map(({team_id: id}) => teamName(id) + (teamStyle(id).hollow ? ' (linha tracejada)' : ''));
  byId('xg-note').textContent = legend.join(' · ') + (partial ? ' · Série parcial: há chutes sem xG.' : '') +
    (period.value ? ' · Acumulado reiniciado no período selecionado.' : '');
}

function onlyShotsOnTarget() {
  return state.page === 'attack' && state.metric === 'shots.shots_on_target';
}

function filteredShots() {
  return state.shots.filter(({shot}) =>
    (!shotOutcome.value || shot.outcome === shotOutcome.value) &&
    (!onlyShotsOnTarget() || onTarget.has(shot.outcome)));
}

function drawShots() {
  const shots = filteredShots();
  const svg = pitch();
  const positions = new Map();
  state.shotGroups = new Map();
  state.groupMarkers = new Map();
  for (const shot of shots) {
    const point = shot.start_location;
    if (!point || point.x < 0 || point.x > 120 || point.y < 0 || point.y > 80) continue;
    // StatsBomb orienta as ações de ambas as equipes para o mesmo gol.
    const away = shot.external_team_id === state.awayId;
    const x = away ? 120 - point.x : point.x;
    const y = away ? 80 - point.y : point.y;
    const key = x + ',' + y;
    if (!positions.has(key)) positions.set(key, {x,y,shots:[]});
    positions.get(key).shots.push(shot);
  }
  for (const {x,y,shots:group} of positions.values()) {
    const shot = group[0];
    const mixed = group.some((entry) => entry.external_team_id !== shot.external_team_id);
    const style = teamStyle(mixed ? null : shot.external_team_id);
    const radius = 1 + 3.2 * Math.sqrt(Math.max(...group.map((entry) => entry.shot.statsbomb_xg ?? 0)));
    const point = {cx:x, cy:y, r:group.length > 1 ? Math.max(radius, 3.1) : radius};
    const circle = mapCircle(style, point, {unknown:group.length === 1 && shot.shot.statsbomb_xg == null,
      border:.45});
    if (group.length === 1) {
      graphicButton(circle, shot);
      svg.append(circle);
      continue;
    }
    for (const entry of group) state.shotGroups.set(entry.external_event_id, group);
    const marker = graphic('g', {'data-shot-group':'', 'aria-controls':'overlapping-shots',
      'aria-pressed':String(group.some((entry) => entry.external_event_id === state.selected))});
    graphicControl(marker, group.length + ' finalizações no mesmo ponto');
    marker.addEventListener('click', () => {
      const selected = group.find((entry) => entry.external_event_id === state.selected) || shot;
      selectShot(selected.external_event_id);
    });
    const count = graphic('text', {x,y:y + 1.15,fill:style.hollow ? style.color : '#fff','font-size':3.25,
      'font-family':'system-ui','font-weight':'700','text-anchor':'middle','pointer-events':'none'});
    count.textContent = group.length;
    marker.append(circle);
    if (style.double) marker.append(mixedOutline(point));
    marker.append(count);
    state.groupMarkers.set(marker, group);
    svg.append(marker);
  }
  byId('pitch').replaceChildren(svg);
  const selected = shots.find((shot) => shot.external_event_id === state.selected);
  byId('map-note').textContent = selected ? shotLabel(selected) :
    shots.length ? teamName(state.homeId) + ' ataca para a direita · ' +
      teamName(state.awayId) + ' ataca para a esquerda · Tamanho indica xG' : 'Sem finalizações no recorte.';
  if (!selected) state.selected = null;
  updateShotDetails();
  byId('attack-title').textContent = metrics[state.metric] || 'Finalizações';
  const metric = metrics[state.metric] ? state.metric : 'shots.total';
  const totals = state.summary.rows.map((row) =>
    (row.player_id ? playerName(row.player_id) : teamName(row.team_id)) + ' ' + metricValue(row, metric)).join(' · ');
  byId('attack-summary').textContent = shotOutcome.value ? 'Totais de todos os desfechos: ' + totals : totals;
  const list = byId('shot-list');
  list.replaceChildren(...shots.map((shot) => {
    const li = html('li');
    const button = html('button');
    button.type = 'button';
    const description = html('span', playerName(shot.external_player_id));
    description.append(html('small', outcomes[shot.shot.outcome]));
    button.append(html('span', clock(shot)), description, html('span',
      shot.shot.statsbomb_xg == null ? 'xG —' : number.format(shot.shot.statsbomb_xg) + ' xG'));
    chooseShot(button, shot.external_event_id);
    li.append(button);
    return li;
  }));
  if (!shots.length) list.append(html('li', 'Nenhum chute observado neste recorte.'));
}

async function drawNetwork(signal) {
  const id = team.value || networkTeam.value;
  const query = scope();
  query.set('team_id', id);
  const {items} = await api(state.base + '/pass-network-windows?' + query, signal);
  if (signal.aborted) return;
  byId('overlapping-shots').hidden = true;
  const result = selectPassWindow(items, overviewWindow, state.passWindowKey, player.value);
  state.passWindowKey = overviewWindow.value;
  const svg = buildPassNetwork(result, teamStyle(id), playerName, {focusId:player.value});
  byId('pitch').replaceChildren(svg);
  byId('map-note').textContent = passNetworkNote(result, teamName(id), player.value);
}

function visiblePanels() {
  const attack = state.page === 'attack';
  const defense = state.page === 'defense';
  const dribble = state.page === 'dribble';
  const goalkeepers = state.page === 'goalkeepers';
  const passesPage = state.page === 'passes';
  const passes = state.page === 'overview' && mapKind.value === 'network';
  byId('passes').hidden = !passesPage;
  const network = state.passesView === 'network';
  byId('passes-team-field').hidden = !network || Boolean(team.value);
  byId('passes-outcome-field').hidden = network;
  byId('passes-window-field').hidden = !network;
  byId('passes-roster').hidden = !network;
  byId('passes-title').textContent = network ? 'Rede de passes' : 'Mapa de passes';
  byId('passes-picker-label').textContent = network ? 'Inspecionar conexão' : 'Inspecionar passe';
  for (const button of document.querySelectorAll('[data-passes-view]')) {
    button.setAttribute('aria-pressed', String(button.dataset.passesView === state.passesView));
  }
  byId('dribble').hidden = !dribble;
  byId('goalkeepers').hidden = !goalkeepers;
  byId('defense').hidden = !defense;
  byId('workspace').hidden = defense || dribble || goalkeepers || passesPage;
  byId('overview').hidden = state.page !== 'overview';
  byId('attack-info').hidden = !attack;
  byId('attack-views').hidden = !attack;
  byId('goalkeeper-views').hidden = !goalkeepers;
  byId('attack-goal-details').hidden = true;
  byId('goalkeepers-title').textContent = state.goalViews.goalkeepers ? 'Vista do gol' : 'Chutes enfrentados';
  for (const button of document.querySelectorAll('[data-goal-view]')) {
    const page = button.closest('#attack-views') ? 'attack' : 'goalkeepers';
    button.setAttribute('aria-pressed', String((button.dataset.goalView === 'goal') === Boolean(state.goalViews[page])));
  }
  byId('workspace').classList.toggle('is-attack', attack);
  byId('map-field').hidden = attack;
  byId('shot-outcome-field').hidden = !attack && (state.page !== 'overview' || passes);
  for (const option of shotOutcome.options) {
    option.disabled = Boolean(option.value) && onlyShotsOnTarget() && !onTarget.has(option.value);
  }
  if (shotOutcome.selectedOptions[0]?.disabled) shotOutcome.value = '';
  byId('network-field').hidden = !passes || Boolean(team.value);
  byId('network-window-field').hidden = !passes;
  byId('map-title').textContent = passes ? 'Rede de passes' :
    attack && state.goalViews.attack ? 'Vista do gol' : 'Mapa de finalizações';
  for (const button of document.querySelectorAll('[data-page]')) {
    if (button.dataset.page === state.page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  return passes;
}

async function loadEvents(query, eventType, signal) {
  const filters = new URLSearchParams(query);
  filters.set('event_type', eventType);
  filters.set('limit', '500');
  const events = [];
  do {
    filters.set('offset', String(events.length));
    const page = await api(state.base + '/events?' + filters, signal);
    events.push(...page.items);
    if (!page.items.length || events.length >= page.total) return events;
  } while (!signal.aborted);
  return events;
}

async function render() {
  if (!state.base) return;
  state.request?.abort();
  const controller = new AbortController();
  state.request = controller;
  const {signal} = controller;
  const status = byId('status');
  const study = byId('study');
  study.hidden = true;
  status.hidden = false;
  status.textContent = 'Consultando o recorte…';
  try {
    const query = scope();
    const passes = visiblePanels();
    syncURL();
    if (state.page === 'defense') {
      const ids = team.value ? [team.value] : state.entities.map((entry) => String(entry.team_id));
      query.set('group', defenseGroup.value);
      const results = await Promise.all(ids.map((id) => {
        const filters = new URLSearchParams(query);
        filters.set('team_id', id);
        return api(state.base + '/defensive-map?' + filters, signal);
      }));
      if (signal.aborted) return;
      drawDefense({results, ids, teamName, teamStyle, playerName, clock,
        awayId:state.awayId});
    } else if (state.page === 'passes' && state.passesView === 'map') {
      const [summary, events] = await Promise.all([
        api(state.base + '/summary?view=passes&' + query, signal),
        loadEvents(query, 'Pass', signal),
      ]);
      if (signal.aborted) return;
      drawPassSummary(summary, teamName, playerName, metricValue);
      drawPassMap({events, outcome:passesOutcome.value, teamStyle, teamName, playerName,
        clock, number, awayId:state.awayId});
    } else if (state.page === 'passes') {
      const id = team.value || passesTeam.value;
      const networkScope = new URLSearchParams(query);
      networkScope.set('team_id', id);
      const [summary, response] = await Promise.all([
        api(state.base + '/summary?view=passes&' + query, signal),
        api(state.base + '/pass-network-windows?' + networkScope, signal),
      ]);
      if (signal.aborted) return;
      const network = selectPassWindow(response.items, passesWindow, state.passWindowKey, player.value);
      state.passWindowKey = passesWindow.value;
      drawPasses({summary, network, id, teamName, teamStyle, playerName, metricValue, clock, signal,
        focusId:player.value,
        loadEvents:() => {
          // A player-scoped network includes incoming connections, whose event actor is the sender.
          const eventScope = new URLSearchParams(networkScope);
          eventScope.delete('player_id');
          return loadEvents(eventScope, 'Pass', signal);
        }});
    } else if (state.page === 'goalkeepers') {
      const [summary, response] = await Promise.all([
        api(state.base + '/summary?view=goalkeepers&' + query, signal),
        api(state.base + '/goalkeeper-map?' + query, signal),
      ]);
      if (signal.aborted) return;
      drawGoalkeepers({summary, pairs:response.items, outcome:goalkeeperResult.value, teamStyle,
        teamName, playerName, clock, metricValue, number, shotOutcomes:outcomes, goalView:state.goalViews.goalkeepers,
        awayId:state.awayId});
    } else if (state.page === 'dribble') {
      const [summary, events] = await Promise.all([
        api(state.base + '/summary?view=dribbles&' + query, signal),
        loadEvents(query, 'Dribble', signal),
      ]);
      if (signal.aborted) return;
      drawDribbles({summary, events, outcome:dribbleResult.value, teamStyle, teamName, playerName,
        clock, metricValue, awayId:state.awayId});
    } else {
      const [summary, events, evolution] = await Promise.all([
        api(state.base + '/summary?view=overview&' + query, signal),
        loadEvents(query, 'Shot', signal),
        api(state.base + '/xg-evolution?' + query, signal),
      ]);
      if (signal.aborted) return;
      state.summary = summary;
      state.shots = events;
      state.evolution = evolution;
      drawMetrics();
      drawEvolution();
      drawShots();
      if (state.page === 'attack' && state.goalViews.attack) {
        byId('overlapping-shots').hidden = true;
        state.shotGroups.clear();
        state.groupMarkers.clear();
        byId('map-note').textContent = drawGoalView({
          container:byId('pitch'), details:byId('attack-goal-details'), events:filteredShots(),
          shotFor:(shot) => shot, teamId:(shot) => shot.external_team_id,
          teamStyle, label:shotLabel, number,
        });
      }
      if (passes) await drawNetwork(signal);
    }
    if (signal.aborted) return;
    syncURL();
    drawMapLegend();
    study.hidden = false;
    status.hidden = true;
    if (state.focusAttack) {
      byId('attack-title').focus();
      state.focusAttack = false;
    }
  } catch (error) {
    if (!signal.aborted) status.textContent = error.message;
  }
}

function download(blob, filename) {
  const target = URL.createObjectURL(blob);
  const link = html('a');
  link.href = target;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(target), 1000);
}

async function exportPlot(button) {
  const panel = button.dataset.export;
  const format = button.dataset.format;
  const source = byId(panel).querySelector('svg');
  if (!source) return;
  const status = byId('export-status');
  status.textContent = '';
  const chart = source.cloneNode(true);
  for (const mark of chart.querySelectorAll('[aria-pressed="true"]')) {
    const ring = mark.querySelector('[data-defense-ring], [data-action-ring]');
    if (ring) {
      ring.setAttribute('visibility', 'visible');
      continue;
    }
    if (mark.matches('[data-pass-event]')) {
      mark.setAttribute('opacity', '1');
      mark.querySelector('line')?.setAttribute('stroke-width', '1.1');
      continue;
    }
    const edge = mark.matches('[data-pass-edge]') ? mark.lastElementChild : null;
    if (edge) {
      edge.setAttribute('stroke-opacity', '1');
      edge.setAttribute('stroke-width', '1.85');
      continue;
    }
    const outline = mark.querySelector('circle') || mark;
    outline.setAttribute('stroke','#1d2b23');
    outline.setAttribute('stroke-width', panel === 'evolution' ? 2 : .75);
  }
  const {width, height} = source.viewBox.baseVal;
  const scale = 1200 / width;
  const goalView = (panel === 'pitch' && state.page === 'attack' && state.goalViews.attack) ||
    (panel === 'goalkeepers-field' && state.goalViews.goalkeepers);
  const wideCaption = panel === 'evolution' || goalView;
  const captionHeight = wideCaption ? 58 : 14;
  const caption = byId(({evolution:'xg-note', 'defense-field':'defense-note', 'dribble-field':'dribble-note', 'goalkeepers-field':'goalkeepers-note', 'passes-field':'passes-note'})[panel] || 'map-note').textContent;
  const title = ({evolution:'Evolução de xG', 'defense-field':'Mapa defensivo', 'dribble-field':'Mapa de dribles', 'goalkeepers-field':byId('goalkeepers-title').textContent, 'passes-field':byId('passes-title').textContent})[panel] || byId('map-title').textContent;
  const selection = [team.selectedOptions[0].textContent, player.selectedOptions[0].textContent,
    period.selectedOptions[0].textContent];
  const resultFilter = ({'dribble-field':dribbleResult, 'goalkeepers-field':goalkeeperResult})[panel];
  if (resultFilter) selection.push(resultFilter.selectedOptions[0].textContent);
  if (panel === 'pitch' && !byId('shot-outcome-field').hidden && shotOutcome.value) {
    selection.push(shotOutcome.selectedOptions[0].textContent);
  }
  if (panel === 'passes-field') {
    if (state.passesView === 'map') selection.push(passesOutcome.selectedOptions[0].textContent);
    else {
      if (!team.value) selection.push(passesTeam.selectedOptions[0].textContent);
      selection.push(passesWindow.selectedOptions[0].textContent);
    }
  }
  const report = graphic('svg', {viewBox: '0 0 '+width+' '+(height + captionHeight),
    width:1200, height:Math.ceil((height + captionHeight) * scale)});
  report.append(graphic('rect',{width:'100%',height:'100%',fill:'#f7f6ef'}));
  const textSize = wideCaption ? 13 : 2.6;
  for (const [index, content] of [title + ' — ' + byId('match-title').textContent, selection.join(' · '), caption].entries()) {
    const label = graphic('text',{x:2,y:textSize * (index + 1) * 1.18, fill:'#1d2b23',
      'font-size':textSize,'font-family':'sans-serif'});
    label.textContent = content;
    const maxLength = Math.floor(width / (textSize * .52));
    if (content.length > maxLength) label.setAttribute('textLength', width - 4);
    report.append(label);
  }
  chart.setAttribute('y', captionHeight);
  chart.setAttribute('width', width);
  chart.setAttribute('height', height);
  report.append(chart);
  const blob = new Blob([new XMLSerializer().serializeToString(report)], {type:'image/svg+xml'});
  const filename = (goalView ? 'vista-do-gol-' + (panel === 'pitch' ? 'ataque' : 'goleiros') : panel === 'passes-field' ? (state.passesView === 'network' ? 'rede-de-passes' : 'mapa-de-passes') : panel === 'goalkeepers-field' ? 'mapa-de-goleiros' : panel === 'dribble-field' ? 'mapa-de-dribles' : panel === 'defense-field' ? 'mapa-defensivo' : panel === 'evolution' ? 'evolucao-xg' : mapKind.value === 'network' && state.page === 'overview' ?
    'rede-de-passes' : 'finalizacoes') + '.' + format;
  if (format === 'svg') { download(blob, filename); return; }
  const target = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = target;
    await image.decode();
    const canvas = html('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    const encoded = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!encoded) throw new Error('Imagem indisponível.');
    download(encoded, filename);
  } catch {
    status.textContent = 'Falha ao gerar o PNG. Tente exportar em SVG.';
  } finally {
    URL.revokeObjectURL(target);
  }
}

for (const button of document.querySelectorAll('[data-export]')) {
  button.addEventListener('click', () => exportPlot(button));
}

function openPage(page, metric = null) {
  state.page = page;
  state.metric = metric;
  state.focusAttack = page === 'attack';
  if (state.players) refreshPlayers(player.value);
  render();
}

for (const button of document.querySelectorAll('[data-page]')) {
  button.addEventListener('click', () => openPage(button.dataset.page));
}
team.addEventListener('change', () => {refreshPlayers(player.value); state.selected = null; render();});
player.addEventListener('change', () => {
  if (player.value) {team.value = state.players.get(player.value).team; refreshPlayers(player.value);}
  state.selected = null;
  render();
});
period.addEventListener('change', () => {state.selected = null; render();});
mapKind.addEventListener('change', render);
shotOutcome.addEventListener('change', () => {state.selected = null; render();});
networkTeam.addEventListener('change', render);
passesTeam.addEventListener('change', render);
for (const picker of [passesWindow, overviewWindow]) {
  picker.addEventListener('change', () => {
    state.passWindowKey = picker.value;
    render();
  });
}
passesOutcome.addEventListener('change', render);
for (const button of document.querySelectorAll('[data-passes-view]')) {
  button.addEventListener('click', () => {
    if (state.passesView === button.dataset.passesView) return;
    state.passesView = button.dataset.passesView;
    render();
  });
}
for (const button of document.querySelectorAll('[data-goal-view]')) {
  button.addEventListener('click', () => {
    state.goalViews[state.page] = button.dataset.goalView === 'goal';
    render();
  });
}
defenseGroup.addEventListener('change', render);
dribbleResult.addEventListener('change', render);
goalkeeperResult.addEventListener('change', render);
palette.addEventListener('change', () => {
  savePalette(palette.value);
  render();
});

async function initialize() {
  const explicit = url.searchParams.get('match');
  const season = url.searchParams.get('temporada');
  const search = new URLSearchParams({preferred:'true', limit:'1'});
  if (season) search.set('season_id', season);
  const match = explicit ? await api('/api/v1/matches/' + encodeURIComponent(explicit)) :
    (await api('/api/v1/matches?' + search)).items[0];
  if (!match) throw new Error('Nenhuma partida cadastrada no banco local.');
  state.match = match;
  byId('teams-link').href = 'equipes.html?' + new URLSearchParams({
    temporada:match.season_id, match:match.id,
  });
  const base = '/api/v1/matches/' + encodeURIComponent(match.id) + '/analysis';
  const score = match.home_score == null || match.away_score == null ? '×' :
    match.home_score + '–' + match.away_score;
  byId('match-meta').textContent = [
    match.competition_name + ' · ' + match.season_name,
    ...(match.stage ? [matchStageLabel(match.stage)] : []),
    formatMatchDate(match.match_date),
  ].join(' · ');
  loadMatchPicker({api, match}).then(() => {
    if (url.searchParams.has('escolher')) byId('match-picker').open = true;
  }).catch(() => {
    const warning = byId('match-picker-error');
    warning.textContent = 'O seletor de partidas está indisponível.';
    warning.hidden = false;
  });
  state.homeId = match.home_statsbomb_team_id;
  state.awayId = match.away_statsbomb_team_id;
  const homeName = match.home_team_display_name || match.home_team_name;
  const awayName = match.away_team_display_name || match.away_team_name;
  state.badges = new Map([
    [state.homeId, {name:homeName, url:match.home_badge_url}],
    [state.awayId, {name:awayName, url:match.away_badge_url}],
  ]);
  byId('match-title').replaceChildren(teamIdentity(state.homeId, homeName), ' ',
    html('strong', score), ' ', teamIdentity(state.awayId, awayName));
  if (match.shootout) {
    const caption = byId('shootout');
    caption.textContent = 'Disputa de pênaltis · ' + homeName + ' ' +
      match.shootout.home + '–' + match.shootout.away + ' ' + awayName;
    caption.hidden = false;
  }

  const summary = await api(base + '/context');
  const entitiesById = new Map(summary.entities.map((entry) => [String(entry.team_id), entry]));
  const home = entitiesById.get(state.homeId);
  const away = entitiesById.get(state.awayId);
  if (!home || !away || state.homeId === state.awayId) {
    throw new Error('Os IDs das equipes do cadastro não correspondem ao elenco da partida.');
  }
  state.entities = [home, away];
  const entries = state.entities.map((entry) => [String(entry.team_id), teamName(String(entry.team_id))]);
  state.players = new Map(state.entities.flatMap((entry) => entry.lineup.map((p) =>
    [String(p.player_id), {...p, team:String(entry.team_id)}])));
  state.goalkeepers = new Set(summary.goalkeeper_player_ids);
  const selectedPlayer = url.searchParams.get('player_id');
  const selectedTeam = state.players.get(selectedPlayer)?.team || url.searchParams.get('team_id');
  options(team, 'Ambas', entries, selectedTeam);
  options(networkTeam, null, entries);
  options(passesTeam, null, entries, url.searchParams.get('rede_equipe'));
  refreshPlayers(selectedPlayer);
  const periods = ['','1º tempo','2º tempo','1º tempo da prorrogação','2º tempo da prorrogação'];
  options(period, 'Jogo completo', summary.source.available_periods.map((p) => [String(p),periods[p]]),
    url.searchParams.get('period'));
  const selectedAction = url.searchParams.get('acao');
  if ([...defenseGroup.options].some((option) => option.value === selectedAction)) {
    defenseGroup.value = selectedAction;
  }
  const selectedResult = url.searchParams.get('resultado');
  options(shotOutcome, 'Todos os desfechos', Object.entries(outcomes));
  const resultFilter = ({passes:passesOutcome, goalkeepers:goalkeeperResult, dribble:dribbleResult})[state.page] ||
    shotOutcome;
  if ([...resultFilter.options].some((option) => option.value === selectedResult)) {
    resultFilter.value = selectedResult;
  }
  if (url.searchParams.get('mapa') === 'passes') mapKind.value = 'network';
  state.base = base;
  for (const select of [team, player, period]) select.disabled = false;
  await render();
}

initialize().catch((error) => {byId('status').textContent = error.message;});
