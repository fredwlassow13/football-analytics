import {drawActionMap, drawActionSummary, orientPoint} from './action-map.js';

const outcomes = {complete:'Completo', incomplete:'Incompleto'};
const metrics = [
  ['dribbles.attempted','Tentativas'],
  ['dribbles.completed','Completos'],
  ['dribbles.incomplete','Incompletos'],
  ['dribbles.completion_pct','Aproveitamento'],
];

export function drawDribbles({summary, events, outcome, awayId, teamStyle, teamName,
  playerName, clock, metricValue}) {
  const filtered = events.filter((event) => !outcome || event.dribble?.outcome === outcome);
  const {located, missing, grouped} = drawActionMap({
    kind:'dribble', events:filtered, teamStyle,
    teamId:(event) => event.external_team_id,
    position:(event) => orientPoint(event.start_location, event.external_team_id === awayId),
    label:(event) => [clock(event), teamName(event.external_team_id),
      playerName(event.external_player_id), outcomes[event.dribble?.outcome] || 'Resultado desconhecido'].join(' · '),
    symbolFor:(event) => ({complete:'✓', incomplete:'×'})[event.dribble?.outcome] || '?',
  });
  const note = [located ? located + ' no mapa' : 'Nenhum drible com coordenadas no recorte'];
  if (missing) note.push(missing + ' com localização em revisão');
  if (located) note.push('✓ completo · × incompleto');
  if (grouped) note.push('Números agrupam dribles próximos');
  document.getElementById('dribble-note').textContent = note.join(' · ');
  drawActionSummary('dribble', summary, metrics,
    (row) => row.player_id ? playerName(row.player_id) : teamName(row.team_id), metricValue);
}
