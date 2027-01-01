// 全部用 offline.cjs 的临时存档。重开确认绝不能落到浏览器原生弹窗。
const assert = require("node:assert/strict");

module.exports = async function checkPanels(page) {
  const read = fn => page.evaluate(fn);
  const click = selector => page.click(selector);
  const escape = () => page.keyboard.press("Escape");
  const nativeDialogs = [];
  const dismiss = async dialog => {
    nativeDialogs.push(dialog.type());
    await dialog.dismiss();
  };
  page.on("dialog", dismiss);
  const snapshot = () => read(() => JSON.stringify([
    state.runSeed, state.infoMode, state.floor, state.player, state.selectedSlotIndex,
    state.inventory, state.introRewardSelectedIds, state.battleReports, localStorage.getItem(STORAGE_KEYS.save),
  ]));
  const openReset = async () => {
    await click("#resetGameBtn");
    assert.deepEqual(nativeDialogs, []);
    assert.equal(await page.locator("#resetDialog").isVisible(),true);
    assert.equal(await read(() => document.activeElement === els.resetDialog.querySelector("[autofocus]")),true);
  };
  await read(() => {
    state.playMode = "random";
    resetGame();
    enterTowerFromIntro();
    wishForRandomEquipment();
    els.wishChoices.firstElementChild.click();
    els.wishConfirm.click();
    state.infoMode = "item";
    saveGame();
    render();
  });
  const before = await snapshot();
  for (const cancel of [escape, () => click('#resetDialog button[value="cancel"]'),
    () => page.keyboard.press("Enter"), () => page.mouse.click(3,3)]) {
    await openReset();
    await cancel();
    await page.waitForSelector("#resetDialog", {state:"hidden"});
    assert.equal(await snapshot(),before);
    assert.equal(await read(() => document.activeElement.id),"resetGameBtn");
  }
  await openReset();
  await click("#resetConfirmBtn");
  assert.deepEqual(await read(() => [
    state.floor, state.inventory.filter(Boolean).length, state.careerSummary,
    JSON.parse(localStorage.getItem(STORAGE_KEYS.save)).floor,
  ]),[0,0,null,0]);
  await click('[data-start-mode="random"]');
  await openReset();
  await escape();
  assert.deepEqual(nativeDialogs,[]);
  page.off("dialog",dismiss);
  console.log("ok  游戏内重开确认、取消/回车/Esc/遮罩保留状态、确认才清档");

  // 让开战动画的延时、实战计时器和翻层计时器分别在确认窗内到期。
  await read(() => {
    state.playMode="photo";
    resetGame();
    enterTowerFromIntro();
    state.selectedEnemyIds=[state.enemies[0].id];
    startAutoBattle();
    requestResetGame();
  });
  await page.waitForTimeout(390);
  assert.equal(await read(() => !!state.battleStartTimer && !state.currentBattle),true);
  await escape();
  await page.waitForFunction(() => state.autoBattleTimer && state.currentBattle);
  await openReset();
  const round = await read(() => state.battleClock.round);
  await page.waitForTimeout(1100);
  assert.equal(await read(() => state.battleClock.round),round);
  await escape();
  await page.waitForFunction(r => state.battleClock.round > r,round);
  await read(() => {
    stopAutoBattle();
    while (!resolveBattleAction()) {}
    requestResetGame();
  });
  await page.waitForTimeout(430);
  assert.deepEqual(await read(() => [state.floor,state.pendingFloorAdvance]),[1,true]);
  await escape();
  await page.waitForFunction(() => state.floor === 2);
  await read(() => {
    state.selectedEnemyIds=[state.enemies[0].id];
    startAutoBattle();
    requestResetGame();
  });
  await page.waitForTimeout(380);
  await click("#resetConfirmBtn");
  await page.waitForTimeout(100);
  assert.deepEqual(await read(() => [
    state.floor, state.currentBattle, state.battleStartTimer, state.autoBattleTimer, state.pendingFloorAdvance,
  ]),[0,null,0,0,false]);
  await click('[data-start-mode="photo"]');
  console.log("ok  确认窗暂停开战、自动战斗和翻层，重开不执行旧局回调");

  const viewport=page.viewportSize();
  const checkLayout = async () => {
    const problems = await read(() => {
      const d=els.secondaryArea, r=d.getBoundingClientRect(), errors=[];
      if (!d.open || r.left<0 || r.top<0 || r.right>innerWidth+1 || r.bottom>innerHeight+1) errors.push("窗口出界");
      for (const el of [d,...d.querySelectorAll(".panel-content,.guide-body,.info-page,.bestiary-pages,.bestiary-card,.affix-card,.preset-row")]) {
        if (el.clientWidth && el.scrollWidth > el.clientWidth+1) errors.push(el.id || el.className);
      }
      return errors;
    });
    assert.deepEqual(problems,[]);
  };
  const geometry = selector => page.locator(selector).evaluateAll(nodes => nodes.map(node => {
    const {x,y,width,height}=node.getBoundingClientRect();
    return [x,y,width,height];
  }));
  const header = "#secondaryArea, #secondaryArea .dialog-close, .info-tab-button";
  const heading = "#secondaryArea .dialog-close, .preset-button";
  const tabs=await page.locator(".info-tab-button").allTextContents();
  assert.deepEqual(tabs,["图鉴","装备","战斗","成就","统计","作者"]);
  const initialSave = await snapshot();
  const openHandbook = async () => {
    await click("#infoToggleBtn");
    assert.equal(await page.innerText("#panelTitle"),"关于作者");
    assert.equal(await page.locator(".info-tab-button[aria-selected=true]").getAttribute("id"),"tab-about");
    assert.equal(await page.locator("[data-info-page]:visible").getAttribute("id"),"page-about");
  };
  await openHandbook();
  await click("#tab-battle");
  await read(() => render());
  assert.equal(await page.isVisible("#page-battle"),true);
  await click("#secondaryArea .dialog-close");
  await openHandbook();
  for (const [width,height] of [[1366,768],[390,844],[844,390],[568,320],[320,568]]) {
    await page.setViewportSize({width,height});
    const fixed = await geometry(header);
    for(const id of ["bestiary","photo","battle","achievements","stats","about"]) {
      await click("#tab-"+id);
      await checkLayout();
      assert.equal(await page.locator("#page-"+id).isVisible(),true);
      assert.equal(await page.locator("[data-info-page]:visible").count(),1);
      assert.deepEqual(await geometry(header),fixed,width+" 换页后手册位置变化");
      if(id === "bestiary") {
        const controls = ".bestiary-group-button,.bestiary-page-button";
        const stationary = await geometry(controls);
        for(const group of ["normal","boss","npc","affix","form"]) {
          await click('[data-bestiary-group="'+group+'"]');
          await checkLayout();
          assert.deepEqual(await geometry(controls),stationary);
          const next = '[data-bestiary-action="next"]';
          if (await page.isEnabled(next)) {
            await click(next);
            assert.equal(await page.getAttribute("[data-bestiary-shell]","data-current-index"),"1");
            await checkLayout();
            assert.deepEqual(await geometry(controls),stationary);
            await click('[data-bestiary-action="prev"]');
          }
          assert.equal(await page.getAttribute("[data-bestiary-shell]","data-current-index"),"0");
        }
        assert.equal(await page.locator(".bestiary-form-card.is-active p").count(),2);
      } else if (id === "about") {
        const cover = await page.locator("#page-about .author-cover").boundingBox();
        assert.ok(cover?.width > 0 && Math.abs(cover.width / cover.height - 1586 / 992) < .01, "封面比例有误");
        assert.equal(await read(() => {
          const area = document.querySelector("#page-about");
          return area.scrollHeight <= area.clientHeight + 1 && [...area.querySelectorAll(".author-credit a")].every(
            link => link.clientWidth > 0 && link.scrollWidth <= link.clientWidth + 1 && link.scrollHeight <= link.clientHeight + 1
          );
        }), true, width+" 作者页入口显示不完整");
      } else if (id === "photo" || id === "battle") {
        for (const i of [0,1,2]) {
          await click('.guide-index [aria-controls="'+id+'-'+i+'"]');
          assert.equal(await page.isVisible("#"+id+"-"+i),true);
          if (id === "battle" && i === 0) {
            assert.equal(await page.innerText("#demoHealth"),"生命 80 → 47");
            await click("#swapOrderBtn");
            assert.equal(await page.innerText("#demoHealth"),"生命 80 → 71");
            await click("#swapOrderBtn");
          }
          await checkLayout();
          assert.deepEqual(await geometry(header),fixed);
        }
      }
    }
  }
  assert.deepEqual(await page.locator("#guideCosts td").allTextContents(),["+0.4","−0.6","+0.5","−0.5","+0.6","−0.4","+0.7","−0.3"]);
  assert.deepEqual(await page.locator("#guideLimits strong").allTextContents(),["100 回合","150 回合","200 回合"]);
  assert.equal(await snapshot(),initialSave);
  console.log("ok  电脑和手机六页手册、图鉴翻页、六个章节位置稳定，换序示例 47 / 71 不改存档");
  assert.equal(await page.locator("#page-about .author-link").count(),3);
  const post = page.getByRole("link", { name:"小红书交流帖", exact:true });
  assert.equal(await post.getAttribute("id"),"xiaohongshuPostLink");
  assert.equal(await post.getAttribute("target"),"_blank");
  assert.equal(await post.getAttribute("rel"),"noopener noreferrer");
  const address = await post.getAttribute("href");
  assert.match(address,/^https:\/\//);
  assert.notEqual(address,await page.getAttribute("#page-about .author-name","href"));
  assert.equal(await page.locator(".group-qr,#groupQrImage").count(),0);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator("#page-stats").isVisible(),true);
  assert.equal(await page.innerText("#panelTitle"),"本局统计");
  assert.equal(await page.getAttribute("#globalStatsPanel table","aria-label"),"本局冒险统计");
  assert.equal(await page.locator(".visit-totals small").count(),0);
  await read(() => {
    state.globalStats=normalizeGlobalStats({totalPv:713,totalGames:27,todayKills:4,totalBossKills:19});
    renderGlobalStatsPanel();
  });
  assert.equal(await page.innerText("#panelTitle"),"全站统计");
  assert.equal(await page.locator(".visit-totals strong").first().innerText(),"713");
  assert.equal(await page.locator("#globalStatsPanel tbody tr").count(),7);
  assert.equal(await page.locator("#globalStatsPanel tbody tr").first().locator("td").last().innerText(),"4");
  await checkLayout();
  await escape();
  assert.equal(await read(() => document.activeElement.id),"infoToggleBtn");
  await openHandbook();
  await escape();
  assert.equal(await snapshot(),initialSave);
  console.log("ok  手册首次打开和重新打开先显示作者页，切栏后保持选择，小红书交流帖独立于主页");
  await click("#configToggleBtn");
  const fixedControls=await geometry(heading);
  assert.equal(await page.locator("#configPanel input[type=checkbox]").count(),1);
  assert.equal(await page.locator("#configPanel input[type=checkbox]").getAttribute("id"),"rememberKey");
  assert.deepEqual(await page.locator(".preset-button").allTextContents(),["DeepSeek","自定义 API","本地模型"]);
  for (const id of ["deepseek","custom","ollama"]) {
    await click('[data-preset="'+id+'"]');
    await checkLayout();
    assert.deepEqual(await geometry(heading),fixedControls);
    assert.equal(await page.locator("#benchRelic svg").count(),1);
    if (id === "deepseek") {
      assert.equal(await page.innerText("#fixedModelName"),"deepseek-flash");
      assert.equal(await page.isVisible("#modelInput"),false);
      assert.equal(await page.isVisible("#getKeyLink"),true);
    }
    assert.equal(await page.isVisible("#localModelAdvice"),id === "ollama");
    assert.equal(await page.isVisible("#modelInput"),id === "ollama");
    assert.equal(await page.locator("#configHelp").getAttribute("open"),null);
    await click("#configHelp summary");
    await checkLayout();
    assert.deepEqual(await geometry(heading),fixedControls);
    await click("#configHelp summary");
    assert.equal(await page.locator(".preset-button.is-active").getAttribute("data-preset"),id);
  }
  await page.setViewportSize({width:568,height:320});
  const landscapeControls = await geometry(heading);
  for (const button of await page.locator(".preset-button").all()) {
    await button.click();
    await checkLayout();
    assert.deepEqual(await geometry(heading),landscapeControls);
    assert.equal(await read(() => els.panelContent.scrollHeight <= els.panelContent.clientHeight + 1),true,
      "手机横屏应能直接看到测试和保存按钮");
  }
  await click("#secondaryArea .dialog-close");
  assert.equal(await page.locator("#secondaryArea").isVisible(),false);
  await page.setViewportSize(viewport);
  await read(() => {
    applyPreset("deepseek");
    state.playMode="photo";
    resetGame();
    enterTowerFromIntro();
  });
  await click("#setupModelBtn");
  assert.equal(await page.locator("#configPanel").isVisible(),true);
  await page.fill("#apiKeyInput","temporary-offline-input");
  await click("#toggleKeyBtn");
  await escape();
  assert.equal(await page.locator("#apiKeyInput").getAttribute("type"),"password");
  await read(() => {
    els.apiKeyInput.value="";
    resetGame();
    localStorage.removeItem(STORAGE_KEYS.config);
  });
  console.log("ok  窄屏手册、完整封面、作者与统计分栏、键盘换页、三种鉴定方式和密钥遮挡");

  await read(() => {
    enterTowerFromIntro();
    state.battleSpeed = 1;
    render();
  });
  await click(".hero-form-card");
  assert.equal(await page.locator("#formGrid button").count(),9);
  for (const [form,quick] of [["speed","速+3 攻防-1"],["regen","回复+2 速-1"],["lifesteal","吸血+2 护盾-5"]]) {
    assert.equal(await page.textContent(`[data-form-id="${form}"] .form-quick`),quick);
  }
  await page.setViewportSize({width:720,height:360});
  assert.deepEqual(await read(() => [...els.formGrid.querySelectorAll(".form-card, .form-quick")]
    .filter(el => el.scrollWidth > el.clientWidth + 1)
    .map(el => el.textContent)),[], "横屏形态卡不能截断加减属性");
  await page.setViewportSize(viewport);
  const heroSave = await snapshot();
  await page.hover('[data-form-id="defense"]');
  assert.equal(await page.getAttribute("#formShowcase","data-tone"),"defense");
  assert.equal(await snapshot(),heroSave);
  await page.focus('[data-form-id="lifesteal"]');
  assert.match(await page.innerText("#formProfile .form-ability"),/吸血 \+2，护盾 -5（最低 0）/);
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.getAttribute("#formShowcase","data-tone"),"defense");
  assert.equal(await snapshot(),heroSave);
  await page.keyboard.press("Enter");
  assert.deepEqual(await read(() => [state.player.formId,state.player.hp,document.activeElement.dataset.formId]),["defense",50,"defense"]);
  await click('[data-form-id="hp"]');
  assert.equal(await read(() => state.player.hp),80);
  await read(() => {
    state.player.hp = 30;
    render();
  });
  assert.equal(await page.isDisabled('[data-form-id="defense"]'),true);
  assert.equal(await page.locator(".form-hint.is-warning").count(),1);
  await escape();
  console.log("ok  形态鼠标和键盘预览不改存档，切换保留焦点，低血量禁用");

  await read(() => { resetGame(); enterTowerFromIntro(); });
  for (const speed of [2,4,8,1,2,4,8]) {
    await click("#battleSpeedBtn");
    assert.deepEqual(await read(() => [getBattleSpeed(),getBattleIntervalMs()]),[speed,1000/speed]);
  }
  await page.reload();
  await page.waitForSelector("body:not(.is-booting)");
  assert.equal(await read(() => getBattleSpeed()),8);
  await page.locator(".enemy-select-card").first().click();
  const hp = await read(() => getBattlePreview().summary.hp);
  await click("#attackBtn");
  await page.waitForFunction(() => state.floor === 2);
  assert.deepEqual(await read(() => [state.player.hp,state.battleSpeed,state.autoBattleTimer]),[hp,8,0]);
  assert.equal(hp,59);
  console.log("ok  1 / 2 / 4 / 8 倍速循环与读档，首层 8 倍速实战和预估一致");
};
