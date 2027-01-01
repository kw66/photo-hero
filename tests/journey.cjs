// 这些用例在 offline.cjs 已经拦截网络的临时页面内运行。
const assert = require("node:assert/strict");

module.exports = async function checkJourney(page) {
  const read = fn => page.evaluate(fn);
  const reload = async () => {
    await page.reload();
    await page.waitForSelector("body:not(.is-booting)");
  };
  const timing = await read(() => {
    resetGame();
    enterTowerFromIntro();
    const ids = state.enemies.slice(0, 2).map(enemy => enemy.id);
    const logs = forecastBattle(ids, { details: true }).summary.details;
    beginBattle(state.enemies.slice(0, 2));
    for (let i = 0; i < 19; i++) resolveBattleAction();
    const after = state.battleClock.enemies[0].time;
    const beforeHp = state.player.hp;
    resolveBattleAction();
    const hpLost = beforeHp - state.player.hp;
    // 双方互不破防，确保第 100 次行动确实发生。
    resetGame();
    enterTowerFromIntro();
    state.player.baseDef = 100;
    state.enemies[0].def = 100;
    const full = forecastBattle([state.enemies[0].id], { details: true }).summary;
    return [logs.find(t => t.startsWith("第20回合")), after, hpLost, full.result, full.details.at(-1)];
  });
  assert.match(timing[0], /史莱姆进攻/);
  assert.deepEqual(timing.slice(1,4), [3.5,5,"timeout"]);
  assert.match(timing[4], /^第100回合/);
  assert.equal(await read(() => {
    resetGame();
    enterTowerFromIntro();
    const slime = state.enemies[0];
    // 人工边界，只保留最后一次行动；最后一击的击杀优先于超时。
    beginBattle([slime]);
    state.battleClock.round = state.currentBattle.roundLimit;
    slime.hp = 1;
    resolveBattleAction();
    return state.battleReports.find(e => e.type === "battle")?.result;
  }), "victory");
  const nextHit = await read(() => {
    resetGame();
    enterTowerFromIntro();
    state.player.baseAtk = 60;
    state.player.baseSpeed = 3;
    state.enemies = [makeEnemy("warrior",32,0),makeEnemy("golem",32,1)];
    beginBattle(state.enemies);
    resolveBattleAction();
    resolveBattleAction();
    return [getBattleStats().speed, state.battleClock.hero, state.battleClock.enemies[0].time];
  });
  assert.deepEqual(nextHit,[3,1+1/3,1]);
  console.log("ok  多选出手顺序、压制解除、回合上限与最后一击");

  await read(() => {
    resetGame();
    enterTowerFromIntro();
    state.player.hp = 30;
    render();
  });
  await page.click(".hero-form-card");
  assert.match(await page.locator("#formHint").innerText(), /至少要有 31/);
  assert.equal(await page.locator('[data-form-id="attack"]').isDisabled(), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#secondaryArea").isVisible(), false);
  const reward = await read(() => {
    state.filmRolls = 1;
    state.filmShards = 3;
    const option = getBossRewardCatalog().find(o => o.type === "filmPercent");
    const before = getFilmCount();
    applyBossReward(option);
    return [option.desc, normalizeFilmAmount(getFilmCount() - before)];
  });
  assert.match(reward[0], /0\.7/);
  assert.equal(reward[1], 0.7);
  console.log("ok  残血形态提示与补给预览");

  // 用游戏生成的装备和临时字符串模拟高细节图的存档体积，不读取真实照片。
  const saved = await read(() => {
    resetGame();
    state.playMode = "random";
    enterTowerFromIntro();
    state.inventory = Array.from({length:10}, (_, i) => ({
      ...makeRandomEquipment(), id: "test-" + i,
      fullImage: "fixture-" + i + "-" + "x".repeat(275000), appraisalImage: "",
    }));
    state.latestItem = state.inventory[9];
    state.selectedEnemyIds = [state.enemies[0].id];
    beginBattle(getSelectedEnemies());
    saveGame();
    const raw = localStorage.getItem(STORAGE_KEYS.save);
    return [raw.length, raw.split("fixture-").length - 1, els.saveWarning.hidden];
  });
  assert.ok(saved[0] < 3400000);
  assert.deepEqual(saved.slice(1), [10,true]);
  await reload();
  assert.deepEqual(await read(() => [
    state.battleSnapshot.inventory[8].fullImage === state.inventory[8].fullImage,
    state.battleSnapshot.inventory[8].fullImage.startsWith("fixture-8-"),
    state.latestItem.id, state.enemyFaceDownIds.size, els.battleReadout.textContent.includes("暂停"),
  ]), [true,true,"test-9",2,true]);
  await page.click("#fleeBtn");
  assert.deepEqual(await read(() => [
    state.inventory.every((item,i) => item.fullImage.startsWith("fixture-" + i + "-")),
    state.enemyFaceDownIds.size, state.currentBattle,
  ]), [true,0,null]);
  assert.deepEqual(await read(() => {
    resetGame();
    const old = localStorage.getItem(STORAGE_KEYS.save);
    state.log = ["x".repeat(6000000)];
    const wrote = saveGame();
    const warning = !els.saveWarning.hidden;
    const unchanged = old === localStorage.getItem(STORAGE_KEYS.save);
    state.log = [];
    saveGame();
    return [wrote, warning, unchanged, els.saveWarning.hidden];
  }), [false,true,true,true]);
  console.log("ok  十格战斗快照、读档牌面、撤退原图、容量不足保护");

  const ending = await read(async () => {
    resetGame();
    state.playMode = "random";
    enterTowerFromIntro();
    wishForRandomEquipment();
    els.wishChoices.firstElementChild.click();
    els.wishConfirm.click();
    const original = state.inventory[0].fullImage;
    const result = [];
    for (const mode of ["clear","defeat"]) {
      state.gameClear = mode === "clear";
      state.player.hp = state.gameClear ? 60 : 0;
      state.floor = state.gameClear ? 40 : 13;
      state.careerSummary = buildLocalCareerSummary(mode);
      state.infoMode = "item";
      render();
      const disabled = [els.savePhotoBtn.disabled,els.discardItemBtn.hidden,els.analyzePhotoBtn.hidden];
      setHeroForm("angry");
      result.push([isEquipmentLocked(),dismantleSelectedItem(), state.player.formId, ...disabled]);
      showCareerSummary();
      const img = await __photoHeroTestHooks.makeCareerSummaryImageForTest();
      if (!img.startsWith("data:image/png;")) throw Error("塔史图片未生成");
      if (!document.querySelector(".career-item-name")?.offsetWidth) throw Error("塔史装备名不可见");
      if (state.inventory[0].fullImage !== original) throw Error("导出覆盖原图");
    }
    return result;
  });
  assert.deepEqual(ending, Array(2).fill([true,false,"hp",false,true,true]));
  assert.equal(await read(() => {
    const c = document.createElement("canvas").getContext("2d");
    c.font = "25px sans-serif";
    const text = "守塔人把三张补给牌留在了门口。".repeat(18);
    const lines = layoutCareerParagraph(c,text,720);
    return lines.join("") === text && lines.every(line => !/^[，。]/.test(line));
  }), true);
  console.log("ok  结局只读、塔史导出和长文排版");
};
