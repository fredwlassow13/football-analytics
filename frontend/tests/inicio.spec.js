const { expect, test } = require('playwright/test');

test('mostra as edições do catálogo e os links da temporada de cada uma', async ({ page }) => {
  const copaAmericaId = '00000000-0000-4000-8000-000000000001';
  const copaDoMundoId = '00000000-0000-4000-8000-000000000002';

  await page.route('/api/v1/matches/seasons', route => route.fulfill({
    status: 200,
    json: [
      {
        competition_id: '00000000-0000-4000-8000-000000000003',
        competition_name: 'Copa America',
        season_id: copaAmericaId,
        season_name: '2024',
      },
      {
        competition_id: '00000000-0000-4000-8000-000000000004',
        competition_name: 'FIFA World Cup',
        season_id: copaDoMundoId,
        season_name: '2022',
      },
    ],
  }));

  await page.goto('/inicio.html');

  const catalogue = page.getByRole('region', { name: 'Competições' });
  await expect(catalogue.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByRole('status')).toBeHidden();

  for (const [name, year, seasonId] of [
    ['Copa América', '2024', copaAmericaId],
    ['Copa do Mundo', '2022', copaDoMundoId],
  ]) {
    const heading = page.getByRole('heading', { name, exact: true });
    const edition = catalogue.getByRole('listitem').filter({ has: heading });
    await expect(heading).toBeVisible();
    await expect(edition.getByText(year, { exact: true })).toBeVisible();

    const matches = edition.getByRole('link', { name: `Partidas · ${name} ${year}`, exact: true });
    const teams = edition.getByRole('link', { name: `Equipes · ${name} ${year}`, exact: true });
    await expect(matches).toHaveJSProperty(
      'href', new URL(`./?temporada=${seasonId}&escolher=1`, page.url()).href,
    );
    await expect(teams).toHaveJSProperty(
      'href', new URL(`equipes.html?temporada=${seasonId}`, page.url()).href,
    );
  }
});

test('mostra uma mensagem quando o catálogo está vazio', async ({ page }) => {
  await page.route('/api/v1/matches/seasons', route =>
    route.fulfill({ status: 200, json: [] })
  );

  await page.goto('/inicio.html');

  await expect(page.getByRole('status')).toHaveText(
    'Nenhuma competição com partidas disponíveis.'
  );
});

test('mostra um erro e carrega o catálogo ao clicar em Tentar novamente', async ({ page }) => {
  let primeiraRequisicao = true;

  await page.route('/api/v1/matches/seasons', route => {
    if (primeiraRequisicao) {
      primeiraRequisicao = false;
      return route.fulfill({ status: 500, json: { detail: 'Erro interno' } });
    }

    return route.fulfill({
      status: 200,
      json: [{
        competition_id: '00000000-0000-4000-8000-000000000003',
        competition_name: 'Copa America',
        season_id: '00000000-0000-4000-8000-000000000001',
        season_name: '2024',
      }],
    });
  });

  await page.goto('/inicio.html');

  await expect(page.getByRole('status')).toHaveText(
    'Não foi possível carregar as competições.'
  );

  const botao = page.getByRole('button', { name: 'Tentar novamente' });
  await botao.click();

  await expect(page.getByRole('heading', { name: 'Copa América' })).toBeVisible();
  await expect(botao).toBeHidden();
});
