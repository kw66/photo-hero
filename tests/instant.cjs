const assert = require("node:assert/strict");

module.exports = async function checkInstantBattle(page) {
  const read = fn => page.evaluate(fn);
  await read(() => {
    resetGame();
    enterTowerFromIntro();
    state.battleSpeed = 8;
    render();
  });
  assert.ok(await page.isHidden("#finishBattleBtn"));
  await page.locator(".enemy-select-card").first().click();
  await page.click("#attackBtn");
  await page.click("#finishBattleBtn");
  const result = () => read(() => [state.floor, state.player.hp, getFilmCount(), state.runKills.total,
    state.battleSpeed, state.autoBattleTimer, state.floorAdvanceTimer, state.battleReports.filter(r=>r.type==="battle").length]);
  assert.deepEqual(await result(), [2,59,3.1,1,8,0,0,1]);
  await page.waitForTimeout(420);
  assert.deepEqual(await result(), [2,59,3.1,1,8,0,0,1]);
  assert.ok(await page.isHidden("#finishBattleBtn"));

  await read(() => {
    resetGame();
    enterTowerFromIntro();
    beginBattle([state.enemies[0]]);
    resolveBattleAction();
    resolveBattleAction();
    saveGame();
  });
  await page.reload();
  await page.waitForSelector("body:not(.is-booting)");
  assert.equal(await page.innerText("#attackBtn"), "继续战斗");
  await page.click("#finishBattleBtn");
  assert.deepEqual((await result()).slice(0,4), [2,59,3.1,1]);

  // 一回合可能有多条记录。用二连击打满守门层，逐行核对中途续战和战后存档。
  const { expected, partial } = await read(() => {
    resetGame();
    const hooks = window.__photoHeroTestHooks;
    hooks.setFloor(10);
    hooks.addSpecialItem("doubleStrikeSpeedDown");
    state.player.baseAtk = 0;
    state.player.baseDef = 1000;
    const enemies = getAliveCombatEnemies();
    const expected = forecastBattle(enemies.map(e => e.id), { details: true }).summary.details;
    beginBattle(enemies);
    for (let i = 0; i < 117; i++) resolveBattleAction();
    saveGame();
    return { expected, partial: state.currentBattle.details };
  });
  assert.ok(expected.length > 200);
  assert.match(partial[0], /^第1回合/);
  assert.deepEqual(partial, expected.slice(0, partial.length));
  await page.reload();
  await page.waitForSelector("body:not(.is-booting)");
  assert.deepEqual(await read(() => state.currentBattle.details), partial);
  await page.click("#finishBattleBtn");
  const lastReport = () => read(() => state.battleReports.find(r => r.type === "battle").details);
  const completed = await lastReport();
  assert.deepEqual(completed.slice(0, -1), expected);
  assert.match(completed.at(-1), /^第200回合.*撑过强敌/);
  await page.reload();
  await page.waitForSelector("body:not(.is-booting)");
  assert.deepEqual(await lastReport(), completed);
  await read(() => {
    beginBattle([getAliveCombatEnemies()[0]]);
    saveGame();
  });
  await page.reload();
  await page.waitForSelector("body:not(.is-booting)");
  assert.equal(await read(() => retreatCurrentBattle()), true);
  assert.deepEqual(await lastReport(), completed);
  console.log("ok  200 回合连击战报、中途续战、战后读档与下一战撤退");

  // 在完全相同的回合中途分叉，对比实际战报、升级、掉落和后续楼层。
  const pairs = await read(() => {
    const run = (tag, instant) => {
      resetGame();
      const floor = {boss:30, timeout:10, retry:40, clear:40}[tag] || 1;
      window.__photoHeroTestHooks.setFloor(floor);
      if (tag === "hidden") enterHiddenLayer(4,40);
      if (floor === 40) markHiddenLayerResolved(4,true);
      if (tag === "retry" || tag === "timeout") {
        state.player.baseDef = 1000;
        state.player.baseAtk = 0;
      } else if (tag === "defeat") state.player.hp = 1;
      else {
        state.player.baseDef = 30;
        state.player.baseAtk = tag === "clear" ? 80 : 32;
        if (tag === "clear") state.player.baseSpeed = 30;
        state.formProgress.hp.kills = 9;
      }
      beginBattle(getAliveCombatEnemies());
      if (resolveBattleAction()) throw Error("需在交战中使用立即结算 " + tag);
      if (instant) {
        const token = state.hitEffectToken;
        finishBattleNow();
        finishBattleNow();
        if (state.hitEffectToken !== token) throw Error("立即结算重播了受击动作");
      } else {
        while (!resolveBattleAction()) {}
        if (state.floorAdvanceTimer) {
          stopBattleTimers();
          advanceFloor();
        }
      }
      const report = state.battleReports.find(r=>r.type === "battle");
      return {floor:state.floor, hp:state.player.hp, shield:state.player.shield, film:getFilmCount(), kills:state.runKills,
        level:getHeroFormLevel(), result:report?.result, lines:report?.details, reward:state.bossReward?.options.length,
        rescued:hasRescuedPrincess(), clear:state.gameClear, ending:state.careerSummary?.snapshot?.trueEnding,
        active:!!state.currentBattle, timer:state.autoBattleTimer || state.floorAdvanceTimer,
        achievements:state.achievements.done, feats:report?.feats};
    };
    return ["multi","defeat","boss","timeout","hidden","retry","clear"].map(tag => [tag,run(tag,false),run(tag,true)]);
  });
  for (const [tag, normal, instant] of pairs) assert.deepEqual(instant,normal,tag);
  const cases = Object.fromEntries(pairs.map(([tag,,actual])=>[tag,actual]));
  assert.equal(cases.multi.kills.total,3);
  assert.equal(cases.defeat.result,"defeat");
  assert.equal(cases.boss.reward,3);
  assert.equal(cases.timeout.result,"boss-timeout");
  assert.equal(cases.hidden.rescued,true);
  assert.equal(cases.retry.clear,false);
  assert.equal(cases.clear.ending,true);
  await read(() => resetGame());
  console.log("ok  立即结算、读档续战、连点、战败、进化、首领、救援、超时和塔顶结局");
};
