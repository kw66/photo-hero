// 预估、分解、战报与塔史的联动。数值全部由游戏原有的战斗与补给规则产生。
const assert = require("node:assert/strict");

module.exports = async function checkBattleUi(page) {
  const read = fn => page.evaluate(fn);
  const click = selector => page.locator(selector).first().click();
  const close = async () => {
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !els.forecastDialog.open);
  };
  const wish = (slot, seed) => page.evaluate(([index, n]) => {
    state.selectedSlotIndex = index;
    state.selectedItemId = "";
    const previous = Math.random;
    try {
      Math.random = () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296);
      wishForRandomEquipment();
      els.wishChoices.firstElementChild.click();
      els.wishConfirm.click();
    } finally {
      Math.random = previous;
    }
  }, [slot, seed]);
  await page.setViewportSize({width:390, height:844});
  await read(() => {
    resetGame();
    state.playMode = "random";
    enterTowerFromIntro();
    state.selectedEnemyIds = state.enemies.slice(0,2).map(enemy => enemy.id);
  });
  await wish(0,405);
  assert.match(await page.innerText("#analyzePhotoBtn"),/重抽/);
  assert.match(await page.innerText("#gearImpact"),/51 血[\s\S]*会倒下/);
  const snap = () => read(() => JSON.stringify([state.player, state.inventory, getFilmCount(), state.enemies,
    state.selectedEnemyIds, state.runKills, localStorage.getItem(STORAGE_KEYS.save)]));
  const initial = await snap();
  await click("#discardItemBtn");
  assert.equal(await page.innerText("#discardItemBtn"),"保留");
  assert.ok(await page.isVisible("#confirmDismantleBtn"));
  await click("#discardItemBtn");
  assert.equal(await snap(),initial);
  await wish(6,548);
  assert.equal(await page.innerText(".ref-effect i"),"01");
  assert.equal(await page.innerText(".ref-slot"),"01");
  await click('[data-slot="01"]');
  await click("#discardItemBtn");
  await click('[data-slot="07"]');
  assert.equal(await page.locator(".ref-slot").count(),0);
  assert.match(await page.innerText("#gearImpact"),/52 血[\s\S]*会倒下/);
  await read(() => { state.filmRolls=0; state.filmShards=2; render(); });
  assert.match(await page.innerText(".supply-gap"),/0\.1 祈愿星/);
  await click("#discardItemBtn");
  await click("#confirmDismantleBtn");
  assert.deepEqual(await read(() => [state.inventory.some(Boolean),getFilmCount()]),[false,.9]);
  console.log("ok  同名词条接替、试拆不写档、危险分解防连点、重抽差额");

  await read(() => {
    resetGame();
    enterTowerFromIntro();
    state.floor = 9;
    state.enemies = ["slime","skeleton","mage"].map((type,i) => makeEnemy(type,9,i));
    state.selectedEnemyIds = state.enemies.slice(1).map(enemy => enemy.id);
    Object.assign(state.player,{baseAtk:8,baseDef:6,baseSpeed:4});
    state.infoMode = "log";
    render();
    saveGame();
  });
  const before = await snap();
  assert.deepEqual(await page.locator(".enemy-card-result strong").allTextContents().then(arr => arr.map(x => x.slice(0,2))),
    ["单挑","累计","累计"]);
  await click("#battleReadout");
  await click(".round-link");
  assert.equal(await page.locator(".round-focus").count(),1);
  await click(".order-try");
  assert.deepEqual(await page.locator(".order-health span").allTextContents(),["13","55"]);
  await click(".order-back");
  await close();
  assert.equal(await snap(),before);
  await click("#battleReadout");
  await click(".order-try");
  await click(".order-confirm");
  assert.deepEqual(await read(() => getSelectedEnemies().map(e => e.name)),["法师","骷髅"]);
  await click("#attackBtn");
  await page.waitForFunction(() => state.currentBattle && state.autoBattleTimer);
  await click("#finishBattleBtn");
  await page.waitForFunction(() => !state.currentBattle && !state.pendingFloorAdvance);
  await page.reload();
  await page.waitForSelector("body:not(.is-booting)");
  assert.deepEqual(await read(() => {
    const battle = state.battleReports.find(entry => entry.type === "battle");
    const full = getBattleReviewRows(battle).flatMap(row => row.lines);
    return [battle.endHp,battle.forecastHp,JSON.stringify(full)===JSON.stringify(battle.details)];
  }), [55,55,true]);
  await click(".battle-report-toggle");
  assert.match(await page.innerText("#forecastOverview"),/预估 55 血/);
  await close();
  console.log("ok  单挑与累计、关键回合定位、换序试算和实战、读档后战报全量回看");

  await read(() => {
    resetGame();
    enterTowerFromIntro();
    state.selectedEnemyIds = state.enemies.map(enemy => enemy.id);
    beginBattle(getSelectedEnemies());
    render();
    els.fleeBtn.click();
    els.fleeBtn.click();
  });
  assert.deepEqual(await read(() => [state.floor,!!state.currentBattle,els.fleeBtn.getAttribute("aria-disabled")]),[1,false,"true"]);
  await page.waitForFunction(() => !els.fleeBtn.hasAttribute("aria-disabled"));
  await read(() => { enterHiddenLayer(4,31); render(); });
  const rescueState = () => read(() => [
    Array.from(els.enemyField.children, card => card.querySelector(".selection-badge")?.textContent),
    els.attackBtn.textContent, Boolean(state.currentBattle || state.battleStartTimer),
  ]);
  await page.locator("#enemyField .enemy-select-card").last().press("Enter");
  assert.deepEqual(await rescueState(), [["2","✓","1"],"解救",false]);
  assert.ok(await read(() => document.activeElement === els.enemyField.lastElementChild));
  await page.reload();
  await page.waitForSelector("body:not(.is-booting)");
  assert.deepEqual(await rescueState(), [["2","✓","1"],"解救",false]);
  await click("#enemyField .is-npc-card");
  assert.deepEqual(await rescueState(), [["1","✓","2"],"解救",false]);
  await click("#fleeBtn");
  assert.match(await page.innerText("#leaveWarning"),/真结局/);
  await page.keyboard.press("Escape");
  assert.ok(await read(() => isHiddenLayerActive()));
  await click("#fleeBtn");
  await page.locator("#leaveConfirm").press("Enter");
  assert.equal(await read(() => isHiddenLayerActive()),false);
  await read(() => {
    resetGame();
    enterTowerFromIntro();
    state.filmRolls = 2;
    state.filmShards = 7;
    state.floor = 10;
    startBossRewardChoice(10);
    state.bossReward.options = ["filmFlat","filmPercent","valueMax"].map(type => getBossRewardCatalog().find(x => x.type === type));
    selectBossReward(1);
  });
  assert.equal(await page.innerText("#attackBtn"), "领取 +1.4");
  await click("#attackBtn");
  assert.equal(await read(() => getFilmCount()),4.1);
  console.log("ok  撤退连点保护、救援全选换序与读档、放弃救援前确认和奖励取整预览");

  await read(() => {
    resetGame();
    state.playMode = "random";
    enterTowerFromIntro();
    state.selectedEnemyIds = state.enemies.map(enemy => enemy.id);
    state.player.shield = 0;
    state.infoMode = "log";
    beginBattle(getSelectedEnemies());
    finishBattleNow();
  });
  assert.equal(await page.innerText("#attackBtn"), "回看战报");
  await click("#attackBtn");
  assert.match(await page.innerText("#forecastOverview"),/护盾 3 → 0/);
  assert.match(await page.innerText("#forecastSteps"),/勇者倒下/);
  await close();
  assert.ok(await read(() => isCareerSummaryOpen()));
  await read(() => {
    const sample = makeVisionTestImage();
    const snapshot = state.careerSummary.snapshot;
    snapshot.allItems = [
      { name:"旅人的伞", sourceMode:"drawing", image:sample },
      { name:"盾牌", sourceMode:"photo", image:sample },
    ];
  });
  await click("#analyzePhotoBtn");
  const waitForPreview = () => page.waitForFunction(() => byId("shareDialog").open && !byId("shareSave").disabled);
  await waitForPreview();
  await read(() => {
    for (let i=0;i<3;i++) byId("shareHidePictures").click();
  });
  await waitForPreview();
  assert.deepEqual(await read(async () => {
    const summary = state.careerSummary;
    const snapshot = cloneSerializable(summary.snapshot);
    snapshot.allItems.forEach(item => { item.image = ""; });
    const masked = await makeCareerSummaryImage(summary,snapshot,{hidePictures:true});
    return [masked === byId("sharePreview").src, summary.snapshot.allItems.every(item => !!item.image)];
  }),[true,true]);
  await click("#shareDialog .dialog-close");
  console.log("ok  战败回看、开战护盾和导出隐去照片画作，反复切换不会错用旧预览");
};
