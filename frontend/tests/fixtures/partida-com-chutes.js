const edicao = {
  competition_id: '00000000-0000-4000-8000-000000000301',
  competition_name: 'FIFA World Cup',
  season_id: '00000000-0000-4000-8000-000000000302',
  season_name: '2022',
};
const argentina = '1';
const franca = '2';
const messi = '11';
const diMaria = '12';
const mbappe = '21';
const giroud = '22';
const partida = {
  ...edicao,
  id: '00000000-0000-4000-8000-000000000303',
  match_date: '2022-12-18',
  stage: 'Final',
  home_team_name: 'Argentina',
  away_team_name: 'França',
  home_statsbomb_team_id: argentina,
  away_statsbomb_team_id: franca,
  home_score: 3,
  away_score: 3,
  shootout: { home: 4, away: 2 },
};
const contexto = {
  entities: [
    { team_id: argentina, team_name: 'Argentina', lineup: [
      { player_id: messi, player_name: 'Lionel Messi' },
      { player_id: diMaria, player_name: 'Ángel Di María' },
    ] },
    { team_id: franca, team_name: 'França', lineup: [
      { player_id: mbappe, player_name: 'Kylian Mbappé' },
      { player_id: giroud, player_name: 'Olivier Giroud' },
    ] },
  ],
  source: { available_periods: [1, 2, 3, 4] },
  goalkeeper_player_ids: [],
};
const duracao = 7_200_000;
const rotaPartida = `/api/v1/matches/${partida.id}`;
const rotaAnalise = rotaPartida + '/analysis';
const urlPartida = `/?match=${partida.id}`;

const chutes = [
  chute('00000000-0000-4000-8000-000000000304', argentina, messi, 1, 27, 0.75, 'goal', 109, 40),
  chute('00000000-0000-4000-8000-000000000305', argentina, messi, 2, 10, 0.10, 'saved', 95, 31),
  chute('00000000-0000-4000-8000-000000000306', franca, mbappe, 2, 20, 0.20, 'off_target', 102, 49),
  chute('00000000-0000-4000-8000-000000000308', argentina, diMaria, 2, 22, 0.05, 'blocked', 89, 52),
];

function chute(id, equipe, jogador, periodo, minuto, xg, desfecho, x, y) {
  return {
    external_event_id: id,
    external_team_id: equipe,
    external_player_id: jogador,
    period: periodo,
    timestamp_ms: minuto * 60_000,
    elapsed_ms: (minuto + (periodo === 2 ? 45 : 0)) * 60_000,
    start_location: { x, y },
    shot: { statsbomb_xg: String(xg), outcome: desfecho },
  };
}

function recorte(query, eventos) {
  const equipe = query.get('team_id');
  const jogador = query.get('player_id');
  const periodo = query.get('period');
  return eventos.filter(item =>
    (!equipe || item.external_team_id === equipe) &&
    (!jogador || item.external_player_id === jogador) &&
    (!periodo || String(item.period) === periodo)
  );
}

async function simularPartidaComChutes(page, eventos = chutes) {
  await page.route('/api/v1/matches/seasons', route => route.fulfill({ json: [edicao] }));
  await page.route(url => url.pathname === '/api/v1/matches', route =>
    route.fulfill({ json: { items: [partida], total: 1, limit: 100, offset: 0 } })
  );
  await page.route(rotaPartida, route => route.fulfill({ json: partida }));
  await page.route(rotaAnalise + '/context', route => route.fulfill({ json: contexto }));
  await page.route(rotaAnalise + '/summary?*', route => {
    const query = new URL(route.request().url()).searchParams;
    const rows = [argentina, franca].filter(id => !query.has('team_id') || query.get('team_id') === id)
      .map(team_id => {
        const items = recorte(query, eventos).filter(item => item.external_team_id === team_id);
        return {
          team_id,
          player_id: query.get('player_id'),
          values: [
            { metric_id: 'shots.total', value: items.length },
            { metric_id: 'shots.shots_on_target', value: items.filter(item => ['goal', 'saved'].includes(item.shot.outcome)).length },
            { metric_id: 'shots.xg', value: items.reduce((total, item) => total + Number(item.shot.statsbomb_xg), 0) },
          ],
        };
      });
    return route.fulfill({ json: { ...contexto, rows } });
  });
  await page.route(rotaAnalise + '/events?*', route => {
    const query = new URL(route.request().url()).searchParams;
    const items = query.get('event_type') === 'Shot' ? recorte(query, eventos) : [];
    return route.fulfill({ json: { items, total: items.length, limit: 500, offset: 0 } });
  });
  await page.route(rotaAnalise + '/xg-evolution?*', route => {
    const query = new URL(route.request().url()).searchParams;
    const series = [argentina, franca].map(team_id => {
      let acumulado = 0;
      const points = recorte(query, eventos).filter(item => item.external_team_id === team_id).map(item => {
        acumulado += Number(item.shot.statsbomb_xg);
        return { event_id: item.external_event_id, elapsed_ms: item.elapsed_ms, xg_available: acumulado, missing_xg: 0 };
      });
      return { team_id, points };
    });
    return route.fulfill({ json: { series, period_boundaries: [], match_duration_ms: duracao } });
  });
}

module.exports = {
  argentina, franca, messi, diMaria, mbappe, giroud,
  partida, contexto, chutes, chute, rotaAnalise, urlPartida, simularPartidaComChutes,
};
