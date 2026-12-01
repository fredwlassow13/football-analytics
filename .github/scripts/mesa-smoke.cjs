const assert = require('node:assert/strict');
const {chromium} = require('playwright');

const fixtures = [
  {id:'normal', stage:'Group Stage', periods:[1,2], home_score:2, away_score:0},
  {id:'red-card', stage:'Group Stage', periods:[1,2], home_score:0, away_score:2},
  {id:'final', stage:'Final', periods:[1,2,3,4], home_score:3, away_score:3, shootout:{home:4,away:2}},
  {id:'shootout', stage:'Round of 16', periods:[1,2], home_score:0, away_score:0, shootout:{home:3,away:0}},
].map((match) => ({
  competition_id:'world-cup', competition_name:'FIFA World Cup', season_id:'2022', season_name:'2022',
  match_date:'2022-12-18', home_team_name:'Home', away_team_name:'Away', home_statsbomb_team_id:'1',
  away_statsbomb_team_id:'2', ...match,
}));

const clubMatch = {...fixtures[0], id:'club', competition_id:'league', competition_name:'Liga',
  season_id:'2024', season_name:'2024', stage:'Regular Season'};
const allMatches = [...fixtures, clubMatch];

async function main() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const uncaught = [];
    page.on('pageerror', (error) => uncaught.push(error.message));
    await page.route('**/api/v1/matches**', async (route) => {
      const url = new URL(route.request().url());
      const [, id, , resource] = url.pathname.replace('/api/v1/matches', '').split('/');
      const match = allMatches.find((item) => item.id === id);
      const entities = [
        {team_id:1, team_name:'Home', lineup:[{player_id:1, player_name:'Goalkeeper'}]},
        {team_id:2, team_name:'Away', lineup:[]},
      ];
      if (id === 'seasons') return route.fulfill({json:[fixtures[0], clubMatch]});
      if (!id) {
        const items = url.searchParams.has('preferred') ? [fixtures[2]] :
          allMatches.filter((item) => item.season_id === url.searchParams.get('season_id'));
        return route.fulfill({json:{items,limit:100,total:items.length}});
      }
      if (!resource) return route.fulfill({json:match});
      const context = {source:{available_periods:match.periods}, entities, goalkeeper_player_ids:['1']};
      if (resource === 'context') return route.fulfill({json:context});
      if (resource === 'summary') {
        assert.ok(url.searchParams.get('view'));
        return route.fulfill({json:{...context, rows:[]}});
      }
      if (resource === 'events') {
        const items = id === 'normal' ? [{
          external_event_id:'goal', external_team_id:'1', external_player_id:'1',
          period:2, timestamp_ms:53_000, start_location:{x:106,y:46.7},
          end_location:{x:119.9,y:35.8,z:0.2}, shot:{outcome:'goal',statsbomb_xg:0.11},
        }] : [];
        return route.fulfill({json:{items,total:items.length}});
      }
      if (resource === 'xg-evolution') {
        return route.fulfill({json:{
          series:[], period_boundaries:[], match_duration_ms:match.periods.length === 4 ? 7_200_000 : 5_400_000,
        }});
      }
      if (resource === 'pass-network-windows' && id === 'red-card') {
        const players = Array.from({length:10}, (_,i) => ({external_player_id:String(i + 1),shirt_number:i + 1}));
        return route.fulfill({json:{items:[{
          lineup:{window:{period:2,number_in_period:1,start_elapsed_ms:2_700_000,end_elapsed_ms:5_400_000},players},
          nodes:[],connections:[],
        }]}});
      }
      throw new Error('Unexpected request ' + url.href);
    });
    await page.route('**/api/v1/seasons/**/dribbles', (route) => route.fulfill({json:{
      matches:1,covered_matches:1,teams:[{team_id:'1',name:'Home',scheduled_matches:1,
        covered_matches:1,points:[{match_id:'club',date:'2022-12-18',opponent:'Away',
          attempted:8,completed:4,elapsed_ms:7_200_000}]}],
    }}));
    const base = process.env.MESA_SMOKE_URL || 'http://127.0.0.1:8765/';
    for (const match of fixtures) {
      await page.goto(base + '?match=' + match.id);
      await page.locator('#study').waitFor();
      await page.locator('#match-picker').waitFor();
      assert.equal(await page.locator('#period option').count(), match.periods.length + 1);
      assert.equal(await page.locator('#shootout').isVisible(), Boolean(match.shootout));
      if (match.shootout) {
        assert.match(await page.locator('#shootout').textContent(),
          new RegExp(match.shootout.home + '–' + match.shootout.away));
      }
      if (match.id === 'normal') {
        await page.locator('[data-page=attack]').click();
        await page.locator('#attack-views [data-goal-view=goal]').click();
        await page.locator('[data-goal-point]').press('Enter');
        assert.match(await page.locator('#attack-goal-details li').textContent(),
          /X 119,9.*ponto de cruzamento da linha indisponível/);
      }
      if (match.id === 'red-card') {
        await page.locator('[data-page=passes]').click();
        await page.locator('#passes').waitFor();
        await page.locator('[data-passes-view=network]').click();
        await page.locator('#passes-roster summary').click();
        assert.equal(await page.locator('#passes-roster li').count(),10);
      }
    }
    await page.locator('#match-picker summary').click();
    await page.locator('#match-competition').selectOption('league');
    await page.locator('#match-choice option[value=club]').waitFor({state:'attached'});
    assert.equal(await page.locator('#match-season').inputValue(), '2024');
    await page.locator('#match-picker-form button').click();
    await page.waitForURL('**/?match=club');
    await page.locator('#study').waitFor();
    assert.match(await page.locator('#match-meta').textContent(), /Liga · 2024/);
    await page.locator('#teams-link').click();
    await page.locator('#team-study').waitFor();
    assert.equal(await page.locator('#dribble-ranking tbody td').nth(1).textContent(),'8');
    await page.locator('#rate').selectOption('90');
    assert.equal(await page.locator('#dribble-ranking tbody td').nth(1).textContent(),'6');
    await page.locator('#team-games a').click();
    await page.waitForURL('**/?match=club&pagina=drible');
    assert.deepEqual(uncaught,[]);
  } finally {
    await browser.close();
  }
}
main().catch((error) => {console.error(error); process.exitCode = 1;});
