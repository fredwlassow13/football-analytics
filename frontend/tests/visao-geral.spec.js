const { readFile } = require('node:fs/promises');
const { expect, test } = require('playwright/test');

const {
  argentina, franca, messi, diMaria, mbappe, giroud,
  partida, rotaAnalise, urlPartida, simularPartidaComChutes,
} = require('./fixtures/partida-com-chutes');

function rede(numero, inicio, fim, remetente, destinatario) {
  const passe = '00000000-0000-4000-8000-000000000307';
  return {
    lineup: {
      window: { period: 1, number_in_period: numero, start_elapsed_ms: inicio, end_elapsed_ms: fim },
      players: [remetente, destinatario].map(external_player_id => ({ external_player_id })),
    },
    nodes: [
      { external_player_id: remetente, mean_x: 40, mean_y: 25, external_event_ids: [passe] },
      { external_player_id: destinatario, mean_x: 66, mean_y: 41, external_event_ids: [] },
    ],
    connections: [{
      external_sender_player_id: remetente,
      external_recipient_player_id: destinatario,
      external_event_ids: [passe],
    }],
  };
}

test.beforeEach(async ({ page }) => {
  await simularPartidaComChutes(page);
});

test('mostra o placar, a comparação, a evolução de xG e o mapa de finalizações', async ({ page }) => {
  await page.goto(urlPartida);

  await expect(page.getByRole('button', { name: 'Visão geral' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 1, name: 'Argentina 3–3 França' })).toBeVisible();
  await expect(page.getByText('Disputa de pênaltis · Argentina 4–2 França')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Comparação' })).toBeVisible();
  const linhaXg = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'xG', exact: true }) });
  await expect(linhaXg.getByRole('cell')).toHaveText(['0,9', '0,2']);
  const evolucao = page.getByRole('group', { name: 'Evolução de xG acumulado' });
  await expect(evolucao.getByRole('button')).toHaveCount(4);
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await expect(campo.getByRole('button')).toHaveCount(4);
});

test('mantém equipe, jogador e período ao recarregar e abrir o atalho de Ataque', async ({ page }) => {
  await page.goto(urlPartida);

  const equipe = page.getByRole('combobox', { name: 'Equipe', exact: true });
  const jogador = page.getByRole('combobox', { name: 'Jogador', exact: true });
  const periodos = page.getByRole('combobox', { name: 'Períodos', exact: true });
  await equipe.selectOption({ label: 'Argentina' });
  await expect(jogador.getByRole('option')).toHaveText(['Todos', 'Lionel Messi', 'Ángel Di María']);
  await jogador.selectOption({ label: 'Lionel Messi' });
  await periodos.selectOption({ label: '2º tempo' });

  const temRecorte = url =>
    url.searchParams.get('match') === partida.id &&
    url.searchParams.get('team_id') === argentina &&
    url.searchParams.get('player_id') === messi &&
    url.searchParams.get('period') === '2';
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await expect(campo.getByRole('button')).toHaveCount(1);
  await expect(campo.getByRole('button', { name: /56′.*Lionel Messi.*Defendido/ })).toBeVisible();
  const evolucao = page.getByRole('group', { name: 'Evolução de xG acumulado' });
  await expect(evolucao.getByRole('button')).toHaveCount(1);
  const linhaFinalizacoes = page.getByRole('row').filter({
    has: page.getByRole('button', { name: 'Finalizações', exact: true }),
  });
  await expect(linhaFinalizacoes.getByRole('cell')).toHaveText(['1']);
  await expect(page).toHaveURL(temRecorte);

  await page.reload();
  await expect(equipe).toHaveValue(argentina);
  await expect(jogador).toHaveValue(messi);
  await expect(periodos).toHaveValue('2');
  await expect(campo.getByRole('button')).toHaveCount(1);

  await page.getByRole('button', { name: 'Chutes ao alvo', exact: true }).click();
  await expect(page).toHaveURL(url =>
    temRecorte(url) && url.searchParams.get('pagina') === 'ataque' &&
    url.searchParams.get('metrica') === 'shots.shots_on_target'
  );
  await expect(page.getByRole('heading', { name: 'Chutes ao alvo', exact: true })).toBeVisible();
});

test('filtra o mapa por desfecho e localiza nele o chute clicado no gráfico de xG', async ({ page }) => {
  await page.goto(urlPartida);

  const desfecho = page.getByRole('combobox', { name: 'Desfecho do chute' });
  await desfecho.selectOption({ label: 'Gol' });
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await expect(campo.getByRole('button')).toHaveCount(1);
  await expect(campo.getByRole('button', { name: /28′.*Lionel Messi.*Gol/ })).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get('resultado') === 'goal');

  const evolucao = page.getByRole('group', { name: 'Evolução de xG acumulado' });
  await evolucao.getByRole('button', { name: /66′.*Kylian Mbappé/ }).click();

  await expect(desfecho).toHaveValue('');
  await expect(campo.getByRole('button', { name: /66′.*Kylian Mbappé/ }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(url => !url.searchParams.has('resultado'));
});

test('alterna para a rede de passes e permite escolher equipe e trecho', async ({ page }) => {
  await page.route(rotaAnalise + '/pass-network-windows?*', route => {
    const equipe = new URL(route.request().url()).searchParams.get('team_id');
    const items = equipe === argentina
      ? [rede(1, 0, 1_800_000, messi, diMaria), rede(2, 1_800_000, 2_700_000, diMaria, messi)]
      : [rede(1, 0, 2_700_000, mbappe, giroud)];
    return route.fulfill({ json: { items } });
  });

  await page.goto(urlPartida);
  const visualizacao = page.getByRole('combobox', { name: 'Visualização do campo' });
  await visualizacao.selectOption({ label: 'Rede de passes' });
  await expect(page.getByRole('heading', { name: 'Rede de passes' })).toBeVisible();
  const trecho = page.getByRole('combobox', { name: 'Trecho', exact: true });
  await trecho.selectOption({ label: '1º tempo · Trecho 2 · 30:00–45:00 · Rede disponível' });
  await expect(page.getByText(/Argentina · 1º tempo · Trecho 2 .*1 de 1 conexões no mapa/)).toBeVisible();
  await expect(page).toHaveURL(url =>
    url.searchParams.get('mapa') === 'passes' && url.searchParams.get('trecho') === '1-2'
  );

  await page.getByRole('combobox', { name: 'Equipe da rede' }).selectOption({ label: 'França' });
  await expect(trecho.getByRole('option')).toHaveText(['1º tempo · Trecho 1 · 0:00–45:00 · Rede disponível']);
  await expect(page.getByText(/França · 1º tempo · Trecho 1 .*1 de 1 conexões no mapa/)).toBeVisible();

  const evolucao = page.getByRole('group', { name: 'Evolução de xG acumulado' });
  await evolucao.getByRole('button', { name: /28′.*Lionel Messi/ }).click();
  await expect(visualizacao).toHaveValue('shots');
  await expect(page.getByRole('heading', { name: 'Mapa de finalizações' })).toBeVisible();
});

test('exporta o gráfico de xG em SVG e o mapa de finalizações em PNG', async ({ page }) => {
  await page.goto(urlPartida);

  const exportarXg = page.getByLabel('Exportar gráfico de xG');
  const [svg] = await Promise.all([
    page.waitForEvent('download'),
    exportarXg.getByRole('button', { name: 'SVG' }).click(),
  ]);
  expect(svg.suggestedFilename()).toBe('evolucao-xg.svg');
  expect(await readFile(await svg.path(), 'utf8')).toContain('Evolução de xG');

  const exportarCampo = page.getByLabel('Exportar campo');
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    exportarCampo.getByRole('button', { name: 'PNG' }).click(),
  ]);
  expect(png.suggestedFilename()).toBe('finalizacoes.png');
  const conteudo = await readFile(await png.path());
  expect(conteudo.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
});

test('mostra o erro quando a API não consegue carregar a análise', async ({ page }) => {
  await page.route(rotaAnalise + '/summary?*', route =>
    route.fulfill({ status: 503, json: { detail: 'Dados indisponíveis' } })
  );
  await page.goto(urlPartida);

  await expect(page.getByText('O PostgreSQL local não respondeu. Confira se o banco está em execução.'))
    .toBeVisible();
  await expect(page.getByRole('heading', { name: 'Comparação' })).toBeHidden();
});
