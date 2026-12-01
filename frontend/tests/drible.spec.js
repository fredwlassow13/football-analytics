const { readFile } = require('node:fs/promises');
const { expect, test } = require('playwright/test');
const {
  argentina, franca, messi, diMaria, mbappe, giroud,
  rotaAnalise, urlPartida, simularPartidaComChutes,
} = require('./fixtures/partida-com-chutes');

const urlDrible = urlPartida + '&pagina=drible';

function drible(indice, equipe, jogador, periodo, minuto, resultado, localizacao) {
  return {
    external_event_id: '00000000-0000-4000-8000-' + String(indice).padStart(12, '0'),
    external_team_id: equipe,
    external_player_id: jogador,
    period: periodo,
    timestamp_ms: minuto * 60_000,
    start_location: localizacao,
    dribble: { outcome: resultado },
  };
}

const eventos = [
  drible(501, argentina, messi, 1, 6, 'complete', { x: 34, y: 22 }),
  drible(502, franca, mbappe, 1, 8, 'incomplete', { x: 85, y: 57 }),
  drible(503, argentina, diMaria, 1, 11, 'incomplete', null),
  drible(504, argentina, diMaria, 2, 4, 'complete', { x: 74, y: 18 }),
  drible(505, franca, giroud, 2, 9, 'complete', { x: 62, y: 42 }),
];

function eventosDoRecorte(query) {
  const equipe = query.get('team_id');
  const jogador = query.get('player_id');
  const periodo = query.get('period');
  return eventos.filter(evento =>
    (!equipe || evento.external_team_id === equipe) &&
    (!jogador || evento.external_player_id === jogador) &&
    (!periodo || String(evento.period) === periodo)
  );
}

test.beforeEach(async ({ page }) => {
  await simularPartidaComChutes(page);
  await page.route(
    url => url.pathname === rotaAnalise + '/events' && url.searchParams.get('event_type') === 'Dribble',
    route => {
      const items = eventosDoRecorte(new URL(route.request().url()).searchParams);
      return route.fulfill({ json: { items, total: items.length, limit: 500, offset: 0 } });
    },
  );
  await page.route(
    url => url.pathname === rotaAnalise + '/summary' && url.searchParams.get('view') === 'dribbles',
    route => {
      const query = new URL(route.request().url()).searchParams;
      const equipe = query.get('team_id');
      const items = eventosDoRecorte(query);
      const rows = (equipe ? [equipe] : [argentina, franca]).map(team_id => {
        const tentativas = items.filter(evento => evento.external_team_id === team_id);
        const completos = tentativas.filter(evento => evento.dribble.outcome === 'complete').length;
        return {
          team_id,
          player_id: query.get('player_id'),
          values: [
            { metric_id: 'dribbles.attempted', value: tentativas.length },
            { metric_id: 'dribbles.completed', value: completos },
            { metric_id: 'dribbles.incomplete', value: tentativas.length - completos },
            {
              metric_id: 'dribbles.completion_pct',
              value: tentativas.length ? 100 * completos / tentativas.length : null,
              unit: 'percent',
              status: tentativas.length ? 'available' : 'not_applicable',
            },
          ],
        };
      });
      return route.fulfill({ json: { rows } });
    },
  );
});

test('abre Drible e mostra as métricas e a cobertura de localização de cada lance', async ({ page }) => {
  await page.goto(urlPartida);
  const aba = page.getByRole('button', { name: 'Drible', exact: true });
  await aba.click();

  await expect(aba).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(url => url.searchParams.get('pagina') === 'drible');
  await expect(page.getByRole('heading', { name: 'Mapa de dribles' })).toBeVisible();
  await expect(page.getByRole('table').getByRole('columnheader')).toHaveText(['Indicador', 'Argentina', 'França']);
  await expect(page.getByRole('row', { name: /^Tentativas/ }).getByRole('cell')).toHaveText(['3', '2']);
  await expect(page.getByRole('row', { name: /^Completos/ }).getByRole('cell')).toHaveText(['2', '1']);
  await expect(page.getByRole('row', { name: /^Incompletos/ }).getByRole('cell')).toHaveText(['1', '1']);
  await expect(page.getByRole('row', { name: /^Aproveitamento/ }).getByRole('cell')).toHaveText(['66,67%', '50%']);
  await expect(page.getByText(/4 no mapa · 1 com localização em revisão/)).toBeVisible();
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await expect(campo.getByRole('button')).toHaveCount(3);
  await expect(campo.getByRole('button', { name: /12′.*Ángel Di María/ })).toHaveCount(0);
});

test('inspeciona dribles próximos de equipes diferentes e troca o lance selecionado', async ({ page }) => {
  await page.goto(urlDrible);
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  const agrupados = campo.getByRole('button', { name: '2 eventos próximos', exact: true });
  await agrupados.click();

  const lances = page.locator('#dribble-events');
  await expect(lances.getByRole('heading', { name: 'Lances selecionados' })).toBeVisible();
  await expect(agrupados).toHaveAttribute('aria-pressed', 'true');
  await expect(lances.getByRole('listitem')).toHaveText([
    '7′ · Argentina · Lionel Messi · Completo',
    '9′ · França · Kylian Mbappé · Incompleto',
  ]);

  const individual = campo.getByRole('button', { name: /Olivier Giroud · Completo/ });
  await individual.press('Enter');
  await expect(individual).toHaveAttribute('aria-pressed', 'true');
  await expect(agrupados).toHaveAttribute('aria-pressed', 'false');
  await expect(lances.getByRole('listitem')).toHaveText(['55′ · França · Olivier Giroud · Completo']);
});

test('filtra apenas o mapa por resultado e mantém o filtro ao recarregar', async ({ page }) => {
  await page.goto(urlDrible);
  const filtro = page.getByRole('combobox', { name: 'Resultado no mapa' });
  await filtro.selectOption({ label: 'Incompletos' });

  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await expect(campo.getByRole('button')).toHaveCount(1);
  await expect(campo.getByRole('button', { name: /Kylian Mbappé · Incompleto/ })).toBeVisible();
  await expect(page.getByText(/1 no mapa · 1 com localização em revisão/)).toBeVisible();
  await expect(page.getByRole('row', { name: /^Tentativas/ }).getByRole('cell')).toHaveText(['3', '2']);
  await expect(page.getByRole('row', { name: /^Completos/ }).getByRole('cell')).toHaveText(['2', '1']);
  await expect(page).toHaveURL(url => url.searchParams.get('resultado') === 'incomplete');

  await page.reload();
  await expect(filtro).toHaveValue('incomplete');
  await expect(campo.getByRole('button')).toHaveCount(1);
  await filtro.selectOption({ label: 'Completos' });
  await expect(campo.getByRole('button', { name: / · Completo$/ })).toHaveCount(3);
});

test('aplica o recorte de jogador e período à tabela e explica por que o mapa fica vazio', async ({ page }) => {
  await page.goto(urlDrible);
  await page.getByRole('combobox', { name: 'Jogador', exact: true }).selectOption({ label: 'Ángel Di María' });
  const tentativas = page.getByRole('row', { name: /^Tentativas/ }).getByRole('cell');
  await expect(page.getByRole('table').getByRole('columnheader')).toHaveText(['Indicador', 'Ángel Di María']);
  await expect(tentativas).toHaveText(['2']);

  await page.getByRole('combobox', { name: 'Períodos', exact: true }).selectOption({ label: '1º tempo' });
  await expect(tentativas).toHaveText(['1']);
  await expect(page.getByRole('row', { name: /^Incompletos/ }).getByRole('cell')).toHaveText(['1']);
  await expect(page.getByText(/Nenhum drible com coordenadas no recorte · 1 com localização em revisão/))
    .toBeVisible();
  await expect(page.getByRole('group', { name: 'Campo de jogo' }).getByRole('button')).toHaveCount(0);
});

test('exporta em SVG o mapa filtrado com o drible selecionado em destaque', async ({ page }) => {
  await page.goto(urlDrible + '&resultado=incomplete');
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await campo.getByRole('button', { name: /Kylian Mbappé · Incompleto/ }).click();

  const exportar = page.getByLabel('Exportar mapa de dribles');
  const [svg] = await Promise.all([
    page.waitForEvent('download'),
    exportar.getByRole('button', { name: 'SVG' }).click(),
  ]);
  expect(svg.suggestedFilename()).toBe('mapa-de-dribles.svg');
  const conteudo = await readFile(await svg.path(), 'utf8');
  expect(conteudo).toContain('Incompletos');
  expect(conteudo).toContain('Kylian Mbappé');
  expect(conteudo).not.toContain('Lionel Messi');
  expect(conteudo).toMatch(/<circle\b[^>]*data-action-ring=""[^>]*visibility="visible"/);
});
