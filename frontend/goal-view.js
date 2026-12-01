import {graphic, graphicControl, html} from './field.js';
import {mapCircle, mixedOutline} from './palettes.js';

function text(x, y, label, attrs = {}) {
  const element = graphic('text', {x,y,fill:'#1d2b23','font-size':14,
    'font-family':'system-ui',...attrs});
  element.textContent = label;
  return element;
}

export function drawGoalView({container, details, events, shotFor, teamId, teamStyle, label, number}) {
  const located = events.filter((event) => {
    const point = shotFor(event).end_location;
    return point && [point.x, point.y, point.z].every(Number.isFinite);
  });
  const uncertainGoal = (event) => {
    const shot = shotFor(event);
    const point = shot.end_location;
    return shot.shot?.outcome === 'goal' &&
      (!point || point.x !== 120 || !Number.isFinite(point.z) ||
        point.y < 36 || point.y > 44 || point.z < 0 || point.z > 2.67);
  };
  const uncertainGoals = events.filter(uncertainGoal).length;
  const positions = located.map((event) => shotFor(event).end_location);
  const minY = Math.min(35, ...positions.map((point) => point.y - .45));
  const maxY = Math.max(45, ...positions.map((point) => point.y + .45));
  const minZ = Math.min(-.15, ...positions.map((point) => point.z - .2));
  const maxZ = Math.max(3.2, ...positions.map((point) => point.z + .35));
  const field = graphic('svg', {viewBox:'0 0 560 440', role:'group',
    'aria-label':'Vista frontal do gol, posição lateral Y e altura Z'});
  const xmin = 44;
  const xmax = 526;
  const scale = Math.min((xmax - xmin) / (maxY - minY), 135 / (maxZ - minZ));
  const left = (xmin + xmax - (maxY - minY) * scale) / 2;
  const x = (y) => left + (y - minY) * scale;
  const list = details.querySelector('ul');
  const markers = [];
  details.hidden = true;
  list.replaceChildren();

  for (const [panel, atGoal] of [true, false].entries()) {
    const top = 15 + panel * 215;
    const y = (z) => top + 168 - (z - minZ) * scale;
    const selection = located.filter((event) => (shotFor(event).end_location.x === 120) === atGoal);
    const title = atGoal ? 'Na linha do gol (X = 120)' : 'Fora do plano da linha do gol (X ≠ 120)';
    field.append(graphic('rect',{x:16,y:top,width:528,height:205,fill:'#e3ede1'}),
      text(28,top + 23,title + ' · ' + selection.length),
      graphic('line',{x1:xmin,y1:y(0),x2:xmax,y2:y(0),stroke:'#748c7b'}),
      graphic('path',{d:'M'+x(36)+' '+y(0)+' V'+y(2.67)+' H'+x(44)+' V'+y(0),
        fill:'none',stroke:'#495d50','stroke-width':2}),
      text(28,y(2.67),'Z',{'font-weight':'600'}),
      text((xmin+xmax)/2,top+192,'Y · posição lateral',{'text-anchor':'middle'}));
    const points = new Map();
    for (const event of selection) {
      const point = shotFor(event).end_location;
      const key = point.y + ',' + point.z;
      if (!points.has(key)) points.set(key, []);
      points.get(key).push(event);
    }
    for (const group of points.values()) {
      const first = group[0];
      const point = shotFor(first).end_location;
      const mixed = group.some((event) => teamId(event) !== teamId(first));
      const style = teamStyle(mixed ? null : teamId(first));
      const circle = {cx:x(point.y),cy:y(point.z),r:group.length > 1 ? 8 : 6};
      const mark = graphic('g', {'data-goal-point':'','aria-pressed':'false'});
      graphicControl(mark, group.length === 1 ? label(first) : group.length + ' chutes nesta posição Y/Z');
      mark.append(mapCircle(style,circle,{border:1}));
      if (style.double) mark.append(mixedOutline(circle,2));
      if (group.length > 1) {
        mark.append(text(circle.cx,circle.cy + 3.5,String(group.length), {
          fill:style.hollow ? style.color : '#fff','font-size':10,'font-weight':'700',
          'text-anchor':'middle','pointer-events':'none'}));
      }
      mark.addEventListener('click', () => {
        for (const node of markers) node.setAttribute('aria-pressed', String(node === mark));
        list.replaceChildren(...group.map((event) => {
          const p = shotFor(event).end_location;
          const coverage = uncertainGoal(event) ?
            ' · Gol registrado · ponto de cruzamento da linha indisponível' : '';
          return html('li',label(event) + ' · X ' + number.format(p.x) +
            ' · Y ' + number.format(p.y) + ' · Z ' + number.format(p.z) + coverage);
        }));
        details.hidden = false;
      });
      markers.push(mark);
      field.append(mark);
    }
  }
  container.replaceChildren(field);
  const missing = events.length - located.length;
  return [located.length + ' de ' + events.length + ' chutes com altura registrada',
    missing ? missing + ' sem coordenadas finais completas' : '',
    uncertainGoals ? uncertainGoals + (uncertainGoals === 1 ?
      ' gol sem ponto de cruzamento verificável' : ' gols sem ponto de cruzamento verificável') : '',
    'O painel fora do plano projeta Y e Z, sem presumir passagem pela linha'].filter(Boolean).join(' · ');
}
