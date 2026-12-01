import {graphic, graphicControl, html, pitch} from './field.js';
import {mapCircle, mixedOutline} from './palettes.js';

const labels = {
  'Ball Recovery': 'Recuperação', Interception: 'Interceptação', Duel: 'Duelo',
  Pressure: 'Pressão', 'Dribbled Past': 'Driblado', Block: 'Bloqueio',
  Clearance: 'Corte', 'Foul Committed': 'Falta cometida', 'Foul Won': 'Falta sofrida',
  Pass: 'Passe em disputa aérea', Shot: 'Chute em disputa aérea',
  Miscontrol: 'Domínio em disputa aérea',
};
const actionName = (type) => labels[type] || type;

function drawSummary(maps, teamName) {
  const table = document.getElementById('defense-summary');
  const types = [...new Set(maps.flatMap(({value}) => Object.keys(value?.candidate_counts_by_type || {})))];
  types.sort((a, b) => actionName(a).localeCompare(actionName(b), 'pt-BR'));
  const head = html('thead');
  const headings = html('tr');
  for (const label of ['Ação', ...maps.map(({id}) => teamName(id))]) {
    const cell = html('th', label);
    cell.scope = 'col';
    headings.append(cell);
  }
  head.append(headings);
  const body = html('tbody');
  for (const [label, quantity] of [
    ['Total de ações', (map) => map.candidate_event_ids.length],
    ['Com coordenadas', (map) => map.points.length],
    ...types.map((type) => [actionName(type), (map) => map.candidate_counts_by_type[type] || 0]),
  ]) {
    const row = html('tr');
    const heading = html('th', label);
    heading.scope = 'row';
    row.append(heading, ...maps.map(({value}) => html('td', value ? String(quantity(value)) : '—')));
    body.append(row);
  }
  table.replaceChildren(head, body);
}

export function drawDefense({results, ids, awayId, teamName, teamStyle, playerName, clock}) {
  const maps = results.map((result, index) => ({id:ids[index], value:result.data?.value}));
  const groups = [];
  const field = pitch();
  const detail = document.getElementById('defense-events');
  const list = detail.querySelector('ul');
  detail.hidden = true;
  list.replaceChildren();

  // Group points within one marker diameter after both teams are oriented on the same field.
  const markerDiameter = 3.8;
  for (const {id, value} of maps) {
    for (const event of value?.points || []) {
      const {x, y} = event.start_location;
      const cx = id === awayId ? 120 - x : x;
      const cy = id === awayId ? 80 - y : y;
      let nearest = null;
      let distance = markerDiameter;
      for (const group of groups) {
        const separation = Math.hypot(cx - group.cx, cy - group.cy);
        if (separation < distance) {
          nearest = group;
          distance = separation;
        }
      }
      if (nearest) nearest.events.push({id, event});
      else groups.push({cx, cy, events:[{id, event}]});
    }
  }

  const markers = [];
  for (const {cx, cy, events} of groups) {
    const count = events.length;
    const combined = new Set(events.map(({id}) => id)).size > 1;
    const style = teamStyle(combined ? null : events[0].id);
    const radius = count > 1 ? 1.65 : 1.35;
    const point = {cx, cy, r:radius};
    const circle = mapCircle(style, point);
    const ring = graphic('circle', {cx, cy, r:radius + .90, fill:'none', stroke:style.color,
      'stroke-width':.78, 'data-defense-ring':'', visibility:'hidden', 'pointer-events':'none'});
    const mark = graphic('g', {'data-defense-point':'', 'aria-controls':'defense-events',
      'aria-pressed':'false'});
    const label = ({id, event}) => [clock(event), teamName(id),
      playerName(event.external_player_id), actionName(event.event_type)].join(' · ');
    graphicControl(mark, count === 1 ? label(events[0]) : count + ' ações próximas');
    mark.append(circle, ring);
    if (style.double) mark.append(mixedOutline(point));
    if (count > 1) {
      const countLabel = graphic('text', {x:cx, y:cy + .66, fill:style.hollow ? style.color : '#fff', 'font-size':1.95,
        'font-family':'system-ui', 'font-weight':'700', 'text-anchor':'middle', 'pointer-events':'none'});
      countLabel.textContent = count;
      mark.append(countLabel);
    }
    mark.addEventListener('click', () => {
      for (const item of markers) item.setAttribute('aria-pressed', String(item === mark));
      const ordered = [...events].sort((a,b) => a.event.source_index - b.event.source_index);
      detail.querySelector('h3').textContent = count === 1 ? 'Ação selecionada' : count + ' ações selecionadas';
      list.replaceChildren(...ordered.map((entry) => html('li', label(entry))));
      detail.hidden = false;
    });
    markers.push(mark);
    field.append(mark);
  }

  document.getElementById('defense-field').replaceChildren(field);
  document.getElementById('defense-note').textContent = maps.map(({id, value}) => {
    if (!value) return teamName(id) + ': recorte indisponível';
    const missing = value.location_issues.length;
    const direction = id === awayId ? 'Ataca à Esquerda |<<|' : 'Ataca à Direita |>>|';
    return teamName(id) + ': ' + direction + (missing ? ', ' + missing + ' com localização em revisão' : '');
  }).join(' · ') + (groups.some(({events}) => events.length > 1) ? ' · Números agrupam ações próximas' : '');
  drawSummary(maps, teamName);
}
