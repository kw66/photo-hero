// 使用游戏本身的祈愿入口和本地存档，全程不需要鉴定服务。
const assert = require("node:assert/strict");

module.exports = async function checkWish(page) {
  const read = fn => page.evaluate(fn);
  const click = selector => page.locator(selector).first().click();
  const cards = page.locator("#wishDialog[open] .wish-card");
  const status = () => read(() => [getFilmCount(), state.inventory.filter(Boolean).length, els.wishDialog.open]);
  const choices = () => read(() => state.wishOptions);
  await page.setViewportSize({ width: 1280, height: 720 });
  await read(() => {
    resetGame();
    state.playMode = "random";
    state.tutorial.startModeChosen = true;
    enterTowerFromIntro();
    saveConfig(false);
  });

  // 覆盖所有分值、词条判定的临界点和连续出现重复结果的保底分支。
  const results = await read(() => {
    const prev = Math.random;
    const max = state.photoValueMax;
    const failures = [];
    try {
      state.photoValueMax = 38;
      for (let score = 8; score <= 38; score++) {
        const chance = specialEffectChances[getItemQuality(score).key] / 100;
        for (const roll of [0, .1999, .20, .3999, .40, .9999]) {
          let call = 0;
          Math.random = () => ++call === 4 ? (score - 8 + .5) / 31 : roll;
          const group = createWishOptions();
          const valid = group.every(option => {
            const required = getRandomSpecialRequiredStat(option.specialEffects[0]);
            return scoreItem(option) === score && option.value === score
              && option.specialEffects.length === Number(roll < chance)
              && (!required || option.stats[required] > 0);
          });
          if (!valid || group.length !== 3 || new Set(group.map(wishSignature)).size !== 3
              || !restoreWishOptions(group)) failures.push([score, roll]);
        }
      }
    } finally {
      Math.random = prev;
      state.photoValueMax = max;
    }
    return failures;
  });
  assert.deepEqual(results, []);
  console.log("ok  祈愿 8–38 分同级同分、统一词条概率、属性依赖与重复结果保底");

  await click("#photoActionBtn");
  const first = await choices();
  assert.equal(await cards.count(), 3);
  assert.deepEqual(await status(), [3, 0, true]);
  assert.ok(await page.isDisabled("#wishConfirm"));
  assert.deepEqual(await cards.locator(".wish-name").allTextContents(), first.map(o => o.itemName));
  assert.equal(await cards.locator(".wish-effect").count(), first[0].specialEffects.length * 3);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  assert.equal(await cards.nth(1).getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Escape");
  await page.locator("#wishDialog").waitFor({ state:"hidden" });
  assert.deepEqual(await status(), [3, 0, false]);
  await page.locator(".equipment-slot").nth(3).click();
  await click("#photoActionBtn");
  assert.ok(await page.isDisabled("#wishConfirm"));
  assert.deepEqual(await choices(), first);
  await page.reload();
  await page.waitForSelector("body:not(.is-booting)");
  assert.deepEqual(await status(), [3, 0, false]);
  assert.deepEqual(await choices(), first);
  await page.locator(".equipment-slot").nth(3).click();
  await click("#photoActionBtn");
  await cards.first().click();
  await cards.last().click();
  assert.equal(await page.locator('.wish-card[aria-pressed="true"]').count(), 1);
  assert.deepEqual(await status(), [3, 0, true]);
  await read(() => { els.wishConfirm.click(); els.wishConfirm.click(); });
  assert.deepEqual(await status(), [2, 1, false]);
  const original = await read(() => state.inventory[3]);
  assert.equal(original.itemName, first[2].itemName);
  assert.deepEqual(original.stats, first[2].stats);
  assert.deepEqual(original.specialEffects, first[2].specialEffects);
  assert.equal(await choices(), null);
  console.log("ok  祈愿预览、键盘、取消、换格和刷新保留候选，连点只扣一颗星且只穿一件");

  // 同一件祈愿装备可在另两种模式重抽。差价由原装备品级决定。
  await page.setViewportSize({width:390,height:844});
  await click("#gameModeBtn");
  await click("#analyzePhotoBtn");
  assert.equal(await page.innerText("#wishTitle"), "重抽三选一");
  assert.ok((await page.innerText("#wishCurrent")).includes(original.itemName));
  const next = await choices();
  const cost = { common:.6, rare:.5, epic:.4, legendary:.3 }[original.quality.key];
  assert.equal(await page.innerText("#wishBalance"), "胶卷 2.0 → " + (2-cost).toFixed(1));
  await cards.first().click();
  await click("#wishDialog .dialog-close");
  assert.deepEqual(await status(), [2,1,false]);
  assert.deepEqual(await read(() => state.inventory[3]), original);
  await click("#gameModeBtn");
  await click("#analyzePhotoBtn");
  assert.deepEqual(await choices(), next);
  assert.equal(await page.innerText("#wishBalance"), "画布 2.0 → " + (2-cost).toFixed(1));
  await cards.nth(1).click();
  await click("#wishConfirm");
  assert.deepEqual(await status(), [2-cost,1,false]);
  const replacement = await read(() => state.inventory[3]);
  assert.notEqual(replacement.id, original.id);
  assert.equal(replacement.reappraisedFromId, original.id);
  assert.equal(replacement.sourceMode, "random");
  assert.equal(replacement.itemName, next[1].itemName);
  assert.deepEqual(replacement.stats, next[1].stats);
  assert.deepEqual(replacement.specialEffects, next[1].specialEffects);
  assert.equal(await choices(), null);
  console.log("ok  祈愿装备跨照片、画图模式重抽，取消保留原件，确认在原格替换并只补差价");

  const checks = await read(() => {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.save));
    delete saved.wishOptions;
    localStorage.setItem(STORAGE_KEYS.save, JSON.stringify(saved));
    loadSave();
    const legacy = !state.wishOptions && state.inventory[3]?.id === saved.inventory[3].id;
    switchHeroMode("random");
    state.selectedSlotIndex = 0;
    const before = getFilmCount();
    wishForRandomEquipment();
    const group = state.wishOptions;
    els.wishChoices.firstElementChild.click();
    state.selectedSlotIndex = 3;
    els.wishConfirm.click();
    const stale = getFilmCount() === before && !state.inventory[0] && state.inventory[3]?.id === saved.inventory[3].id;
    state.selectedSlotIndex = 0;
    wishForRandomEquipment();
    els.wishChoices.firstElementChild.click();
    state.filmRolls = 0;
    state.filmShards = 0;
    els.wishConfirm.click();
    const insufficient = !state.inventory[0] && state.wishOptions === group && !wishForRandomEquipment();
    const duplicate = restoreWishOptions([group[0],group[0],group[2]]) === null;
    const prev = Math.random;
    try {
      Math.random = () => 0;
      state.wishOptions = createWishOptions();
    } finally { Math.random = prev; }
    applyBossReward({ type:"valueMin" });
    const minRaised = !state.wishOptions && getPhotoValueMin() === 10;
    state.filmRolls = 1;
    wishForRandomEquipment();
    const newFloor = state.wishOptions.every(item => item.value >= 10);
    resetGame();
    return [legacy, stale, insufficient, duplicate, minRaised, newFloor, !els.wishDialog.open && !state.wishOptions];
  });
  assert.deepEqual(checks, Array(7).fill(true));
  console.log("ok  旧存档、目标格失效、补给不足、无效候选、首领奖励下限和重开保护");

  // 12 分刚好能容纳一个词条，没有基础属性。选不同空格时必须重算同名词条的优先级。
  const warnings = await read(() => {
    resetGame();
    state.playMode = "random";
    enterTowerFromIntro();
    state.photoValueMin = 12;
    const prev = Math.random;
    let group;
    try {
      Math.random = () => 0;
      group = createWishOptions();
    } finally { Math.random = prev; }
    state.selectedSlotIndex = 1;
    state.wishOptions = group;
    wishForRandomEquipment();
    const stats = els.wishChoices.querySelectorAll(".wish-stats").length;
    els.wishChoices.firstElementChild.click();
    els.wishConfirm.click();
    state.wishOptions = group;
    const notices = [2,0].map(index => {
      state.selectedSlotIndex = index;
      wishForRandomEquipment();
      const text = els.wishChoices.firstElementChild.querySelector("small")?.textContent;
      els.wishDialog.close();
      return text;
    });
    resetGame();
    return [stats, ...notices];
  });
  assert.deepEqual(warnings, [0, "同名词条仅第 2 格生效", "优先于第 2 格生效，不叠加"]);
  console.log("ok  纯词条候选、前后格同名词条提示");
};
