import {drawGoalView} from './goal-view.js?v=coverage';
import {drawActionMap, drawActionSummary, orientPoint} from './action-map.js';

const categories = {
  on_target_save: {label:'Defesa no alvo', symbol:'✓'},
  off_target_save: {label:'Defesa fora do alvo', symbol:'+'},
  goal_conceded: {label:'Gol sofrido', symbol:'×'},
  other_shot: {label:'Outro chute enfrentado', symbol:'•'},
  review: {label:'Vínculo em revisão', symbol:'?'},
};
const otherOutcomes = [
  ['blocked','Bloqueados'],
  ['off_target','Para fora'],
  ['post','Na trave'],
  ['wayward','Sem direção'],
];
const prefix = 'goalkeepers.counts.';
const otherTotal = prefix + 'other_shots';
const metrics = [
  ['pair_count','Pares chute–goleiro'],
  ['on_target_saves','Defesas no alvo'],
  ['off_target_saves','Defesas fora do alvo'],
  ['shot_goals_conceded','Gols sofridos em finalizações'],
].map(([id,label]) => [prefix + id,label]).concat(otherOutcomes, [[prefix + 'review_pairs','Pares em revisão']]);

function outcomeCount(row, id, pairs, metricValue, number) {
  if (id.startsWith(prefix)) return metricValue(row, id);
  const total = row.values.find((metric) => metric.metric_id === otherTotal);
  if (total?.value == null) return metricValue(row, otherTotal);
  const other = pairs.filter((pair) => pair.category === 'other_shot' &&
    pair.team_id === row.team_id && (!row.player_id || pair.player_id === row.player_id) &&
    otherOutcomes.some(([key]) => key === pair.shot.shot?.outcome));
  if (other.length !== Number(total.value)) return '— (incompleto)';
  return number.format(other.filter((pair) => pair.shot.shot.outcome === id).length);
}

export function drawGoalkeepers({summary, pairs, outcome, awayId, teamStyle, teamName,
  playerName, clock, metricValue, number, shotOutcomes, goalView}) {
  const filtered = pairs.filter((pair) => !outcome || pair.category === outcome ||
    (pair.category === 'other_shot' && pair.shot.shot?.outcome === outcome));
  const label = (pair) => {
    const parts = [clock(pair.shot), teamName(pair.team_id), playerName(pair.player_id),
      categories[pair.category].label, 'Chute de ' + playerName(pair.shot.external_player_id)];
    if (pair.category === 'other_shot' || pair.category === 'review') {
      const result = shotOutcomes[pair.shot.shot?.outcome] || 'Desconhecido';
      parts.push('Resultado do chute: ' + result.toLocaleLowerCase('pt-BR'));
    }
    if (pair.is_penalty) parts.push('Pênalti');
    if (pair.shot.shot?.statsbomb_xg != null) parts.push(number.format(pair.shot.shot.statsbomb_xg) + ' xG');
    return parts.join(' · ');
  };
  const note = document.getElementById('goalkeepers-note');
  if (goalView) {
    note.textContent = drawGoalView({
      container:document.getElementById('goalkeepers-field'),
      details:document.getElementById('goalkeepers-events'), events:filtered,
      shotFor:(pair) => pair.shot, teamId:(pair) => pair.team_id, teamStyle, label, number,
    });
  } else {
    const {located, missing, grouped} = drawActionMap({
      kind:'goalkeepers', events:filtered, teamStyle,
      teamId:(pair) => pair.team_id,
      position:(pair) => orientPoint(pair.shot.start_location, pair.shot.external_team_id === awayId),
      label,
      symbolFor:(pair) => categories[pair.category].symbol,
    });
    const description = [located ? located + ' no mapa' : 'Nenhum chute vinculado com coordenadas no recorte',
      'Posição mostra de onde saiu o chute'];
    if (missing) description.push(missing + ' sem localização válida');
    if (located) description.push('✓ defesa no alvo · + defesa fora do alvo · × gol · • outro chute · ? revisão');
    if (grouped) description.push('Números agrupam chutes próximos');
    note.textContent = description.join(' · ');
  }
  const reviews = summary.rows.some((row) => row.values.some((metric) =>
    metric.metric_id.startsWith('goalkeepers.counts.') && metric.review_reasons.length));
  document.getElementById('goalkeepers-coverage').textContent = reviews ?
    'Há vínculos ou registros em revisão. O mapa exibe os chutes com um registro associado de goleiro.' :
    'A tabela e o mapa usam os vínculos registrados entre chutes e goleiros. Disputa de pênaltis excluída.';
  drawActionSummary('goalkeepers', summary, metrics,
    (row) => row.player_id ? playerName(row.player_id) : teamName(row.team_id),
    (row, id) => outcomeCount(row, id, pairs, metricValue, number));
}
