const { expect, test } = require('playwright/test');

const copaDoMundo = {
  competition_id: '00000000-0000-4000-8000-000000000101',
  competition_name: 'FIFA World Cup',
  season_id: '00000000-0000-4000-8000-000000000102',
  season_name: '2022',
};

const final = {
  ...copaDoMundo,
  id: '00000000-0000-4000-8000-000000000103',
  home_team_name: 'Argentina',
  away_team_name: 'France',
  away_team_display_name: 'França',
  home_score: 3,
  away_score: 3,
  match_date: '2022-12-18',
  stage: 'Final',
};

const semifinal = {
  ...copaDoMundo,
  id: '00000000-0000-4000-8000-000000000104',
  home_team_name: 'Argentina',
  away_team_name: 'Croatia',
  away_team_display_name: 'Croácia',
  home_score: 3,
  away_score: 0,
  match_date: '2022-12-13',
  stage: 'Semi-finals',
};

test.beforeEach(async ({ page }) => {
  await page.route('/api/v1/matches/seasons', route =>
    route.fulfill({ status: 200, json: [copaDoMundo] })
  );

  await page.route(url => url.pathname === '/api/v1/matches', route => {
    const query = new URL(route.request().url()).searchParams;
    const matches = query.get('season_id') === copaDoMundo.season_id ? [final, semifinal] : [];
    const limit = Number(query.get('limit'));
    return route.fulfill({
      status: 200,
      json: { items: matches.slice(0, limit), total: matches.length, limit, offset: 0 },
    });
  });

  await page.route(`/api/v1/matches/${semifinal.id}`, route =>
    route.fulfill({ status: 200, json: semifinal })
  );

  // O seletor funciona mesmo quando a análise da partida está indisponível.
  await page.route('**/api/v1/matches/*/analysis/context', route =>
    route.fulfill({ status: 409, json: { detail: 'Dados analíticos indisponíveis' } })
  );

  await page.goto('/inicio.html');
  await page.getByRole('link', { name: 'Partidas · Copa do Mundo 2022', exact: true }).click();
});

test('abre o seletor de partidas na temporada escolhida na tela Início', async ({ page }) => {
  await expect(page.getByRole('combobox', { name: 'Temporada', exact: true }))
    .toHaveValue(copaDoMundo.season_id);
  await expect(page.getByText('2 partidas', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Partida', exact: true })).toHaveValue(final.id);
  await expect(page.getByRole('button', { name: 'Abrir análise' })).toBeDisabled();
});

test('filtra partidas por seleção e fase e informa quando não há resultados', async ({ page }) => {
  const busca = page.getByRole('searchbox', { name: 'Seleção' });
  const partida = page.getByRole('combobox', { name: 'Partida', exact: true });
  const abrir = page.getByRole('button', { name: 'Abrir análise' });

  await busca.fill('franca');
  await expect(partida.getByRole('option')).toHaveCount(1);
  await expect(partida).toHaveValue(final.id);

  await page.getByRole('combobox', { name: 'Fase', exact: true }).selectOption({ label: 'Semifinais' });
  await expect(page.getByText('Nenhuma partida encontrada.', { exact: true })).toBeVisible();
  await expect(abrir).toBeDisabled();

  await busca.clear();
  await expect(partida.getByRole('option')).toHaveCount(1);
  await expect(partida).toHaveValue(semifinal.id);
  await expect(abrir).toBeEnabled();
});

test('abre a página da partida escolhida pelo usuário', async ({ page }) => {
  await page.getByRole('combobox', { name: 'Partida', exact: true }).selectOption(semifinal.id);
  await page.getByRole('button', { name: 'Abrir análise' }).click();

  await expect(page).toHaveURL(url => url.searchParams.get('match') === semifinal.id);
  await expect(page.getByRole('heading', { level: 1, name: 'Argentina 3–0 Croácia' })).toBeVisible();
  await page.getByText('Escolher partida', { exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Partida', exact: true })).toHaveValue(semifinal.id);
});
