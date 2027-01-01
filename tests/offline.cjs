// node tests/offline.cjs   (需要 Playwright，Windows 默认使用 Edge)
// 只用临时浏览器。本地文件由 route 返回，禁止一切外部请求，含鉴定、统计和外链。
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, webkit } = require("playwright");
const checkEmptySlot = require("./empty-slot.cjs");

async function run() {
  // 单独在 WebKit 上复测空装备格，无需让常规离线测试安装第二个浏览器。
  const webkitSlot = process.argv.includes("--webkit-empty-slot");
  const webkitUI = process.argv.includes("--webkit-ui");
  const browser = webkitSlot || webkitUI ? await webkit.launch() : await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === "win32" ? "msedge" : undefined),
    args: ["--mute-audio", "--disable-background-networking"],
  });
  try {
    const root = path.resolve(__dirname, "..");
    const origin = "https://photo-hero.invalid";
    const ctx = await browser.newContext({ serviceWorkers: "block", viewport: {width: 1280, height: 720} });
    // 暂停一张图，在真实的加载阶段检查界面，再放行进入模式选择。
    let resume;
    const held = new Promise(resolve => { resume = resolve; });
    await ctx.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      const file = decodeURIComponent(url.pathname.slice(1));
      if (url.origin !== origin || route.request().method() !== "GET" ||
          !/^(index\.html|styles\.css|app\.js|pixel-art\.js|battle\.js|achievements\.js|combat-review\.js|assets\/[\w./-]+|docs\/game-cover\.webp)$/.test(file) ||
          file.includes("..")) return route.abort();
      if (file === "assets/heroes/form-attack.png") await held;
      return route.fulfill({ path: path.join(root, file) });
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(12000);
    const ready = () => page.waitForSelector("body:not(.is-booting)");
    const reload = async () => { await page.reload(); await ready(); };
    const read = fn => page.evaluate(fn);
    await page.goto(origin + "/index.html",{waitUntil:"domcontentloaded"});
    const checkPlayerActions = async () => {
      await require("./workshop.cjs")(page);
      await require("./battle-ui.cjs")(page);
      await require("./wish.cjs")(page);
      await require("./achievements.cjs")(page);
    };
    if (webkitSlot || webkitUI || process.argv.includes("--ui")) {
      resume();
      await ready();
      await page.click('[data-start-mode="random"]');
      assert.match(await page.innerText("#equipmentDetailDesc"), /三颗祈愿星/);
      await checkEmptySlot(page);
      if (!webkitSlot) await checkPlayerActions();
      assert.deepEqual(errors, []);
      return;
    }
    try {
      await page.waitForFunction(() => bootPreloadState.completed === bootPreloadState.expected - 1);
      assert.equal(await page.textContent("#bootProgressText"),"正在准备图像…");
      assert.ok(await page.isVisible("#bootLoader"));
      assert.ok(await page.isHidden(".app-shell"));
      for (const [width,height] of [[1366,768],[390,844],[320,568],[568,320]]) {
        await page.setViewportSize({width,height});
        await read(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const layout = await read(() => {
          const cover = document.querySelector(".boot-cover");
          const panel = document.querySelector(".boot-loader-panel");
          const progress = document.querySelector('#bootLoader [role="progressbar"]').getAttribute("aria-valuenow");
          const box = panel.getBoundingClientRect();
          return [
            getComputedStyle(cover,"::after").backgroundImage.includes("game-cover.webp"),
            Math.abs(cover.clientWidth / cover.clientHeight - 1586 / 992) < .02,
            box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
            panel.scrollWidth <= panel.clientWidth + 1 && panel.scrollHeight <= panel.clientHeight + 1,
            progress + "%" === document.getElementById("bootProgressCount").textContent && Number(progress) < 100,
          ];
        });
        assert.deepEqual(layout,[true,true,true,true,true],width+" 加载页封面、边界或进度异常");
      }
    } finally {
      resume();
      await page.setViewportSize({width:1280,height:720});
    }
    await ready();
    assert.equal(await page.textContent("#bootProgressCount"),"100%");
    assert.ok(await page.isVisible(".app-shell"));
    console.log("ok  加载页共用原版封面，手机横竖屏、电脑进度与进入模式选择");
    for (const [width,height] of [[320,568],[390,844],[844,390],[1280,720]]) {
      await page.setViewportSize({width,height});
      assert.ok(await page.isVisible("#modeStart"));
      assert.ok(await page.isHidden("#gameBoard"));
      assert.deepEqual(await read(() => [...els.modeStart.querySelectorAll("button")].map(b => [
        b.dataset.startMode,b.scrollWidth <= b.clientWidth+1,b.getBoundingClientRect().right <= innerWidth,
      ])),[["random",true,true],["photo",true,true],["drawing",true,true]]);
    }
    await page.keyboard.press("Escape");
    await page.click('[data-start-mode="random"]');
    assert.match(await page.innerText("#equipmentDetailDesc"), /三颗祈愿星/);
    await reload();
    assert.deepEqual(await read(() => [state.playMode,els.modeStart.hidden,getFilmCount()]),["random",true,0]);
    await page.click("#gameModeBtn");
    assert.match(await page.innerText("#equipmentDetailDesc"), /三卷胶卷/);
    await page.click("#resetGameBtn");
    await page.click("#resetConfirmBtn");
    await reload();
    await page.locator('[data-start-mode="drawing"]').press("Enter");
    assert.match(await page.innerText("#equipmentDetailDesc"), /三张画布/);
    await page.click("#attackBtn");
    assert.match(await page.innerText("#equipmentDetailDesc"), /点头像.*变身/);
    await page.click("#attackBtn");
    assert.deepEqual(await read(() => [state.playMode, state.floor, getFilmCount()]),["drawing",1,3]);
    await page.click("#resetGameBtn");
    await page.click("#resetConfirmBtn");
    await page.click('[data-start-mode="photo"]');
    assert.match(await page.innerText("#equipmentDetailDesc"), /三卷胶卷/);
    console.log("ok  先选模式、三种补给、切换、重开、刷新与变身提示");
    await page.locator(".intro-reward-card").last().click();
    await page.click("#attackBtn");
    assert.deepEqual(await read(() => [state.floor, getIntroRewardSelection().length, getFilmCount()]), [0, 3, 0]);
    await read(() => {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.save));
      delete saved.tutorial.startModeChosen;
      localStorage.setItem(STORAGE_KEYS.save, JSON.stringify(saved));
    });
    await reload();
    await page.click("#attackBtn");
    assert.deepEqual(await read(() => [state.floor, getFilmCount()]), [1, 3]);
    await page.locator(".enemy-card").first().click();
    await page.click("#battleReadout");
    assert.match(await page.locator("#forecastOverview").innerText(), /80 → 59/);
    await page.keyboard.press("Escape");
    console.log("ok  全选、读档、开局资源、单挑预估");

    // 定向抽取三件祈愿装备，沿用游戏本身的属性分配与战斗流程。
    assert.deepEqual(await read(() => {
      state.playMode = "random";
      const rng = Math.random;
      const draws = [
        [.70,.01,.92,.48,.55,.55,.55,.55],
        [.38,.26,.02,.98,.01,.66,.98],
        [.94,.01,.23,.40,.9,.28,.9,.9],
      ];
      try {
        draws.forEach((values,index) => {
          Math.random = () => values.shift() ?? rng();
          state.selectedSlotIndex = index;
          state.selectedItemId = "";
          if (!wishForRandomEquipment()) throw Error("祈愿未成功");
          els.wishChoices.firstElementChild.click();
          els.wishConfirm.click();
        });
      } finally { Math.random = rng; }
      render();
      return [state.inventory.filter(Boolean).map(i => i.itemName), getPlayerStats().shield,
        getBattlePreview().summary.reflectKill, els.battleReadout.textContent.includes("反伤击杀")];
    }), [["夜星护符","塔卫胸甲","星轨提灯"], 11, true, true]);
    assert.deepEqual(await read(() => {
      beginBattle(getSelectedEnemies());
      resolveBattleAction();
      resolveBattleAction();
      saveGame();
      return [state.player.shield, state.battleClock.round, state.battleSnapshot.player.shield];
    }), [7,3,11]);
    await reload();
    assert.deepEqual(await read(() => [state.player.shield, state.battleClock.round, els.attackBtn.textContent]), [7,3,"继续战斗"]);
    await page.click("#attackBtn");
    await page.waitForFunction(() => state.autoBattleTimer);
    await page.click("#fleeBtn");
    assert.deepEqual(await read(() => [state.player.hp, state.player.shield, getFilmCount(), state.runKills.total]), [80,11,0,0]);
    const data = await read(() => {
      beginBattle([state.enemies[0]]);
      while (!resolveBattleAction()) {}
      saveGame();
      return [state.player.hp, getFilmCount(), state.runKills.total, state.pendingFloorAdvance];
    });
    assert.deepEqual(data, [85,0.1,1,true]);
    await reload();
    assert.deepEqual(await read(() => [state.floor, state.player.hp, state.runKills.total]), [2,85,1]);
    console.log("ok  反伤最后一击、战中续读、撤退、延迟翻层时刷新");

    // 普通形态的代价只在当前形态生效。护盾扣减要先算上装备，再取非负值。
    assert.deepEqual(await read(() => {
      resetGame();
      enterTowerFromIntro();
      const attributes = stats => [stats.atk,stats.def,stats.speed,stats.regen,stats.lifesteal,stats.shield];
      const rows = [];
      for (const id of ["speed","regen","lifesteal"]) {
        const preview = attributes(getPlayerStatsForForm(heroFormMap.get(id)));
        setHeroForm(id);
        if (preview.join() !== attributes(getPlayerStats()).join()) throw Error("变身预览与实际不符 " + id);
        rows.push(preview);
      }
      return rows;
    }), [[3,0,5,0,0,3],[4,1,1,2,0,3],[4,1,2,0,2,0]]);
    // 旧版吸血形态没有扣盾，读回时不能留下超过新上限的护盾。
    await read(() => {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.save));
      saved.player.shield = 3;
      localStorage.setItem(STORAGE_KEYS.save, JSON.stringify(saved));
    });
    await reload();
    assert.deepEqual(await read(() => {
      const shields = () => [state.player.shield,getPlayerStats().shield,els.playerShield.textContent];
      const rows = [shields()];
      receiveItem(balanceRandomEquipmentItem({itemName:"圆盾",stats:{shield:4}}), "装备圆盾");
      rows.push(shields());
      const id = state.enemies[0].id;
      const preview = forecastBattle([id], {dismantleSlot:0}).summary;
      if (preview.startShield !== 0 || preview.shield !== 0 || state.player.shield !== 2) throw Error("试拆护盾错误");
      dismantleSelectedItem();
      rows.push(shields());
      beginBattle([state.enemies[0]]);
      if (state.currentBattle.startShield !== 0) throw Error("吸血开战护盾错误");
      retreatCurrentBattle();
      rows.push(shields());
      addCurrentFormKill(10);
      render();
      rows.push(shields());
      return rows;
    }), [[0,0,"0/0"],[2,2,"2/2"],[0,0,"0/0"],[0,0,"0/0"],[3,3,"3/3"]]);
    console.log("ok  三种普通形态的预览、切换、读档、装备、试拆、撤退与进化护盾");

    const cases = await read(() => {
      const hooks = window.__photoHeroTestHooks;
      const results = [];
      function verify(tag) {
        const enemies = isHiddenLayerActive()
          ? getSelectedEnemies().filter(enemy => !isNonCombatEnemy(enemy))
          : getAliveCombatEnemies();
        const ids = enemies.map(e => e.id);
        const snapshot = () => JSON.stringify([state.player, state.enemies, state.inventory, state.formProgress,
          state.hiddenLayerState, state.filmRolls, state.filmShards, state.runKills, state.battleReports, localStorage.getItem(STORAGE_KEYS.save)]);
        const before = snapshot();
        const { summary } = forecastBattle(ids, {details:true});
        if (before !== snapshot()) throw Error("预估写入实战 " + tag);
        const startFilm = getFilmCount(), startKills = state.runKills.total;
        beginBattle(enemies);
        for (let n = 0; !resolveBattleAction(); n++) {
          if (n > 201) throw Error(tag + " 战斗未结束");
        }
        const report = state.battleReports.find(r => r.type === "battle");
        const actual = [state.player.hp, state.player.shield, normalizeFilmAmount(getFilmCount()-startFilm),
          state.runKills.total - startKills, report.result];
        const expected = [summary.hp, summary.shield, summary.film, summary.kills,
          summary.result === "timeout" ? (isBossRewardFloor(report.floor) && !report.hiddenLayer ? "boss-timeout" : "enemy-fled") : summary.result];
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error(tag + " " + JSON.stringify({actual,expected}));
        results.push(tag);
      }
      for (const floor of [10,20,30]) {
        resetGame();
        hooks.setFloor(floor);
        state.player.baseAtk = 0;
        state.player.baseDef = 1000;
        verify("守门超时" + floor);
        if (!state.pendingFloorAdvance || state.bossReward) throw Error("超时奖励错误");
      }
      for (const floor of [1,10,20,25,30,35,38]) {
        resetGame();
        hooks.setFloor(floor);
        state.player.baseAtk = 500;
        state.player.baseSpeed = 20;
        setHeroForm("speed");
        addCurrentFormKill(10);
        verify("先攻" + floor);
        if (floor === 1 ? !state.pendingFloorAdvance : !state.bossReward) throw Error("先攻未完成推进 " + floor);
        if (floor !== 1 && state.runKills.bosses !== 1) throw Error("召唤物不应计入 Boss " + floor);
      }
      for (const index of [1,2,3,4]) {
        resetGame();
        hooks.setFloor(index * 10 - 1);
        enterHiddenLayer(index,index * 10);
        state.player.baseAtk = 500;
        state.player.baseSpeed = 30;
        state.player.hp = 40;
        state.formProgress.hp.kills = 8;
        render();
        const [left,npc,right] = state.enemies;
        const checkRescue = (first,second) => {
          const expected = [first.id,second.id,npc.id];
          if (!canStartSelectedBattle() || state.currentBattle || state.battleStartTimer ||
              state.selectedEnemyIds.join() !== expected.join() || els.attackBtn.textContent !== "解救" ||
              !getBattlePreview().summary) throw Error("隐藏层全选或优先顺序错误 " + index);
        };
        if (index === 1) els.attackBtn.click();
        else els.enemyField.children[index - 2].click();
        if (index === 4) checkRescue(right,left);
        else checkRescue(left,right);
        els.enemyField.lastElementChild.click();
        checkRescue(right,left);
        els.enemyField.lastElementChild.click();
        checkRescue(right,left);
        els.enemyField.children[1].click();
        checkRescue(left,right);
        if (index % 2) els.enemyField.lastElementChild.click();
        verify("解救" + index);
        if (!isHiddenLayerRescued(index)) throw Error("未解救 " + index);
      }
      // 超级速度的先攻永远落在左侧。第一下普攻接着打左边能少挨两刀。
      for (const side of [0,2]) {
        resetGame();
        hooks.setFloor(32);
        enterHiddenLayer(4,33);
        setHeroForm("speed");
        addCurrentFormKill(10);
        Object.assign(state.player, {baseHp:63, hp:51, baseAtk:14, baseDef:12, baseSpeed:3, baseShield:27, shield:27});
        render();
        els.enemyField.children[side].click();
        const expectedHp = side === 0 ? 63 : 0;
        if (getBattlePreview().summary?.hp !== expectedHp) throw Error("看守换序后预估错误");
        verify(side === 0 ? "解救先左" : "解救先右");
        if (state.player.hp !== expectedHp || isHiddenLayerRescued(4) !== (side === 0)) throw Error("看守结算顺序错误");
      }
      const keys = ["shieldReflect","sweep","doubleStrikeSpeedDown","killBattleTemp","killDefense","peerless","bloodrage",
        "takeDamageDefense","heavyStrike","killShield","killMaxHp","lifestealMultiplier","regenMultiplier","killHpBoost"];
      for (const [n,form] of heroForms.entries()) {
        resetGame();
        hooks.setFloor([1,18,23,30,38][n % 5]);
        setHeroForm(form.id);
        state.player.baseDef = 5;
        state.player.baseAtk = 12;
        state.player.baseShield = 15;
        state.player.hp = Math.min(40, getPlayerStats().maxHp);
        state.inventory = createEmptyInventorySlots();
        keys.filter(k => photoSpecialEffectMap.has(k)).slice(n % 4,n % 4 + 10).forEach((k,i) => {
          state.inventory[i] = { id: "gear"+i, itemName: k, stats:{}, specialEffects:[k], specialState:{} };
        });
        verify(form.id);
      }
      resetGame();
      hooks.setFloor(38);
      state.player.baseAtk = 0;
      state.player.baseDef = 1000;
      state.player.baseRegen = 20;
      verify("大法师超时");
      return results;
    });
    console.log("ok ", cases.length, "场实战与预估一致，含形态、先攻、暗门及召唤");

    assert.deepEqual(await read(() => {
      const hooks = window.__photoHeroTestHooks;
      resetGame();
      hooks.setFloor(40);
      markHiddenLayerResolved(4, true);
      state.player.baseDef = 70;
      const demon = state.enemies[0];
      const retry = forecastBattle([demon.id]).summary.retry;
      beginBattle([demon]);
      while (!resolveBattleAction()) {}
      advanceFloor();
      return [retry, state.floor, state.player.hp, state.enemies[0].hp, state.gameClear, state.careerSummary, hasRescuedPrincess()];
    }), [true,40,80,100,false,null,true]);
    await reload();
    const endings = await read(() => [true,false].map(rescued => {
      resetGame();
      window.__photoHeroTestHooks.setFloor(40);
      if (rescued) markHiddenLayerResolved(4,true);
      state.player.baseAtk = 500;
      state.player.baseSpeed = 20;
      beginBattle(state.enemies);
      while (!resolveBattleAction()) {}
      return [state.gameClear, state.careerSummary.snapshot.trueEnding, state.careerSummary.snapshot.bossKillCount];
    }));
    assert.deepEqual(endings, [[true,true,1],[true,false,1]]);
    console.log("ok  魔王超时重试、真结局、普通结局");

    const totals = await read(() => {
      resetGame();
      window.__photoHeroTestHooks.setFloor(38);
      const mage = makeSummonedMage(state.enemies[0], 0);
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.save));
      delete saved.runKills;
      saved.battleReports = [{type:"battle", defeatedTypes:["mage","archmage"], defeatedIds:[mage.id,"38-0-archmage"]},
        {type:"battle", defeatedIds:["30-0-knightCaptain-summoned-guard-left","30-0-knightCaptain"]}];
      localStorage.setItem(STORAGE_KEYS.save, JSON.stringify(saved));
      loadSave();
      const initial = [state.runKills.total,state.runKills.bosses];
      for(let i=0;i<30;i++) addBattleEvent("测试战报" + i, "info");
      saveGame();
      return initial;
    });
    assert.deepEqual(totals,[4,2]);
    await reload();
    assert.deepEqual(await read(() => [state.runKills.total,state.runKills.bosses,state.battleReports.length]),[4,2,18]);
    assert.deepEqual(errors, []);
    console.log("ok  旧存档迁移、截断战报、召唤物计数");
    await require("./journey.cjs")(page);
    await require("./panels.cjs")(page);
    await require("./instant.cjs")(page);
    await require("./appraisal.cjs")(page);
    await require("./identification.cjs")(page);
    await require("./pending-battle.cjs")(page);
    await checkEmptySlot(page);
    await checkPlayerActions();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
