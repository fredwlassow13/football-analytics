import {graphic, html} from './field.js';
import {formatMatchDate} from './match-picker.js';

const byId = (id) => document.getElementById(id);
const edition = byId('edition');
const team = byId('ranking-team');
const rate = byId('rate');
const order = byId('order');
const status = byId('ranking-status');
const current = new URL(location.href);
const match = current.searchParams.get('match');
if (match) byId('back-to-match').href = './?match=' + encodeURIComponent(match);
const number = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2});
const studies = {
  dribbles: {
    title:'Ranking de dribles', subject:'dribles', page:'drible',
    plots:[[
      {key:'attempted',label:'Tentados',color:'#174d9a'},
      {key:'completed',label:'Completos',color:'#a13e0a'},
    ]],
  },
  attack: {
    title:'Ranking de ataque', subject:'ataque', page:'ataque',
    plots:[[
      {key:'shots',label:'Finalizações',color:'#174d9a'},
      {key:'on_target',label:'Chutes no alvo',color:'#a13e0a'},
    ],[
      {key:'xg',label:'xG',color:'#006964'},
    ]],
  },
};
let study = current.searchParams.get('analise') === 'ataque' ? 'attack' : 'dribbles';
const generalOrders = [...order.options].filter((option) =>
  !option.value.startsWith('attempted:') && !option.value.startsWith('completed:'));
let data;
let request;

async function api(path, signal) {
  const response = await fetch(path,{signal});
  if (!response.ok) throw new Error('Não foi possível consultar o ranking (HTTP ' + response.status + ').');
  return response.json();
}

function scaled(count, games, elapsed) {
  if (!games) return null;
  return rate.value === '90' ? count * 5_400_000 / elapsed : count / games;
}

function valueText(value) {
  return value === null ? '—' : number.format(value);
}

function drawTable(table, headers, rows) {
  const head = html('thead');
  const headings = html('tr');
  for (const label of headers) {
    const cell = html('th');
    cell.append(label);
    cell.scope = 'col';
    headings.append(cell);
  }
  head.append(headings);
  const body = html('tbody');
  for (const values of rows) {
    const row = html('tr');
    for (const value of values) {
      const cell = html('td');
      cell.append(value);
      row.append(cell);
    }
    body.append(row);
  }
  table.replaceChildren(head,body);
}

function gameLink(point, label) {
  const link = html('a',label);
  link.href = './?match=' + encodeURIComponent(point.match_id) + '&pagina=' + studies[study].page;
  return link;
}

function plotTrend(points, metrics, series) {
  const ceiling = Math.max(1,...series.flat().filter((value) => value !== null));
  const chart = graphic('svg',{viewBox:'0 0 520 208', role:'group',
    'aria-label':metrics.map((metric) => metric.label).join(', ') + ' por partida. Cada ponto abre o jogo.'});
  const x = (i) => 40 + i * 440 / Math.max(1, points.length - 1);
  const y = (value) => 164 - 130 * value / ceiling;
  // Keep long seasons legible with labeled links in the table below.
  chart.append(graphic('path',{d:'M40 34V164H480',stroke:'#748c7b',fill:'none'}));
  for (const [i,{color,label:name}] of metrics.entries()) {
    let line = '';
    for (const [index, values] of series.entries()) {
      const value = values[i];
      if (value === null) continue;
      const command = index && series[index - 1][i] !== null ? 'L' : 'M';
      line += command + x(index) + ' ' + y(value) + ' ';
    }
    chart.append(graphic('path',{d:line,fill:'none',stroke:color,'stroke-width':2,
      'stroke-dasharray':i ? '5 4' : 'none'}));
    for (const [index,values] of series.entries()) {
      const value = values[i];
      if (value === null) continue;
      const game = points[index];
      const label = formatMatchDate(game.date) + ' · ' + game.opponent + ' · ' +
        name + ': ' + number.format(value);
      const link = graphic('a',{href:gameLink(game,'').href,'aria-label':label});
      const tooltip = graphic('title',{});
      tooltip.textContent = label;
      link.append(tooltip,graphic('circle',{cx:x(index),cy:y(value),r:5,fill:color,stroke:'#fff'}));
      chart.append(link);
    }
    const label = graphic('text',{x:40 + 120 * i,y:198,fill:color,'font-size':13});
    label.textContent = name;
    chart.append(label);
  }
  for (const tick of [0,ceiling]) {
    const label = graphic('text',{x:32,y:y(tick)+4,'text-anchor':'end',fill:'#495d50','font-size':12});
    label.textContent = number.format(tick);
    chart.append(label);
  }
  return chart;
}

function drawTrend(selected) {
  const points = selected?.points ?? [];
  const plots = studies[study].plots;
  const metrics = plots.flat();
  const values = (group) => points.map((point) => group.map(({key}) =>
    point[key] === null ? null : scaled(Number(point[key]),1,point.elapsed_ms)));
  byId('team-trend').replaceChildren(...plots.map((group) => plotTrend(points,group,values(group))));
  const valuesByGame = values(metrics);
  drawTable(byId('team-games'),['Partida',...metrics.map(({label}) => label)],points.map((p,i) => [
    gameLink(p,formatMatchDate(p.date) + ' · ' + p.opponent),...valuesByGame[i].map(valueText),
  ]));
}

function draw() {
  if (!data) return;
  const metrics = studies[study].plots.flat();
  const rankings = data.teams.map((entry) => {
    const row = {...entry};
    for (const {key} of metrics) {
      const known = entry.points.filter((p) => p[key] !== null);
      const elapsed = known.reduce((sum,p) => sum + p.elapsed_ms,0);
      const total = known.reduce((sum,p) => sum + Number(p[key]),0);
      row[key] = scaled(total,known.length,elapsed);
      if (key === 'xg') row.xg_coverage = known.length;
    }
    return row;
  });
  const [metric, direction] = order.value.split(':');
  rankings.sort((a,b) => {
    const alphabetical = a.name.localeCompare(b.name,'pt-BR');
    if (metric === 'name') return direction === 'desc' ? -alphabetical : alphabetical;
    if (a[metric] === b[metric]) return alphabetical;
    if (a[metric] === null) return 1;
    if (b[metric] === null) return -1;
    return direction === 'asc' ? a[metric] - b[metric] : b[metric] - a[metric];
  });
  const prior = team.value;
  team.replaceChildren(...rankings.map((item) => new Option(item.name,item.team_id)));
  if (rankings.some((item) => item.team_id === prior)) team.value = prior;
  const columns = [
    ['Equipe','name','asc'],
    ...metrics.map(({label,key}) => [label,key,'desc']),
    ['Jogos cobertos','covered_matches','desc'],
  ];
  const headers = columns.map(([label,key,initial], index) => {
    const button = html('button',label);
    button.type = 'button';
    button.addEventListener('click',() => {
      const next = metric === key ? (direction === 'asc' ? 'desc' : 'asc') : initial;
      order.value = key + ':' + next;
      draw();
      byId('dribble-ranking').tHead.rows[0].cells[index].firstElementChild.focus();
    });
    return button;
  });
  const ranking = byId('dribble-ranking');
  drawTable(ranking,headers,rankings.map((entry) => {
    const select = html('button',entry.name);
    select.type = 'button';
    select.setAttribute('aria-pressed',String(entry.team_id === team.value));
    select.addEventListener('click',() => {team.value = entry.team_id; draw(); team.focus();});
    const values = metrics.map(({key}) => {
      const value = valueText(entry[key]);
      if (key !== 'xg' || entry.xg_coverage === entry.covered_matches) return value;
      return value + ' (' + entry.xg_coverage + '/' + entry.covered_matches + ')';
    });
    return [select,...values,
      entry.covered_matches + ' de ' + entry.scheduled_matches];
  }));
  const activeHeader = columns.findIndex(([, key]) => key === metric);
  if (activeHeader !== -1) {
    ranking.tHead.rows[0].cells[activeHeader].setAttribute('aria-sort',
      direction === 'asc' ? 'ascending' : 'descending');
  }
  drawTrend(rankings.find((entry) => entry.team_id === team.value));
  byId('ranking-note').textContent = rate.value === '90'
    ? 'Taxa por 90 minutos de jogo registrado, incluindo acréscimos e prorrogação.'
    : 'Média por partida coberta, incluindo prorrogação.';
  if (study === 'attack') byId('ranking-note').textContent +=
    ' O xG usa jogos com xG registrado em todas as finalizações.';

}

async function loadRanking() {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  data = null;
  byId('team-study').hidden = true;
  status.textContent = 'Consultando dados de ' + studies[study].subject + '…';
  try {
    const result = await api('/api/v1/seasons/' + edition.value + '/' + study,controller.signal);
    if (controller.signal.aborted) return;
    data = result;
    current.searchParams.set('temporada',edition.value);
    if (study === 'attack') current.searchParams.set('analise','ataque');
    else current.searchParams.delete('analise');
    history.replaceState(null,'',current);
    status.textContent = data.covered_matches + ' de ' + data.matches + ' partidas com dados de ' + studies[study].subject;
    draw();
    byId('team-study').hidden = false;
  } catch (error) {
    if (!controller.signal.aborted) status.textContent = error.message;
  }
}

function configureStudy() {
  const {title,plots} = studies[study];
  byId('ranking-heading').textContent = title;
  const metricOptions = plots.flat().flatMap(({key,label}) => [
    new Option(label + ' (maior primeiro)',key + ':desc'),
    new Option(label + ' (menor primeiro)',key + ':asc'),
  ]);
  order.replaceChildren(...generalOrders.slice(0,2),...metricOptions,...generalOrders.slice(2));
  order.value = metricOptions[0].value;
  for (const button of document.querySelectorAll('[data-study]')) {
    if (button.dataset.study === study) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
    button.disabled = !edition.options.length;
  }
}

configureStudy();
for (const button of document.querySelectorAll('[data-study]')) {
  button.addEventListener('click',() => {
    if (button.dataset.study === study) return;
    study = button.dataset.study;
    configureStudy();
    loadRanking();
  });
}

edition.addEventListener('change',loadRanking);
for (const filter of [team,rate,order]) filter.addEventListener('change',draw);
api('/api/v1/matches/seasons').then((items) => {
  if (!items.length) {
    status.textContent = 'Nenhuma edição com partidas cadastradas.';
    return;
  }
  edition.replaceChildren(...items.map((item) => new Option(
    item.competition_name + ' · ' + item.season_name,item.season_id)));
  const preferred = current.searchParams.get('temporada');
  if (items.some((item) => item.season_id === preferred)) edition.value = preferred;
  edition.disabled = items.length < 2;
  configureStudy();
  loadRanking();
}).catch((error) => {status.textContent = error.message;});
