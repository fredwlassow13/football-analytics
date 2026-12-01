import {graphic, graphicControl, html, pitch} from './field.js';
import {mapCircle, mixedOutline} from './palettes.js';

export function drawActionSummary(kind, summary, metrics, name, metricValue) {
  const table = document.getElementById(kind + '-summary');
  const head = html('thead');
  const heading = html('tr');
  for (const title of ['Indicador', ...summary.rows.map(name)]) {
    const cell = html('th', title);
    cell.scope = 'col';
    heading.append(cell);
  }
  head.append(heading);
  const body = html('tbody');
  for (const [id, label] of metrics) {
    const row = html('tr');
    const title = html('th', label);
    title.scope = 'row';
    row.append(title, ...summary.rows.map((item) => html('td', metricValue(item, id))));
    body.append(row);
  }
  table.replaceChildren(head, body);
}

function groupPoints(events, position) {
  const points = [];
  let missing = 0;
  for (const event of events) {
    const pos = position(event);
    if (!pos || pos.x < 0 || pos.x > 120 || pos.y < 0 || pos.y > 80) {
      missing += 1;
      continue;
    }
    const {x:cx, y:cy} = pos;
    let nearest = null;
    let distance = 4;
    for (const candidate of points) {
      const separation = Math.hypot(cx - candidate.cx, cy - candidate.cy);
      if (separation < distance) {
        nearest = candidate;
        distance = separation;
      }
    }
    if (nearest) nearest.events.push(event);
    else points.push({cx, cy, events:[event]});
  }
  return {points, missing};
}

export function orientPoint(point, away) {
  if (!point || !away) return point;
  return {x:120 - point.x, y:80 - point.y};
}

export function drawActionMap({kind, events, teamStyle, teamId, position, label, symbolFor}) {
  const {points, missing} = groupPoints(events, position);
  const field = pitch();
  const detail = document.getElementById(kind + '-events');
  const list = detail.querySelector('ul');
  list.replaceChildren();
  detail.hidden = true;
  const markers = [];

  for (const {cx, cy, events:group} of points) {
    const sameTeam = group.every((event) => teamId(event) === teamId(group[0]));
    const style = teamStyle(sameTeam ? teamId(group[0]) : null);
    const point = {cx, cy, r:1.8};
    const mark = graphic('g', {['data-' + kind + '-point']:'', 'aria-controls':kind + '-events',
      'aria-pressed':'false'});
    graphicControl(mark, group.length === 1 ? label(group[0]) : group.length + ' eventos próximos');
    mark.append(mapCircle(style, point));
    if (style.double) mark.append(mixedOutline(point));
    mark.append(graphic('circle', {cx, cy, r:point.r + .9, fill:'none', stroke:style.color,
      'stroke-width':.78, 'data-action-ring':'', visibility:'hidden', 'pointer-events':'none'}));
    const symbol = graphic('text', {x:cx, y:cy + .72, fill:style.hollow ? style.color : '#fff',
      'font-size':2, 'font-family':'system-ui', 'font-weight':'700',
      'text-anchor':'middle', 'pointer-events':'none'});
    symbol.textContent = group.length > 1 ? group.length :
      symbolFor(group[0]);
    mark.append(symbol);
    mark.addEventListener('click', () => {
      for (const item of markers) item.setAttribute('aria-pressed', String(item === mark));
      list.replaceChildren(...group.map((event) => html('li', label(event))));
      detail.hidden = false;
    });
    markers.push(mark);
    field.append(mark);
  }

  document.getElementById(kind + '-field').replaceChildren(field);
  return {located:events.length - missing, missing, grouped:points.some((point) => point.events.length > 1)};
}
