const { readFile } = require('node:fs/promises');
const { expect, test } = require('playwright/test');
const {
  argentina, franca, messi, diMaria, mbappe, giroud,
  rotaAnalise, urlPartida, simularPartidaComChutes,
} = require('./fixtures/partida-com-chutes');

const rotaMapa = rotaAnalise + '/defensive-map';
const urlDefesa = urlPartida + '&pagina=defesa';

function acao(indice, equipe, jogador, grupo, tipo, minuto, localizacao) {
  return {
    external_event_id: '00000000-0000-4000-8000-' + String(indice).padStart(12, '0'),
    source_index: indice,
    external_team_id: equipe,
    external_player_id: jogador,
    group: grupo,
    event_type: tipo,
    period: 1,
    timestamp_ms: minuto * 60_000,
    start_location: localizacao,
  };
}

const acoes = [
  acao(405, franca, mbappe, 'duels', 'Duel', 4, { x: 85, y: 57 }),
  acao(407, argentina, messi, 'pressure', 'Pressure', 6, { x: 34, y: 22 }),
  acao(411, argentina, diMaria, 'recoveries', 'Interception', 10, null),
  acao(413, argentina, diMaria, 'recoveries', 'Ball Recovery', 12, { x: 76, y: 34 }),
  acao(415, franca, giroud, 'pressure', 'Pressure', 14, { x: 60, y: 40 }),
];

test.beforeEach(async ({ page }) => {
  await simularPartidaComChutes(page);
  await page.route(rotaMapa + '?*', route => {
    const query = new URL(route.request().url()).searchParams;
    const grupo = query.get('group');
    const candidatas = acoes.filter(item =>
      item.external_team_id === query.get('team_id') && (grupo === 'all' || item.group === grupo)
    );
    const contagemPorTipo = {};
    for (const item of candidatas) {
      contagemPorTipo[item.event_type] = (contagemPorTipo[item.event_type] || 0) + 1;
    }
    return route.fulfill({
      json: {
        status: 'available',
        data: {
          value: {
            candidate_event_ids: candidatas.map(item => item.external_event_id),
            candidate_counts_by_type: contagemPorTipo,
            points: candidatas.filter(item => item.start_location),
            location_issues: candidatas.filter(item => !item.start_location)
              .map(item => ({ external_event_id: item.external_event_id })),
          },
        },
      },
    });
  });
});

test('abre Defesa e contabiliza ações em revisão na tabela', async ({ page }) => {
  await page.goto(urlPartida);
  const defesa = page.getByRole('button', { name: 'Defesa', exact: true });
  await defesa.click();

  await expect(defesa).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(url => url.searchParams.get('pagina') === 'defesa');
  await expect(page.getByRole('heading', { name: 'Mapa defensivo' })).toBeVisible();
  await expect(page.getByRole('table').getByRole('columnheader')).toHaveText(['Ação', 'Argentina', 'França']);
  await expect(page.getByRole('row', { name: /Total de ações/ }).getByRole('cell')).toHaveText(['3', '2']);
  await expect(page.getByRole('row', { name: /Com coordenadas/ }).getByRole('cell')).toHaveText(['2', '2']);
  await expect(page.getByRole('row', { name: /Interceptação/ }).getByRole('cell')).toHaveText(['1', '0']);
  await expect(page.getByText(/Argentina:.*1 com localização em revisão/)).toBeVisible();
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await expect(campo.getByRole('button')).toHaveCount(3);
  await expect(campo.getByRole('button', { name: /Interceptação/ })).toHaveCount(0);
});

test('agrupa pontos próximos das duas equipes e permite inspecionar os lances', async ({ page }) => {
  await page.goto(urlDefesa);
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  const agrupadas = campo.getByRole('button', { name: '2 ações próximas', exact: true });
  await agrupadas.click();

  const detalhes = page.locator('#defense-events');
  await expect(agrupadas).toHaveAttribute('aria-pressed', 'true');
  await expect(detalhes.getByRole('heading', { name: '2 ações selecionadas' })).toBeVisible();
  await expect(detalhes.getByRole('listitem')).toHaveText([
    '5′ · França · Kylian Mbappé · Duelo',
    '7′ · Argentina · Lionel Messi · Pressão',
  ]);

  const recuperacao = campo.getByRole('button', { name: /Ángel Di María · Recuperação/ });
  await recuperacao.press('Enter');
  await expect(agrupadas).toHaveAttribute('aria-pressed', 'false');
  await expect(recuperacao).toHaveAttribute('aria-pressed', 'true');
  await expect(detalhes.getByRole('listitem')).toHaveText(['13′ · Argentina · Ángel Di María · Recuperação']);
});

test('filtra a tabela e o mapa pelo grupo de ações e recupera o filtro da URL', async ({ page }) => {
  await page.goto(urlDefesa);
  const filtro = page.getByRole('combobox', { name: 'Ações', exact: true });
  await filtro.selectOption({ label: 'Pressão' });

  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await expect(page.getByRole('row', { name: /Total de ações/ }).getByRole('cell')).toHaveText(['1', '1']);
  await expect(campo.getByRole('button')).toHaveCount(2);
  await expect(campo.getByRole('button', { name: /Pressão/ })).toHaveCount(2);
  await expect(page.getByRole('row', { name: /Interceptação/ })).toHaveCount(0);
  await expect(page).toHaveURL(url => url.searchParams.get('acao') === 'pressure');

  await page.reload();
  await expect(filtro).toHaveValue('pressure');
  await expect(campo.getByRole('button', { name: /Pressão/ })).toHaveCount(2);
});

test('consulta apenas a equipe escolhida ao alterar o recorte defensivo', async ({ page }) => {
  await page.goto(urlDefesa);
  await expect(page.getByRole('heading', { name: 'Ações por equipe' })).toBeVisible();

  const equipesConsultadas = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === rotaMapa) equipesConsultadas.push(url.searchParams.get('team_id'));
  });
  await page.getByRole('combobox', { name: 'Equipe', exact: true }).selectOption({ label: 'França' });

  await expect(page.getByRole('table').getByRole('columnheader')).toHaveText(['Ação', 'França']);
  await expect(page.getByRole('group', { name: 'Campo de jogo' }).getByRole('button', { name: /França/ }))
    .toHaveCount(2);
  expect(equipesConsultadas).toEqual([franca]);
});

test('mostra o recorte indisponível de uma equipe e mantém a outra no mapa', async ({ page }) => {
  await page.route(rotaMapa + '?*', route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get('team_id') === franca) {
      return route.fulfill({ json: { status: 'unavailable', data: null } });
    }
    return route.fallback();
  });
  await page.goto(urlDefesa);

  await expect(page.getByText(/França: recorte indisponível/)).toBeVisible();
  await expect(page.getByRole('row', { name: /Total de ações/ }).getByRole('cell')).toHaveText(['3', '—']);
  await expect(page.getByRole('group', { name: 'Campo de jogo' }).getByRole('button', { name: /Argentina/ }))
    .toHaveCount(2);
});

test('exporta o mapa defensivo com a ação selecionada em destaque', async ({ page }) => {
  await page.goto(urlDefesa);
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await campo.getByRole('button', { name: /Ángel Di María · Recuperação/ }).click();

  const exportar = page.getByLabel('Exportar mapa defensivo');
  const [svg] = await Promise.all([
    page.waitForEvent('download'),
    exportar.getByRole('button', { name: 'SVG' }).click(),
  ]);
  expect(svg.suggestedFilename()).toBe('mapa-defensivo.svg');
  const conteudoSvg = await readFile(await svg.path(), 'utf8');
  expect(conteudoSvg).toContain('Mapa defensivo');
  expect(conteudoSvg).toMatch(/<circle\b[^>]*data-defense-ring=""[^>]*visibility="visible"/);
});
