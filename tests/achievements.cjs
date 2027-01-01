const assert = require("node:assert/strict");

// 使用与正常游戏相同的装备入格、战斗和存档入口，控制怪物数值让阈值可以逐点验证。
module.exports = async function checkAchievements(page) {
  const read = fn => page.evaluate(fn);
  const reload = async () => {
    // 让上一页的本地素材请求完成，避免 WebKit 将翻页中断的请求计为页面错误。
    await page.waitForFunction(() => bootPreloadState.backgroundComplete);
    await page.reload();
    await page.waitForSelector("body:not(.is-booting)");
  };
  await page.setViewportSize({ width: 1280, height: 720 });
  await read(() => {
    localStorage.removeItem(STORAGE_KEYS.achievements);
    localStorage.removeItem(STORAGE_KEYS.save);
    localStorage.removeItem(STORAGE_KEYS.config);
  });
  await reload();
  const install = () => read(() => {
    function start(player = {}) {
      resetGame();
      state.playMode = "random";
      state.tutorial.startModeChosen = true;
      enterTowerFromIntro();
      Object.assign(state.player, { formId: "attack", baseHp: 100, baseAtk: 6, baseDef: 1, baseShield: 0, baseSpeed: 2 }, player);
      state.player.hp = player.hp ?? getPlayerStats().maxHp;
      state.player.shield = getPlayerStats().shield;
    }
    function gear(effects = [], stats = {}, sourceMode = "random") {
      const id = makeId("sample");
      return {
        id, itemName: "冒险行囊", sourceMode, objectKey: "obj:exact:" + id,
        stats: normalizeStats(stats, 999), specialEffects: effects, specialState: {},
        value: calculateItemScore(stats, effects), image: makePlaceholderImage(),
      };
    }
    function target(hp = 90, atk = 10, speed = 2) {
      const enemy = { ...makeEnemy("slime", state.floor, 0), hp, maxHp: hp, atk, speed, traits: [], testEnemy: true };
      state.enemies = [enemy];
      return enemy;
    }
    function boss(floor) {
      state.floor = floor;
      state.bossReward = null;
      state.pendingFloorAdvance = false;
      const type = bossBestiaryEntries.find(e => e.floor === floor).key;
      state.enemies = [makeEnemy(type, floor, 0)];
    }
    function begin() {
      const enemies = getAliveCombatEnemies();
      state.selectedEnemyIds = enemies.map(e => e.id);
      beginBattle(enemies);
    }
    function fight() {
      begin();
      finishBattleNow();
      return state.battleReports.find(report => report.type === "battle");
    }
    window.medalTest = { start, gear, target, boss, begin, fight, has: id => state.achievements.done.includes(id) };
  });
  await install();

  // 两份同名词条先看格号。前格累计并触发，移除后才轮到后格，基础属性始终分别计算。
  const duplicates = await read(() => {
    const { start, gear, target, begin } = window.medalTest;
    return ["killAttack","killDefense","killShield","killSpeed","killMaxHp","dealDamageAttack","takeDamageDefense"].map(key => {
      start({ baseDef: 50 });
      const effect = photoSpecialEffectMap.get(key);
      const first = gear([key], { attack: 1 });
      const last = gear([key], { attack: 1 });
      addInventoryItem(last, "后格", 5);
      addInventoryItem(first, "前格", 1);
      const before = getEquippedPhotoEffectInstances(key).map(i => i.slotIndex);
      const basic = getPlayerStats().atk;
      const stacked = effect.kind === "cooldownStack";
      if (!stacked) {
        first.specialState[key].kills = (effect.threshold || 1) - 1;
        last.specialState[key].kills = 1;
      }
      target(105, 4);
      begin();
      for (let i = 0; i < 6; i++) resolveBattleAction();
      const firstState = first.specialState[key], lastState = last.specialState[key];
      const active = stacked ? state.battleSpecial[effect.stat] : 0;
      finishBattleNow();
      const changes = stacked ? [active, lastState.battleValue] : [firstState.bonus, lastState.bonus, lastState.kills];
      state.selectedSlotIndex = 1;
      const removed = dismantleSelectedItem();
      const after = getEquippedPhotoEffectInstances(key).map(i => i.slotIndex);
      return { key, before, basic, changes, removed, after };
    });
  });
  for (const { key, before, basic, changes, removed, after } of duplicates) {
    assert.deepEqual(before, [1], key);
    assert.equal(basic, 12, key);
    assert.deepEqual(changes, key === "killMaxHp" ? [3,0,1] : changes.length === 2 ? [1,0] : [1,0,1], key);
    assert.ok(removed, key);
    assert.deepEqual(after, [5], key);
  }
  console.log("ok  七种成长词条同名只生效一份，按格号接替，基础属性叠加");


  const battles = await read(() => {
    const { start, gear, target, boss, fight, has } = window.medalTest;
    const results = {};
    for (const [test,level,baseDef,baseShield,baseRegen,baseSpeed] of [
      ["blocked",1,10,3,0,3], ["immune",2,1,3,0,3], ["lostShield",1,8,5,0,3],
      ["restored",1,7,0,2,3], ["fast",1,0,0,0,7],
    ]) {
      start({ formId: "defense", baseAtk: 30, baseDef, baseShield, baseRegen, baseSpeed });
      state.formProgress.defense = { kills: level === 2 ? 10 : 0, level };
      boss(10);
      const r = fight();
      results[test] = [r.result, r.endHp, r.endShield, has("untouched")];
    }
    start({ baseSpeed: 6 });
    target(20);
    fight();
    results.fastTwo = state.achievements.done;
    start({ baseSpeed: 1 });
    target(10);
    fight();
    results.lateOne = state.achievements.done;
    start({ baseSpeed: 4, hp: 1 });
    target(10);
    fight();
    results.both = state.achievements.done;
    start({ formId: "speed", baseAtk: 20, baseSpeed: 5 });
    state.formProgress.speed = { kills: 10, level: 2 };
    target(20);
    results.opening = [fight().turns.length, has("firstStrike"), has("oneShot")];
    start({ baseLifesteal: 5, baseRegen: 5 });
    for (let i = 0; i < 2; i++) { target(80); fight(); }
    results.separate = [state.achievements.drain, state.achievements.regen, state.achievements.done];
    start({ baseLifesteal: 50, baseRegen: 50, baseShield: 100 });
    target(80);
    fight();
    results.waste = [state.achievements.drain, state.achievements.regen];
    start({ baseShield: 39, hp: 1 });
    addInventoryItem(gear(["shieldReflect"]), "反伤");
    target(90, 41, 4);
    results.short = [fight().result, state.achievements.reflect, has("reflect")];
    start({ baseShield: 40, hp: 1 });
    addInventoryItem(gear(["shieldReflect"]), "反伤");
    target(90, 41, 4);
    results.defeat = [fight().result, state.achievements.reflect, state.achievements.gained, state.careerSummary.outcome];
    return results;
  });
  assert.deepEqual(battles, {
    blocked: ["victory",100,3,true], immune: ["victory",100,3,true], lostShield: ["victory",100,4,false],
    restored: ["victory",100,0,false], fast: ["victory",100,0,true],
    fastTwo: ["firstStrike"], lateOne: ["oneShot"], both: ["oneShot","firstStrike","lastHp"],
    opening: [1,true,true], separate: [35,35,[]], waste: [0,0],
    short: ["defeat",39,false], defeat: ["defeat",40,["reflect"],"defeat"],
  });
  await reload();
  await install();
  assert.deepEqual(await read(() => state.achievements.gained), ["reflect"]);
  assert.equal(await page.innerText(".career-title-mark"), "原路退回");
  assert.equal(await page.innerText(".career-medals span"), "原路退回");
  console.log("ok  单次命中、先手、1 血、零伤、免疫、掉盾、补回生命和战败解锁");

  const rollback = await read(() => {
    const { start, target, boss, begin, fight } = window.medalTest;
    start({ baseLifesteal: 5, baseRegen: 5 });
    target(130);
    const snapshot = () => JSON.stringify([state.achievements, localStorage.getItem(STORAGE_KEYS.achievements)]);
    const before = snapshot();
    const forecast = forecastBattle([state.enemies[0].id], { details: true });
    const clean = snapshot() === before && forecast.summary.result === "victory";
    begin();
    for (let i = 0; i < 18; i++) resolveBattleAction();
    const { drain, regen } = state.currentBattle.feats;
    const pending = snapshot() === before;
    const restored = retreatCurrentBattle() && snapshot() === before;
    start({ baseAtk: 0, baseDef: 1000, formId: "greedy", baseLifesteal: 40, hp: 30 });
    boss(40);
    const retry = snapshot();
    fight();
    const intact = !state.gameClear && state.player.hp === 30 && snapshot() === retry;
    boss(10);
    const noSteal = fight();
    boss(20);
    const timeout = fight();
    return [clean, drain, regen, pending, restored, intact, noSteal.feats.drain, timeout.result, state.achievements.bosses, state.achievements.done];
  });
  assert.deepEqual(rollback, [true,40,45,true,true,true,0,"boss-timeout",[],["drain"]]);
  // 普通超时的吸血可以记录。之后战斗的本局进度独立，已解锁日期保留。
  const partial = await read(() => {
    const { start, target, begin } = window.medalTest;
    start({ baseLifesteal: 5, baseRegen: 5 });
    target(90);
    begin();
    for (let i = 0; i < 10; i++) resolveBattleAction();
    saveGame();
    return state.currentBattle.feats;
  });
  assert.deepEqual([partial.drain,partial.regen,partial.lost], [20,25,true]);
  await reload();
  await install();
  assert.deepEqual(await read(() => state.currentBattle.feats), partial);
  await page.click("#finishBattleBtn");
  assert.deepEqual(await read(() => {
    const { drain, regen, done, gained } = state.achievements;
    return [drain,regen,done,gained];
  }), [40,40,["drain","regen"],["regen"]]);
  console.log("ok  预估、撤退、魔王重试不记成就，吸血和受击回复分场分项，战中读档后立即结算");

  const collections = await read(() => {
    const { start, gear, boss, fight, has } = window.medalTest;
    const results = {};
    start({ baseHp: 149, hp: 70 });
    addInventoryItem(gear([], { hp: 1 }), "生命上限");
    results.health = [state.player.hp, state.achievements.health, has("health"), heroAchievements.style().frame.id];
    start();
    state.filmRolls = 14;
    state.filmShards = 9;
    setHeroForm("greedy");
    results.saving = [has("savings"), state.achievements.savings];
    setHeroForm("attack");
    state.filmShards = 0;
    state.filmRolls = 15;
    setHeroForm("greedy");
    results.saving.push(has("savings"), state.achievements.savings);

    start({ baseAtk: 500, baseSpeed: 40 });
    for (const { id } of heroForms) state.formProgress[id] = { level: 2, kills: 10 };
    state.formProgress.shield = { level: 1, kills: 8 };
    results.rescues = [];
    for (const index of [1,2,3,4]) {
      enterHiddenLayer(index, 10 * index);
      const result = fight().result;
      results.rescues.push([result, getUnlockedSuperFormCount(), has("forms"), has("rescues"), has("untouched")]);
    }
    results.form = state.player.formId;
    boss(40);
    fight();
    results.trueEnding = [state.careerSummary.snapshot.trueEnding, has("bosses"), has("random"), has("companion")];

    start();
    for (let i = 0; i < 9; i++) addInventoryItem(gear([], { hp: 20 }), "传说");
    replaceInventoryItemAt(0, gear([], { hp: 20 }), "换一件传说");
    results.legendary = [state.achievements.legendary, has("legendary")];
    addInventoryItem(gear([], { hp: 20 }), "十件传说");
    results.legendary.push(state.achievements.legendary, has("legendary"));
    dismantleSelectedItem();
    results.legendary.push(state.achievements.legendary, has("legendary"));

    start();
    wishForRandomEquipment();
    els.wishChoices.firstElementChild.click();
    els.wishDialog.close();
    results.preview = [state.achievements.firstId, state.achievements.modes.length, state.achievements.effects.length];
    const keys = photoSpecialEffects.map(entry => entry.key);
    addInventoryItem(gear([keys[0]]), "第一件");
    for (const key of keys.slice(0,-1)) replaceInventoryItemAt(0, gear([key]), "重抽");
    dismantleSelectedItem();
    results.effects = [state.achievements.effects.length, has("effects"), state.inventory.some(Boolean)];
    addInventoryItem(gear([keys.at(-1)]), "最后一种词条");
    results.effects.push(state.achievements.effects.length, has("effects"));
    start({ baseAtk: 500, baseSpeed: 40 });
    addInventoryItem(gear([keys.at(-1)]), "新局");
    results.reset = [state.achievements.effects.length, has("effects"), getUnlockedSuperFormCount(), isHiddenLayerRescued(4)];
    for (const floor of [10,20,25,30,35,38,38]) { boss(floor); fight(); }
    results.beforeKing = [state.achievements.bosses.length, has("bosses")];
    saveGame();
    return results;
  });
  assert.deepEqual(collections, {
    health: [70,150,true,"silver"], saving: [false,14.9,true,15],
    rescues: [[ "victory",9,true,false,false ],[ "victory",9,true,false,false ],
      [ "victory",9,true,false,false ],[ "victory",9,true,true,false ]],
    form: "attack", trueEnding: [true,false,false,false],
    legendary: [9,false,10,true,10,true], preview: ["",0,0],
    effects: [16,false,false,17,true], reset: [1,false,0,false], beforeKing: [6,false],
  });
  await reload();
  await install();
  const completed = await read(() => {
    const { boss, fight, has } = window.medalTest;
    boss(40);
    fight();
    return [state.achievements.bosses.length, has("bosses"), has("random"), has("companion"),
      state.careerSummary.snapshot.trueEnding, state.achievements.gained];
  });
  assert.deepEqual(completed, [7,true,true,true,false,["bosses","random","companion"]]);
  console.log("ok  生命上限、财迷、九种进化、四次救援、十件同时穿戴、七首领与 17 词条在单局内收集");

  const modes = await read(() => {
    const { start, gear, boss, fight, has } = window.medalTest;
    const end = () => {
      boss(40);
      fight();
      return [state.achievements.modes, heroModeOrder.filter(has), has("companion"), has("common"), has("bosses")];
    };
    const output = [];
    for (const source of ["photo","drawing"]) {
      start({ baseAtk: 500, baseSpeed: 40 });
      addInventoryItem(gear([], {}, source), source);
      state.playMode = "random";
      output.push(end());
    }
    start({ baseAtk: 500, baseSpeed: 40 });
    addInventoryItem(gear(), "祈愿");
    state.playMode = "drawing";
    replaceInventoryItemAt(0, gear(), "重抽");
    output.push(end());
    start({ baseAtk: 500, baseSpeed: 40 });
    addInventoryItem(gear(), "祈愿原件");
    addInventoryItem(gear([], { hp: 20 }, "photo"), "临时传说");
    dismantleSelectedItem();
    output.push(end());
    start({ baseAtk: 500, baseSpeed: 40 });
    output.push(end());
    return output;
  });
  assert.deepEqual(modes, [
    [["photo"],["photo"],true,true,false], [["drawing"],["drawing"],true,true,false],
    [["random"],["random"],false,true,false], [["random","photo"],[],true,false,false],
    [[],[],false,true,false],
  ]);
  const profile = () => read(() => readJson(STORAGE_KEYS.achievements, {}));
  const first = await profile();
  assert.equal(Object.keys(first).length, 19);
  assert.ok(Object.values(first).every(date => /^\d{4}-\d{2}-\d{2}$/.test(date)));
  assert.equal(await read(() => heroAchievements.style().frame.id), "stars");
  console.log("ok  三种纯模式按实际来源、混用后分解、重抽原件、从未穿过传说、战败和两种结局");

  // 旧档只能补回有证据的词条和首领，无法推断已被分解的装备。读档不会据此发通关称号。
  await read(() => {
    const { start, gear, boss, fight } = window.medalTest;
    start({ baseAtk: 500, baseSpeed: 40 });
    addInventoryItem(gear(["killShield"], {}, "photo"), "旧档");
    boss(10);
    fight();
    const save = readJson(STORAGE_KEYS.save, {});
    delete save.achievements;
    localStorage.setItem(STORAGE_KEYS.save, JSON.stringify(save));
  });
  await reload();
  await install();
  assert.deepEqual(await read(() => {
    const { boss, fight, has } = window.medalTest;
    boss(40);
    fight();
    const { incomplete, effects, bosses, gained } = state.achievements;
    return [incomplete, effects, bosses, gained, has("photo"), has("companion"), has("common")];
  }), [true,["killShield"],["skeletonCaptain","demon"],[],false,false,false]);
  assert.deepEqual(await profile(), first);
  await read(() => {
    const { start, gear, boss, fight } = window.medalTest;
    start({ baseAtk: 500, baseSpeed: 40 });
    addInventoryItem(gear(["killAttack"], {}, "photo"), "曾经点亮的称号");
    boss(40);
    fight();
    heroAchievements.closeToast();
  });
  assert.equal(await page.locator(".career-medals").count(), 0);
  await page.click("#infoToggleBtn");
  await page.click("#tab-achievements");
  assert.equal(await page.locator('#medalSummary [data-lit="true"]').count(), 4);
  assert.equal(await page.locator(".medal-card").count(), 9);
  assert.equal(await page.locator(".medal-card time").count(), 9);
  assert.match(await page.innerText("#medalSummary"), /已解锁全部/);
  const date = await page.locator('[data-achievement="drain"] time').getAttribute("datetime");
  assert.equal(date, first.drain);
  await page.locator("#medalGroups button").first().click();
  assert.equal(await page.locator(".medal-card").count(), 3);
  assert.match(await page.innerText('[data-achievement="photo"]'), /本局已达成/);
  await page.locator("#medalGroups button").nth(1).click();
  for (const [id,count,collected,missing] of [
    ["forms",9,0,"财迷"], ["rescues",4,0,"公主"], ["bosses",7,1,"魔龙"], ["effects",17,1,"铸命"],
  ]) {
    if (id === "rescues") await page.locator("#medalGroups button").last().click();
    const card = page.locator('[data-achievement="' + id + '"]');
    await card.locator("summary").click();
    assert.equal(await card.locator("li").count(), count);
    assert.equal(await card.locator('[data-collected="true"]').count(), collected);
    assert.ok((await card.locator("p").innerText()).includes(missing));
    await card.locator("summary").click();
  }
  assert.equal(await page.locator(".medal-card").count(), 7);
  await page.keyboard.press("Escape");
  await page.waitForSelector("#secondaryArea", { state: "hidden" });
  await page.click("#analyzePhotoBtn");
  const ready = async () => page.waitForSelector("#shareSave:enabled");
  await ready();
  assert.equal(await page.locator("#shareMedal option").count(), 21);
  assert.equal(await page.locator("#shareRim option:enabled").count(), 6);
  await page.selectOption("#shareMedal", "drain");
  await page.check("#shareHidePictures");
  await ready();
  const frames = await read(async () => {
    const summary = state.careerSummary;
    const images = new Set();
    const before = state.achievements.frame;
    for (const id of ["plain","bronze","silver","gold","stars"]) {
      state.achievements.frame = id;
      images.add(await makeCareerSummaryImage(summary,summary.snapshot,{hidePictures:true}));
    }
    state.achievements.frame = before;
    return [images.size, images.has(byId("sharePreview").src), heroAchievements.style().title];
  });
  assert.deepEqual(frames,[5,true,"没有一滴是自己的"]);
  for (const [width,height] of [[390,844],[320,568],[568,320],[844,390],[1280,720]]) {
    await page.setViewportSize({width,height});
    const layout = await read(() => {
      const dialog = byId("shareDialog");
      const within = node => {
        const r = node.getBoundingClientRect();
        return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      };
      return dialog.scrollWidth <= dialog.clientWidth + 1 && dialog.scrollHeight <= dialog.clientHeight + 1
        && dialog.querySelector(".share-paper").clientHeight > 100
        && [...dialog.querySelectorAll("button,select")].every(within);
    });
    assert.ok(layout, "塔史布局 " + width);
  }
  await page.selectOption("#shareRim", "bronze");
  await ready();
  // 选择桌面浏览器的下载分支，取到实际保存的文件后逐字节核对。
  const preview = await read(() => {
    Object.defineProperty(window, "showSaveFilePicker", { configurable: true, value: undefined });
    return byId("sharePreview").src;
  });
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#shareSave")]);
  assert.match(download.suggestedFilename(), /^photo-hero-clear-ending-.*\.png$/);
  const bytes = await require("node:fs/promises").readFile(await download.path());
  assert.ok(bytes.equals(Buffer.from(preview.split(",")[1], "base64")), "下载与最新预览不一致");
  assert.equal(await page.innerText(".career-title-mark"), "没有一滴是自己的");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click("#analyzePhotoBtn");
  await page.selectOption("#shareMedal", "none");
  await ready();
  assert.equal(await page.locator(".career-title-mark").count(), 0);
  await page.selectOption("#shareMedal", "drain");
  await ready();
  const mobilePreview = await read(() => {
    // 关闭原生分享能力，保证两个引擎都走游戏内的长按保存分支。
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => false });
    return byId("sharePreview").src;
  });
  await page.click("#shareSave");
  await page.waitForFunction(() => !els.imageViewer.hidden);
  assert.ok(await read(() => els.imageViewerImage.src) === mobilePreview, "长按保存的图片与预览不一致");
  await page.setViewportSize({ width: 1280, height: 720 });
  await reload();
  assert.deepEqual(await read(() => {
    const { title, frame, names } = heroAchievements.style();
    return [title, frame.id, names];
  }), ["没有一滴是自己的","bronze",[]]);
  assert.deepEqual(await profile(), first);
  await read(() => resetGame());
  assert.deepEqual(await profile(), first);
  assert.deepEqual(await read(() => state.achievements), await read(() => heroAchievements.freshRun()));
  console.log("ok  旧档恢复、手册明细、历史称号与本局新增、五种边框、照片隐藏、PNG 下载与手机长按保存");

  await read(() => {
    localStorage.removeItem(STORAGE_KEYS.achievements);
    localStorage.removeItem(STORAGE_KEYS.save);
  });
  await reload();
  const borders = await page.evaluate(keys => {
    const dates = {};
    return ["",...keys].map(id => {
      if (id) dates[id] = "2025-10-01";
      localStorage.setItem(STORAGE_KEYS.achievements, JSON.stringify(dates));
      heroAchievements.readDates();
      return heroAchievements.style().frame.id;
    });
  }, Object.keys(first));
  assert.deepEqual(borders, Array.from({length:20}, (_, i) => ["plain","bronze","silver","gold","stars"][Math.floor(i / 4)]));
  await install();
  await read(() => {
    const { start, boss, fight } = window.medalTest;
    start({ baseAtk: 500, baseSpeed: 40 });
    boss(40);
    fight();
  });
  assert.ok(Object.values(await profile()).every(date => date === "2025-10-01"));
  assert.deepEqual(await read(() => state.achievements.gained), []);
  console.log("ok  4／8／12／16 枚解锁边框，多次达成沿用首次日期");
};
