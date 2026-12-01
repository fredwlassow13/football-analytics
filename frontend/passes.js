import {drawActionSummary} from './action-map.js';
import {graphic, graphicControl, html, pitch} from './field.js';
import {mapCircle} from './palettes.js';

const metrics = [
  ['passes.attempted','Tentados'],
  ['passes.completed','Completos'],
  ['passes.not_completed','Não completados'],
  ['passes.unknown','Resultado desconhecido'],
  ['passes.completion_pct','Aproveitamento'],
];
const outcomes = {complete:'Completo', incomplete:'Incompleto', out:'Para fora',
  offside:'Impedimento', injury_clearance:'Bola para fora por atendimento',
  unknown:'Resultado desconhecido'};

function connectionLabel(edge, playerName) {
  const count = edge.external_event_ids.length;
  return playerName(edge.external_sender_player_id) + ' → ' +
    playerName(edge.external_recipient_player_id) + ' · ' + count + (count === 1 ? ' passe' : ' passes');
}

function networkNodes(network) {
  return new Map(network?.nodes.map((node) => [node.external_player_id, node]));
}

function edgeEndpoints(edge, nodes) {
  const a = nodes.get(edge.external_sender_player_id);
  const b = nodes.get(edge.external_recipient_player_id);
  if (!a || !b) return null;
  return {a, b, distance:Math.hypot(b.mean_x - a.mean_x, b.mean_y - a.mean_y)};
}

function describeWindow(item) {
  const {lineup, connections} = item;
  const nodes = networkNodes(item);
  const positions = connections.map((edge) => edgeEndpoints(edge, nodes));
  const attempts = item.nodes.reduce((total, node) => total + node.external_event_ids.length, 0);
  const completed = connections.reduce((total, edge) => total + edge.external_event_ids.length, 0);
  const drawable = positions.filter((edge) => edge && edge.distance >= 2).length;
  let status = 'Rede disponível';
  if (lineup.window.start_elapsed_ms === lineup.window.end_elapsed_ms) status = 'Duração zero';
  else if (!attempts) status = 'Sem passes';
  else if (!completed) status = 'Sem passes completos';
  else if (!positions.some(Boolean)) status = 'Conexões sem posição';
  else if (!drawable) status = 'Posições sobrepostas';
  else if (drawable < connections.length || nodes.size < lineup.players.length) status = 'Posições parciais';
  return {status, attempts, completed, drawable};
}

export function buildPassNetwork(result, style, playerName, {arrowId = 'network-direction', onSelect, focusId} = {}) {
  const svg = pitch();
  const shade = style.color;
  const nodes = networkNodes(result.data);
  const defs = graphic('defs', {});
  const arrow = graphic('marker',{id:arrowId,viewBox:'0 0 5 5',refX:4,refY:2.5,
    markerWidth:1.8,markerHeight:1.8,markerUnits:'userSpaceOnUse',orient:'auto'});
  arrow.append(graphic('path',{d:'M0 0L5 2.5L0 5Z',fill:shade}));
  defs.append(arrow);
  svg.append(defs);
  for (const [index, edge] of (result.data?.connections || []).entries()) {
    const endpoints = edgeEndpoints(edge, nodes);
    if (!endpoints || endpoints.distance < 2) continue;
    const {a, b, distance} = endpoints;
    const end = 1 - Math.min(.45, 1.8 / distance);
    const incident = !focusId || [edge.external_sender_player_id, edge.external_recipient_player_id].includes(focusId);
    const line = graphic('line', {x1:a.mean_x,y1:a.mean_y,
      x2:a.mean_x + (b.mean_x - a.mean_x) * end,y2:a.mean_y + (b.mean_y - a.mean_y) * end,
      stroke:shade,'stroke-width':Math.min(1.8, .22 + edge.external_event_ids.length / 18),
      'stroke-opacity':incident ? .62 : .19,'marker-end':'url(#' + arrowId + ')',
      'stroke-dasharray':style.hollow ? '2 1' : 'none'});
    const label = connectionLabel(edge, playerName);
    if (!onSelect) {
      const name = graphic('title', {});
      name.textContent = label;
      line.append(name);
      svg.append(line);
      continue;
    }
    const hit = line.cloneNode(false);
    hit.setAttribute('stroke', 'transparent');
    hit.setAttribute('stroke-width', '3');
    hit.removeAttribute('marker-end');
    hit.removeAttribute('stroke-dasharray');
    const control = graphic('g', {'data-pass-edge':index, 'aria-pressed':'false'});
    graphicControl(control, label);
    control.append(hit, line);
    control.addEventListener('click', () => onSelect(index));
    svg.append(control);
  }
  for (const [id, node] of nodes) {
    const marker = mapCircle(style, {cx:node.mean_x,cy:node.mean_y,r:1.5}, {border:.3});
    const name = graphic('title', {});
    if (focusId && focusId !== id) marker.setAttribute('opacity','.45');
    name.textContent = playerName(id);
    marker.append(name);
    svg.append(marker);
  }
  return svg;
}

export function selectPassWindow(items, picker, key, focusId) {
  const windowKey = (item) => {
    const window = item.lineup.window;
    return window.period + '-' + window.number_in_period;
  };
  const periodStarts = new Map();
  const time = (ms) => {
    const seconds = Math.floor(ms / 1000);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  };
  const periods = ['', '1º tempo', '2º tempo', '1º tempo da prorrogação', '2º tempo da prorrogação'];
  const descriptions = new Map(items.map((item) => [item, describeWindow(item)]));
  const entries = items.map((item) => {
    const {window} = item.lineup;
    if (!periodStarts.has(window.period)) periodStarts.set(window.period, window.start_elapsed_ms);
    const origin = periodStarts.get(window.period);
    const range = time(window.start_elapsed_ms - origin) + '–' + time(window.end_elapsed_ms - origin);
    return new Option(periods[window.period] + ' · Trecho ' + window.number_in_period + ' · ' + range + ' · ' + descriptions.get(item).status, windowKey(item));
  });
  picker.replaceChildren(...(entries.length ? entries : [new Option('Sem trechos disponíveis', '')]));
  picker.disabled = !entries.length;
  const withPlayer = (item) => !focusId || item.lineup.players.some((player) => player.external_player_id === focusId);
  const current = items.find((item) => windowKey(item) === key) ||
    items.find((item) => descriptions.get(item).drawable && withPlayer(item)) ||
    items.find((item) => descriptions.get(item).drawable) ||
    items.find((item) => item.nodes.length && withPlayer(item)) ||
    items.find((item) => item.nodes.length) || items[0];
  if (!current) return {data:null, status:'unavailable'};
  picker.value = windowKey(current);
  return {data:current, label:picker.selectedOptions[0].textContent, info:descriptions.get(current)};
}

export function passNetworkNote(result, name, focusId) {
  if (!result.data) return 'Rede indisponível para o recorte.';
  const {lineup, nodes, connections} = result.data;
  const {attempts, completed, drawable} = result.info;
  const parts = [name, result.label, lineup.players.length + ' jogadores na escalação do trecho',
    attempts + (attempts === 1 ? ' tentativa' : ' tentativas') + ', ' + completed + (completed === 1 ? ' completo' : ' completos'),
    drawable + ' de ' + connections.length + ' conexões no mapa'];
  if (focusId && !lineup.players.some((player) => player.external_player_id === focusId)) {
    parts.push('Jogador selecionado fora da escalação deste trecho');
  }
  const missing = lineup.players.length - nodes.length;
  if (missing) parts.push(missing + ' sem posição média de passe registrada');
  if (drawable) parts.push('Espessura indica volume de passes completos');
  return parts.join(' · ');
}

export function drawPassSummary(summary, teamName, playerName, metricValue) {
  drawActionSummary('passes', summary, metrics,
    (row) => row.player_id ? playerName(row.player_id) : teamName(row.team_id), metricValue);
}

export function drawPassMap({events, outcome, teamStyle, teamName, playerName, clock, awayId, number}) {
  const picker = document.getElementById('passes-connection');
  const details = document.getElementById('passes-events');
  const list = details.querySelector('ul');
  const note = document.getElementById('passes-detail-note');
  const field = pitch();
  const defs = graphic('defs', {});
  field.append(defs);
  const arrows = new Map();
  const markers = new Map();
  const passes = new Map();
  let noOrigin = 0;
  let noDestination = 0;
  const validPoint = (point) => point != null && point.x >= 0 && point.x <= 120 && point.y >= 0 && point.y <= 80;
  const orient = (point, away) => validPoint(point) ?
    {x:away ? 120 - point.x : point.x, y:away ? 80 - point.y : point.y} : null;
  const coords = (point) => point ? number.format(point.x) + ', ' + number.format(point.y) : 'não disponível';
  const passLabel = (event, result) => [clock(event), playerName(event.external_player_id),
    outcomes[result]].join(' · ');

  function select(id) {
    picker.value = id;
    for (const [eventId, mark] of markers) {
      mark.setAttribute('aria-pressed', String(id === eventId));
      if (id === eventId) field.append(mark);
    }
    const entry = passes.get(id);
    details.hidden = !entry;
    if (!entry) return;
    const {event, result, start, end} = entry;
    details.querySelector('h3').textContent = passLabel(event, result);
    note.textContent = teamName(event.external_team_id);
    list.replaceChildren(...[
      'Destinatário: ' + (event.pass_details?.external_recipient_player_id ?
        playerName(event.pass_details.external_recipient_player_id) : 'não identificado'),
      'Origem no mapa (x, y): ' + coords(start),
      'Destino no mapa (x, y): ' + coords(end),
    ].map((label) => html('li', label)));
  }

  for (const event of events) {
    const result = event.pass_details?.outcome || 'unknown';
    const incomplete = !['unknown','complete'].includes(result);
    if (outcome && !(outcome === result || (outcome === 'not_completed' && incomplete))) continue;
    const id = event.external_event_id;
    const teamId = event.external_team_id;
    const away = teamId === awayId;
    const start = orient(event.start_location, away);
    const end = orient(event.end_location, away);
    passes.set(id, {event, result, start, end});
    if (!start) {
      noOrigin += 1;
      continue;
    }
    const style = teamStyle(teamId);
    const arrowColor = style.hollow ? '#5b6169' : style.color;
    if (!arrows.has(teamId)) {
      const arrowId = 'pass-arrow-' + arrows.size;
      const marker = graphic('marker',{id:arrowId,viewBox:'0 0 5 5',refX:4.5,refY:2.5,
        markerWidth:1.4,markerHeight:1.4,markerUnits:'userSpaceOnUse',orient:'auto'});
      marker.append(graphic('path',{d:'M0 0L5 2.5L0 5Z',fill:arrowColor}));
      defs.append(marker);
      arrows.set(teamId, arrowId);
    }
    const mark = graphic('g', {'data-pass-event':id,'aria-pressed':'false',opacity:.66});
    const title = graphic('title', {});
    title.textContent = passLabel(event, result);
    mark.append(title);
    if (end) {
      mark.append(graphic('line',{x1:start.x,y1:start.y,x2:end.x,y2:end.y,
        stroke:style.color,'stroke-width':.33,'marker-end':'url(#'+arrows.get(teamId)+')',
        'stroke-linecap':result === 'unknown' ? 'round' : 'butt',
        'stroke-dasharray':result === 'unknown' ? '0 1.05' : incomplete ? '2.8 1.2' : 'none'}));
    } else noDestination += 1;
    mark.append(mapCircle(style, {cx:start.x,cy:start.y,r:.53},{border:.14}));
    mark.addEventListener('click', () => select(id));
    markers.set(id, mark);
    field.append(mark);
  }

  picker.replaceChildren(new Option('Escolher passe', ''), ...[...passes].map(([id, {event,result}]) =>
    new Option(passLabel(event,result), id)));
  picker.disabled = !passes.size;
  picker.onchange = () => select(picker.value);
  details.hidden = true;
  list.replaceChildren();
  document.getElementById('passes-field').replaceChildren(field);
  const notes = [markers.size + ' de ' + passes.size + ' passes no mapa'];
  if (noOrigin) notes.push(noOrigin + ' sem origem válida');
  if (noDestination) notes.push(noDestination + ' exibidos só pela origem');
  if (markers.size) notes.push('Linha contínua: completo · Traços longos: não completado · Pontos redondos: desconhecido');
  document.getElementById('passes-note').textContent = notes.join(' · ');
}

export function drawPasses({summary, network, id, teamName, teamStyle, playerName, metricValue, clock,
  loadEvents, signal, focusId}) {
  const connections = network.data?.connections || [];
  const picker = document.getElementById('passes-connection');
  const details = document.getElementById('passes-events');
  const note = document.getElementById('passes-detail-note');
  const list = details.querySelector('ul');
  picker.replaceChildren(new Option('Escolher conexão', ''), ...connections
    .map((edge, index) => ({edge,index}))
    .sort((a,b) => b.edge.external_event_ids.length - a.edge.external_event_ids.length)
    .map(({edge,index}) => new Option(connectionLabel(edge, playerName), index)));
  picker.disabled = !connections.length;
  details.hidden = true;
  list.replaceChildren();
  let pendingEvents;
  let active = 0;
  const field = document.getElementById('passes-field');

  async function select(index) {
    const request = ++active;
    const selected = connections[index];
    picker.value = index;
    for (const edge of field.querySelectorAll('[data-pass-edge]')) {
      edge.setAttribute('aria-pressed', String(edge.dataset.passEdge === String(index)));
    }
    details.hidden = !selected;
    list.replaceChildren();
    if (!selected) return;
    details.querySelector('h3').textContent = connectionLabel(selected, playerName);
    note.textContent = 'Consultando os passes da conexão…';
    try {
      pendingEvents ||= loadEvents().catch((error) => {pendingEvents = null; throw error;});
      const events = await pendingEvents;
      if (signal.aborted || request !== active) return;
      const ids = new Set(selected.external_event_ids);
      const found = events.filter((event) => ids.has(event.external_event_id));
      note.textContent = found.length === ids.size ? '' : (ids.size - found.length) +
        ' passe(s) sem detalhe disponível no recorte.';
      list.replaceChildren(...found.map((event) => {
        const pass = event.pass_details;
        return html('li', [clock(event), playerName(event.external_player_id),
          'Destino: ' + playerName(pass?.external_recipient_player_id),
          outcomes[pass?.outcome] || 'Resultado desconhecido'].join(' · '));
      }));
    } catch (error) {
      if (!signal.aborted && request === active) note.textContent = error.message;
    }
  }

  picker.onchange = () => select(picker.value);
  field.replaceChildren(buildPassNetwork(network, teamStyle(id), playerName,
    {arrowId:'passes-direction', onSelect:select, focusId}));
  document.getElementById('passes-note').textContent = passNetworkNote(network, teamName(id), focusId) +
    (connections.length ? ' · Selecione uma conexão para ver os lances.' : '');
  const roster = document.getElementById('passes-roster');
  roster.hidden = !network.data;
  const listRoster = roster.querySelector('ul');
  const positioned = new Set(network.data?.nodes.map((node) => node.external_player_id) || []);
  listRoster.replaceChildren(...(network.data?.lineup.players || []).map((player) => {
    const id = player.external_player_id;
    return html('li', playerName(id) + (positioned.has(id) ? '' : ' · sem posição média'));
  }));
  drawPassSummary(summary, teamName, playerName, metricValue);
}
