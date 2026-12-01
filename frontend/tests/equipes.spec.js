const { expect, test } = require('playwright/test');

const catalogo = '/api/v1/matches/seasons';
const copaAmerica = {
  competition_id: '00000000-0000-4000-8000-000000000201',
  competition_name: 'Copa America',
  season_id: '00000000-0000-4000-8000-000000000202',
  season_name: '2024',
};
const copaDoMundo = {
  competition_id: '00000000-0000-4000-8000-000000000203',
  competition_name: 'FIFA World Cup',
  season_id: '00000000-0000-4000-8000-000000000204',
  season_name: '2022',
};
const finalDaCopa = {
  match_id: '00000000-0000-4000-8000-000000000205',
  date: '2022-12-18',
  elapsed_ms: 7_200_000,
};
const finalDaCopaAmerica = {
  match_id: '00000000-0000-4000-8000-000000000206',
  date: '2024-07-14',
  elapsed_ms: 7_200_000,
};
const argentina = { team_id: '00000000-0000-4000-8000-000000000207', name: 'Argentina' };
const franca = { team_id: '00000000-0000-4000-8000-000000000208', name: 'França' };
const colombia = { team_id: '00000000-0000-4000-8000-000000000209', name: 'Colômbia' };

function rotaRanking(edicao, analise) {
  return `/api/v1/seasons/${edicao.season_id}/${analise}`;
}

function ranking(edicao, partida, mandante, visitante) {
  return {
    season_id: edicao.season_id,
    matches: 1,
    covered_matches: 1,
    teams: [mandante, visitante].map((equipe, index) => ({
      team_id: equipe.team_id,
      name: equipe.name,
      badge_url: null,
      scheduled_matches: 1,
      covered_matches: 1,
      points: [{
        ...partida,
        opponent: index === 0 ? visitante.name : mandante.name,
        ...equipe.metricas,
      }],
    })),
  };
}

async function simularAnaliseDaFinal(page) {
  const partida = {
    ...copaDoMundo,
    id: finalDaCopa.match_id,
    match_date: finalDaCopa.date,
    stage: 'Final',
    home_team_name: argentina.name,
    away_team_name: franca.name,
    home_statsbomb_team_id: '1',
    away_statsbomb_team_id: '2',
    home_score: 3,
    away_score: 3,
  };
  const rotaPartida = `/api/v1/matches/${partida.id}`;
  const contexto = {
    entities: [
      { team_id: partida.home_statsbomb_team_id, team_name: argentina.name, lineup: [] },
      { team_id: partida.away_statsbomb_team_id, team_name: franca.name, lineup: [] },
    ],
    source: { available_periods: [1, 2, 3, 4] },
    goalkeeper_player_ids: [],
  };

  await page.route(rotaPartida, route => route.fulfill({ json: partida }));
  await page.route(url => url.pathname === '/api/v1/matches', route =>
    route.fulfill({ json: { items: [partida], total: 1, limit: 100, offset: 0 } })
  );
  await page.route(rotaPartida + '/analysis/context', route => route.fulfill({ json: contexto }));
  await page.route(rotaPartida + '/analysis/summary?*', route =>
    route.fulfill({ json: { ...contexto, rows: [] } })
  );
  await page.route(rotaPartida + '/analysis/events?*', route =>
    route.fulfill({ json: { items: [], total: 0, limit: 500, offset: 0 } })
  );
  await page.route(rotaPartida + '/analysis/xg-evolution?*', route =>
    route.fulfill({
      json: { series: [], period_boundaries: [], match_duration_ms: finalDaCopa.elapsed_ms },
    })
  );
}

async function abrirJogoDaEvolucao(page, pagina, aba) {
  await simularAnaliseDaFinal(page);
  const tabelaDeJogos = page.getByRole('table').filter({
    has: page.getByRole('columnheader', { name: 'Partida', exact: true }),
  });
  await tabelaDeJogos.getByRole('link', { name: '18/12/2022 · França', exact: true }).click();

  await expect(page).toHaveURL(url =>
    url.searchParams.get('match') === finalDaCopa.match_id && url.searchParams.get('pagina') === pagina
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Argentina 3–3 França' })).toBeVisible();
  const navegacao = page.getByRole('navigation', { name: 'Áreas de análise' });
  await expect(navegacao.getByRole('button', { name: aba, exact: true }))
    .toHaveAttribute('aria-current', 'page');
}

test.describe('rankings de equipes com dados', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(catalogo, route =>
      route.fulfill({ status: 200, json: [copaAmerica, copaDoMundo] })
    );
    await page.route(rotaRanking(copaDoMundo, 'dribbles'), route =>
      route.fulfill({
        status: 200,
        json: ranking(copaDoMundo, finalDaCopa,
          { ...argentina, metricas: { attempted: 12, completed: 8 } },
          { ...franca, metricas: { attempted: 16, completed: 8 } }),
      })
    );

    await page.goto('/inicio.html');
    await page.getByRole('link', { name: 'Equipes · Copa do Mundo 2022', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Ranking de dribles' })).toBeVisible();
  });

  test('abre o ranking na edição escolhida na tela Início e permite trocar de edição', async ({ page }) => {
    await page.route(rotaRanking(copaAmerica, 'dribbles'), route =>
      route.fulfill({
        status: 200,
        json: ranking(copaAmerica, finalDaCopaAmerica,
          { ...argentina, metricas: { attempted: 10, completed: 6 } },
          { ...colombia, metricas: { attempted: 8, completed: 4 } }),
      })
    );

    const edicao = page.getByRole('combobox', { name: 'Edição' });
    await expect(edicao).toHaveValue(copaDoMundo.season_id);
    await expect(page.getByRole('button', { name: 'França', exact: true })).toBeVisible();
    await expect(page.getByRole('status')).toHaveText('1 de 1 partidas com dados de dribles');

    await edicao.selectOption(copaAmerica.season_id);
    await expect(page.getByRole('button', { name: 'Colômbia', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'França', exact: true })).toBeHidden();
    await expect(page).toHaveURL(url => url.searchParams.get('temporada') === copaAmerica.season_id);
  });

  test('ordena o ranking, muda a unidade e abre o jogo na análise de Drible', async ({ page }) => {
    const rankingDeDribles = page.getByRole('table').filter({
      has: page.getByRole('columnheader', { name: 'Equipe', exact: true }),
    });
    const primeiraEquipe = rankingDeDribles.getByRole('row').nth(1);
    const tentados = rankingDeDribles.getByRole('columnheader', { name: 'Tentados', exact: true });
    await expect(primeiraEquipe.getByRole('button', { name: 'França' })).toBeVisible();
    await expect(tentados).toHaveAttribute('aria-sort', 'descending');

    await tentados.getByRole('button').click();
    await expect(primeiraEquipe.getByRole('button', { name: 'Argentina' })).toBeVisible();
    await expect(tentados).toHaveAttribute('aria-sort', 'ascending');
    await expect(primeiraEquipe.getByRole('cell', { name: '12', exact: true })).toBeVisible();

    await page.getByRole('combobox', { name: 'Unidade' }).selectOption({ label: 'Por 90 minutos' });
    await expect(primeiraEquipe.getByRole('cell', { name: '9', exact: true })).toBeVisible();

    await primeiraEquipe.getByRole('button', { name: 'Argentina' }).click();
    await expect(page.getByRole('combobox', { name: 'Equipe', exact: true })).toHaveValue(argentina.team_id);
    await abrirJogoDaEvolucao(page, 'drible', 'Drible');
    await expect(page.getByRole('heading', { name: 'Mapa de dribles' })).toBeVisible();
  });

  test('abre o ranking de ataque e direciona o jogo à análise de Ataque', async ({ page }) => {
    await page.route(rotaRanking(copaDoMundo, 'attack'), route =>
      route.fulfill({
        status: 200,
        json: ranking(copaDoMundo, finalDaCopa,
          { ...argentina, metricas: { shots: 20, on_target: 10, xg: '2.15', shots_with_xg: 20 } },
          { ...franca, metricas: { shots: 10, on_target: 5, xg: null, shots_with_xg: 9 } }),
      })
    );

    const ataque = page.getByRole('button', { name: 'Ataque', exact: true });
    await ataque.click();
    await expect(page.getByRole('heading', { name: 'Ranking de ataque' })).toBeVisible();
    await expect(ataque).toHaveAttribute('aria-current', 'page');
    const rankingDeAtaque = page.getByRole('table').filter({
      has: page.getByRole('columnheader', { name: 'Equipe', exact: true }),
    });
    await expect(rankingDeAtaque.getByRole('columnheader', { name: 'Finalizações' })).toBeVisible();
    await expect(rankingDeAtaque.getByRole('row', { name: /^Argentina/ }).getByRole('cell', { name: '2,15', exact: true }))
      .toBeVisible();
    await expect(rankingDeAtaque.getByRole('row', { name: /^França/ }).getByRole('cell', { name: '— (0/1)', exact: true }))
      .toBeVisible();
    await expect(page).toHaveURL(url => url.searchParams.get('analise') === 'ataque');
    await rankingDeAtaque.getByRole('button', { name: 'Argentina', exact: true }).click();
    await abrirJogoDaEvolucao(page, 'ataque', 'Ataque');
    await expect(page.getByRole('heading', { name: 'Mapa de finalizações' })).toBeVisible();
  });
});

test('informa quando não há edições com partidas', async ({ page }) => {
  await page.route(catalogo, route => route.fulfill({ status: 200, json: [] }));

  await page.goto('/equipes.html');

  await expect(page.getByRole('status')).toHaveText('Nenhuma edição com partidas cadastradas.');
  await expect(page.getByRole('combobox', { name: 'Edição' })).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Ranking de dribles' })).toBeHidden();
});

test('informa quando a API de ranking falha', async ({ page }) => {
  await page.route(catalogo, route => route.fulfill({ status: 200, json: [copaDoMundo] }));
  await page.route(rotaRanking(copaDoMundo, 'dribbles'), route =>
    route.fulfill({ status: 503, json: { detail: 'Ranking indisponível' } })
  );

  await page.goto('/equipes.html');

  await expect(page.getByRole('status')).toHaveText('Não foi possível consultar o ranking (HTTP 503).');
  await expect(page.getByRole('heading', { name: 'Ranking de dribles' })).toBeHidden();
});
