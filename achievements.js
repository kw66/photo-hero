// 成就的进度属于本局。只有首次达成的日期跨局保存，不含照片、装备图或鉴定设置。
const heroAchievements = (() => {
  const groups = [
    { name: "纯模式通关", items: [
      ["photo", "photo", "原图直出", "只获得过照片装备，击败魔王。"],
      ["random", "random", "心诚则灵", "只获得过祈愿装备，击败魔王。"],
      ["drawing", "drawing", "妙笔生花", "只获得过画作装备，击败魔王。"],
    ] },
    { name: "能力挑战", items: [
      ["health", "heart", "越活越长", "生命上限达到 150，无需回满。"],
      ["oneShot", "sword", "一击必杀", "一击打倒满血怪，连击分开算。"],
      ["drain", "flask", "没有一滴是自己的", "单场吸血实际恢复 40 点生命。"],
      ["regen", "jar", "打着打着就好了", "单场受击回复实际回血 40 点。"],
      ["firstStrike", "boot", "是你先动的手", "敌方首次行动前击杀一只怪。"],
      ["untouched", "armor", "纹丝不动", "战胜首领，全程没掉血和盾。免疫或零伤都算。"],
      ["reflect", "shield", "原路退回", "单场护盾反伤累计造成 40 点伤害。"],
      ["savings", "goblet", "先存一个小目标", "财迷形态持有至少 15.0 份补给。"],
      ["forms", "bolt", "这下真生气了", "本局九种形态全部进化。"],
    ] },
    { name: "登塔与战斗", items: [
      ["lastHp", "heart", "够用就行", "战斗胜利，结算时正好剩 1 点血。"],
      ["companion", "amulet", "老伙计", "带着第一件装备的原件击败魔王。重抽或重鉴定会替换原件。"],
      ["common", "hammer", "真·平民勇者", "全程没穿过传说装备，击败魔王。"],
      ["rescues", "key", "一个都不能少", "本局救齐老人、商人、小偷和公主。"],
      ["legendary", "crown", "浑身是传说", "同时穿戴 10 件传说装备。"],
      ["bosses", "horn", "全塔点名", "击败七种首领。绕过或超时不计。"],
      ["effects", "book", "词条收集者", "本局获得过全部 17 种装备词条。分解后仍计入。"],
    ] },
  ];
  const catalog = groups.flatMap(group => group.items);
  const byKey = new Map(catalog.map(entry => [entry[0], entry]));
  const frames = [
    { id: "plain", label: "经典", goal: 0 },
    { id: "bronze", label: "铜", goal: 4, dark: "#9f482a", light: "#ffc08a" },
    { id: "silver", label: "银", goal: 8, dark: "#6984a8", light: "#ecfaff" },
    { id: "gold", label: "金", goal: 12, dark: "#c37819", light: "#ffed8c" },
    { id: "stars", label: "星光", goal: 16, dark: "#8563ed", light: "#94f9ff" },
  ];
  const dates = Object.create(null);
  const total = () => Object.keys(dates).length;
  const unlockedFrames = () => frames.filter(frame => frame.goal <= total());
  const nameOf = id => byKey.get(id)?.[2] || "";
  const unique = (list, valid) => [...new Set(Array.isArray(list) ? list.filter(valid) : [])];
  let dirty = false;

  function readDates() {
    const saved = readJson(STORAGE_KEYS.achievements, {});
    for (const id of byKey.keys()) {
      const date = saved?.[id];
      if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && (!dates[id] || date < dates[id])) dates[id] = date;
    }
  }

  function flush() {
    if (!dirty) return;
    readDates();
    localStorage.setItem(STORAGE_KEYS.achievements, JSON.stringify(dates));
    dirty = false;
  }

  function freshRun() {
    return {
      done: [], gained: [], modes: [], effects: [], bosses: [], firstId: "", incomplete: false,
      health: 0, savings: 0, legendary: 0, drain: 0, regen: 0, reflect: 0,
      title: "auto", frame: "auto",
    };
  }

  function freshBattle() {
    return { drain: 0, regen: 0, reflect: 0, oneShot: false, firstStrike: false, enemyActed: false, lost: false };
  }

  function restoreBattle(record) {
    const facts = freshBattle();
    // 旧版战斗缺少过去的逐次记录，不能据此补发无损或先手成就。
    facts.lost = record?.lost !== false;
    facts.enemyActed = record?.enemyActed !== false;
    facts.oneShot = record?.oneShot === true;
    facts.firstStrike = record?.firstStrike === true;
    for (const key of ["drain", "regen", "reflect"]) facts[key] = clampInt(record?.[key], 0, 999999);
    return facts;
  }

  function rememberEquipment(run, item) {
    if (!item || item.tooLarge) return;
    if (!run.firstId && !run.incomplete) run.firstId = item.id;
    const mode = normalizeHeroMode(item.sourceMode);
    if (!run.modes.includes(mode)) run.modes.push(mode);
    for (const key of getItemSpecialKeys(item)) {
      if (!run.effects.includes(key)) run.effects.push(key);
    }
  }

  function recordBosses(run, battle) {
    battle.defeatedIds.forEach((id, i) => {
      const type = defeatedMonsterType(battle, i);
      if (isBossMonsterType(type) && !run.bosses.includes(type)) run.bosses.push(type);
    });
  }

  function restore(saved) {
    const run = state.achievements = freshRun();
    const raw = saved.achievements;
    if (raw && typeof raw === "object") {
      run.done = unique(raw.done, id => byKey.has(id));
      run.gained = unique(raw.gained, id => run.done.includes(id) && dates[id]);
      run.modes = unique(raw.modes, id => heroModeOrder.includes(id));
      run.effects = unique(raw.effects, key => photoSpecialEffectMap.has(key));
      run.bosses = unique(raw.bosses, key => isBossMonsterType(key));
      run.firstId = typeof raw.firstId === "string" ? raw.firstId : "";
      run.incomplete = Boolean(raw.incomplete);
      for (const key of ["health","legendary","drain","regen","reflect"]) run[key] = clampInt(raw[key], 0, 999999);
      run.savings = normalizeFilmAmount(raw.savings);
      run.title = dates[raw.title] || raw.title === "none" ? raw.title : "auto";
      run.frame = unlockedFrames().some(f => f.id === raw.frame) ? raw.frame : "auto";
      return;
    }
    // 老档只复原有证据的收集记录，不能从剩余的装备反推纯模式或首件。
    run.incomplete = !isIntroFloor() && (state.tutorial.photoStarted || state.inventory.some(Boolean) || state.floor > 1);
    for (const item of state.inventory) rememberEquipment(run, item);
    for (const report of state.battleReports) {
      if (report.type === "battle") recordBosses(run, report);
    }
    if (!state.currentBattle) check();
  }

  function award(ids) {
    const run = state.achievements;
    const achieved = ids.filter(id => id && !run.done.includes(id));
    if (!achieved.length) return;
    readDates();
    const before = total();
    const gained = [];
    for (const id of achieved) {
      run.done.push(id);
      if (dates[id]) continue;
      dates[id] = getLocalDateKey();
      run.gained.push(id);
      gained.push(id);
      dirty = true;
    }
    if (!gained.length) return;
    const next = unlockedFrames().filter(f => before < f.goal).at(-1);
    notify(gained, next);
  }

  // 只从真实操作的提交点调用。战斗中采集临时数据，结算前不修改本局或跨局记录。
  function check(extra = []) {
    if (state.currentBattle || isIntroFloor()) return;
    const run = state.achievements;
    const legendary = state.inventory.filter(item => item && !item.tooLarge && getItemVisibleQuality(item).key === "legendary").length;
    run.legendary = Math.max(run.legendary, legendary);
    run.health = Math.max(run.health, getPlayerStats().maxHp);
    if (state.player.formId === "greedy") run.savings = Math.max(run.savings, getFilmCount());
    award([
      ...extra,
      run.health >= 150 && "health",
      run.savings >= 15 && "savings",
      getUnlockedSuperFormCount() === heroForms.length && "forms",
      hiddenLayerConfigs.every(layer => isHiddenLayerRescued(layer.index)) && "rescues",
      run.legendary >= equipmentSlotLimit && "legendary",
      run.bosses.length === bossMonsterKeys.size && "bosses",
      run.effects.length === photoSpecialEffects.length && "effects",
    ]);
    refreshOpenBook();
  }

  function equipment(item) {
    rememberEquipment(state.achievements, item);
    check();
  }

  function settle(report) {
    const run = state.achievements;
    const facts = report.feats || restoreBattle();
    const won = report.result === "victory";
    recordBosses(run, report);
    for (const key of ["drain","regen","reflect"]) run[key] = Math.max(run[key], facts[key]);
    check([
      facts.oneShot && "oneShot",
      facts.firstStrike && "firstStrike",
      facts.drain >= 40 && "drain",
      facts.regen >= 40 && "regen",
      facts.reflect >= 40 && "reflect",
      won && !facts.lost && countBossKillsInBattle(report) > 0 && "untouched",
      won && report.endHp === 1 && "lastHp",
    ]);
  }

  function finish() {
    const run = state.achievements;
    if (run.incomplete) return;
    award([
      run.modes.length === 1 && run.modes[0],
      run.firstId && state.inventory.some(item => item?.id === run.firstId) && "companion",
      !run.legendary && "common",
    ]);
    refreshOpenBook();
  }

  // 进度与初次点亮是两件事。同一个称号在新一局仍然可以查看进度。
  function collection(id, run) {
    switch (id) {
      case "bosses": return bossBestiaryEntries.map(({ key, floor }) => ({
        label: monsterTypes[key].name, image: getMonsterImageUrl(key), has: run.bosses.includes(key), suffix: floor + " 层",
      }));
      case "effects": return photoSpecialEffects.map(effect => ({
        label: effect.label, icon: statIconKeys[effect.stat || getBattleBadgeStat(effect)] || "amulet",
        has: run.effects.includes(effect.key),
      }));
      case "forms": return heroForms.map(form => ({
        label: form.label, image: getHeroFormImageUrl(form), has: getHeroFormLevel(form) >= 2,
      }));
      case "rescues": return hiddenLayerConfigs.map(layer => ({
        label: layer.npcName, image: getNpcImageUrl(layer.npcKey), has: isHiddenLayerRescued(layer.index),
      }));
      default: return null;
    }
  }

  function describe(id, run, parts) {
    if (parts) return `本局 ${parts.filter(item => item.has).length} / ${parts.length}`;
    if (isIntroFloor()) return "等待进塔";
    if (id === "health") return `本局最高 ${run.health} / 150`;
    if (id === "savings") return `财迷最高 ${formatFilmAmount(run.savings)} / 15.0`;
    if (id === "legendary") return `最多穿戴 ${run.legendary} / 10`;
    if (["drain", "regen", "reflect"].includes(id)) return `单场最高 ${run[id]} / 40`;
    if (run.done.includes(id)) return "本局已达成";
    if (heroModeOrder.includes(id)) {
      if (run.incomplete) return "旧档缺少完整来源记录";
      if (!run.modes.length) return "本局未获得装备";
      if (run.modes.length !== 1 || run.modes[0] !== id) return "本局已有其他来源";
      return "来源符合 · 等待通关";
    }
    switch (id) {
      case "companion":
        if (run.incomplete) return "旧档缺少首件记录";
        if (!run.firstId) return "等待第一件装备";
        return state.inventory.some(item => item?.id === run.firstId) ? "原件仍在 · 等待通关" : "本局原件已失去";
      case "common":
        if (run.legendary) return "本局穿过传说装备";
        return run.incomplete ? "旧档缺少完整记录" : "本局未穿过传说";
      default: return "本局未达成";
    }
  }

  function card([id, icon, name, text], run) {
    const parts = collection(id, run);
    const unlocked = Boolean(dates[id]);
    const done = run.done.includes(id);
    const status = run.gained.includes(id) ? "新解锁" : unlocked ? "已解锁" : "未解锁";
    const content = `
      <span class="medal-icon">${pixelArt.icon(icon)}</span>
      <span class="medal-heading"><strong>${name}</strong><small>${status}</small></span>
      <span class="medal-condition">${text}</span>
      <span class="medal-detail"><span>${describe(id, run, parts)}</span>
        ${unlocked ? `<time datetime="${dates[id]}" title="首次达成日期">首次 ${dates[id]}</time>` : ""}
        ${parts ? '<b class="medal-more">明细</b>' : ""}</span>`;
    const attrs = `class="medal-card" data-achievement="${id}" data-unlocked="${unlocked}" data-done="${done}"`;
    if (!parts) return `<article ${attrs}>${content}</article>`;
    const missing = parts.filter(item => !item.has);
    const unit = { bosses: "位首领", rescues: "人", effects: "种词条", forms: "种形态" }[id];
    return `<details ${attrs}>
      <summary>${content}</summary>
      <div class="medal-collection">
        <p>${missing.length ? `还差 ${missing.length} ${unit} · ${missing.map(item => item.label).join("、")}` : "本局已集齐"}</p>
        <ul>${parts.map(item => `<li data-collected="${item.has}">
          ${item.image ? `<img src="${item.image}" alt="">` : pixelArt.icon(item.icon)}
          <span>${item.label}</span>${item.suffix ? `<small>${item.suffix}</small>` : ""}
          <span class="visually-hidden">${item.has ? "已收集" : "未收集"}</span>
        </li>`).join("")}</ul>
      </div>
    </details>`;
  }

  let groupIndex = 1;
  function refreshOpenBook() {
    if (els.secondaryArea.open && els.secondaryArea.dataset.view === "info" && els.secondaryArea.dataset.info === "achievements") renderBook();
  }

  function renderBook() {
    const run = state.achievements;
    const page = byId("page-achievements");
    const count = total();
    const next = frames.find(f => f.goal > count);
    const opened = [...page.querySelectorAll("details[open]")].map(d => d.dataset.achievement);
    const focus = document.activeElement?.closest("[data-achievement]")?.dataset.achievement;
    const scroll = page.scrollTop;
    byId("medalSummary").innerHTML = `
      <div class="medal-count">${pixelArt.icon("crown")}<div><strong>${count} <small>/ ${catalog.length}</small></strong>
        <span>本局 ${run.done.length} · 新增 ${run.gained.length}</span></div></div>
      <div class="medal-rewards">
        <p>${next ? `再解锁 <b>${next.goal - count}</b> 枚获得${next.label}边框` : "已解锁全部塔史边框"}</p>
        <div>${frames.slice(1).map(f => `<span style="--rim:${f.light}" data-lit="${f.goal <= count}">${f.label} · ${f.goal}</span>`).join("")}</div>
      </div>`;
    const nav = byId("medalGroups");
    if (!nav.children.length) {
      groups.forEach((group, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = group.name;
        button.append(document.createElement("small"));
        button.setAttribute("aria-controls", "medalList");
        button.addEventListener("click", () => {
          groupIndex = index;
          renderBook();
          page.scrollTop = 0;
        });
        nav.append(button);
      });
    }
    [...nav.children].forEach((button, i) => {
      const items = groups[i].items;
      button.lastElementChild.textContent = `${items.filter(([id]) => dates[id]).length}/${items.length}`;
      button.setAttribute("aria-pressed", String(i === groupIndex));
    });
    const list = byId("medalList");
    list.innerHTML = groups[groupIndex].items.map(item => card(item, run)).join("");
    byId("medalTip").hidden = groupIndex !== 0;
    for (const entry of page.querySelectorAll("details")) {
      let restoring = opened.includes(entry.dataset.achievement);
      entry.open = restoring;
      if (entry.dataset.achievement === focus) entry.querySelector("summary").focus({ preventScroll: true });
      entry.addEventListener("toggle", () => {
        if (restoring) {
          restoring = false;
          return;
        }
        if (!entry.open || !entry.isConnected) return;
        // 只滚动手册正文，避免矮屏上把关闭按钮一起卷走。
        const bodyTop = page.getBoundingClientRect().top + nav.offsetHeight + 6;
        const top = entry.getBoundingClientRect().top;
        const bottom = top + entry.offsetHeight;
        if (top < bodyTop || bottom > page.getBoundingClientRect().bottom) page.scrollTop += top - bodyTop;
      });
    }
    page.scrollTop = scroll;
  }

  let toastTimer;
  let toastCount = 0;
  let toastFrame;
  function closeToast() {
    clearTimeout(toastTimer);
    toastCount = 0;
    toastFrame = null;
    const toast = byId("medalNotice");
    if (toast?.hidePopover && toast.matches(":popover-open")) toast.hidePopover();
    if (toast) toast.hidden = true;
  }

  function notify(ids, frame) {
    const toast = byId("medalNotice");
    if (!toast?.nodeType) return;
    toastCount += ids.length;
    if (frame) toastFrame = frame;
    const extra = toastCount > 1 ? ` 等 ${toastCount} 枚` : "";
    const title = `解锁「${nameOf(ids[0])}」${extra}`;
    const note = toastFrame ? `获得${toastFrame.label}边框` : "冒险手册 · 成就";
    toast.innerHTML = `${pixelArt.icon("crown")}<div><strong>${title}</strong><span>${note}</span></div>`;
    toast.hidden = false;
    if (toast.showPopover && !toast.matches(":popover-open")) toast.showPopover();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(closeToast, 3150);
  }

  // 分享图的佩戴称号与本局新成就分开。绘图开始时固定选项，快速切换不会串图。
  function suggestedTitle() {
    const { gained, done } = state.achievements;
    return gained.at(-1) || done.at(-1) || Object.keys(dates).at(-1);
  }

  function style() {
    const { gained, title, frame } = state.achievements;
    const selected = title === "auto" ? suggestedTitle() : title;
    const available = unlockedFrames();
    return {
      title: dates[selected] ? nameOf(selected) : "",
      frame: available.find(f => f.id === frame) || available.at(-1),
      names: gained.map(nameOf),
    };
  }

  function prepareShare(refresh) {
    const run = state.achievements;
    const title = byId("shareMedal");
    const rim = byId("shareRim");
    title.replaceChildren(new Option(total() ? `推荐 · ${nameOf(suggestedTitle())}` : "尚未解锁", "auto"));
    if (total()) {
      title.add(new Option("不佩戴", "none"));
      for (const [id,,name] of catalog) {
        if (dates[id]) title.add(new Option((run.gained.includes(id) ? "新 · " : "") + name, id));
      }
    }
    title.disabled = !total();
    title.value = run.title;
    rim.replaceChildren(new Option(`最高 · ${unlockedFrames().at(-1).label}`, "auto"));
    for (const frame of frames) {
      const locked = frame.goal > total();
      const option = new Option(frame.label + (locked ? `（${frame.goal} 枚）` : "边框"), frame.id);
      option.disabled = locked;
      rim.add(option);
    }
    rim.value = run.frame;
    title.onchange = rim.onchange = () => {
      if (!byId("shareDialog").open) return;
      run.title = title.value;
      run.frame = rim.value;
      saveGame();
      if (isCareerSummaryOpen()) renderCareerSummaryPanel();
      refresh();
    };
  }

  function summaryMarkup() {
    const { title, names } = style();
    const badge = title ? `<span class="career-title-mark">${pixelArt.icon("crown")}${title}</span>` : "";
    const gained = names.length ? `<div class="career-medals"><strong>本局新成就 · ${names.length}</strong>
      ${names.map(name => `<span>${name}</span>`).join("")}</div>` : "";
    return { badge, gained };
  }

  function paintFrame(ctx, width, height, frame) {
    if (!frame.goal) return;
    ctx.save();
    const stars = frame.id === "stars";
    const edge = ctx.createLinearGradient(0, 0, width, height);
    edge.addColorStop(0, frame.light);
    edge.addColorStop(.28, frame.dark);
    edge.addColorStop(.5, stars ? "#ffc4ff" : frame.light);
    edge.addColorStop(.73, frame.dark);
    edge.addColorStop(1, frame.light);
    ctx.strokeStyle = edge;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, width - 4, height - 4);
    ctx.lineWidth = 1;
    ctx.strokeRect(7, 7, width - 14, height - 14);
    for (const [x,y] of [[0,0],[width,0],[width,height],[0,height]]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(x ? -1 : 1, y ? -1 : 1);
      ctx.fillStyle = frame.dark;
      ctx.fillRect(3, 3, 48, 4);
      ctx.fillRect(3, 3, 4, 48);
      ctx.fillRect(3, 3, 20, 20);
      ctx.fillStyle = frame.light;
      ctx.fillRect(6, 6, 14, 14);
      ctx.fillRect(23, 10, 12, 3);
      ctx.fillRect(10, 23, 3, 12);
      ctx.fillStyle = "#151634";
      ctx.fillRect(9, 9, 8, 8);
      ctx.fillStyle = stars ? "#ffe893" : frame.light;
      ctx.fillRect(11, 11, 4, 4);
      if (stars) {
        for (const [sx,sy,r] of [[13,13,10],[54,7,6],[7,54,6],[73,7,3],[7,73,3]]) {
          ctx.fillRect(sx-1,sy-r,2,r*2);
          ctx.fillRect(sx-r,sy-1,r*2,2);
          ctx.fillRect(sx-3,sy-3,6,6);
        }
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function paintTitle(ctx, title, label, crown) {
    if (!title) return;
    const x = 297;
    const w = title.length * 14 + 38;
    ctx.fillStyle = "#11183ee6";
    ctx.strokeStyle = "#ffe28c";
    ctx.lineWidth = 1;
    roundRect(ctx, x, 24, w, 28, 5);
    ctx.fill();
    ctx.stroke();
    ctx.drawImage(crown, x + 8, 29, 17, 17);
    label(title, x + 29, 43, "750 14px", "#ffe794", w - 34);
  }

  const sectionHeight = names => names.length ? 36 + Math.ceil(names.length / 3) * 32 : 0;
  function paintNew(ctx, names, label) {
    if (!names.length) return;
    label(`本局新成就  ·  ${names.length}`, 34, 349, "750 16px", "#ffdc88");
    names.forEach((name, i) => {
      const x = 34 + (i % 3) * 180;
      const y = 360 + Math.floor(i / 3) * 32;
      ctx.fillStyle = "#263569";
      roundRect(ctx, x, y, 172, 25, 4);
      ctx.fill();
      ctx.fillStyle = "#77f1cb";
      ctx.fillRect(x+9, y+10, 5, 5);
      label(name, x+22, y+17, "650 14px", "#d6fff7", 143);
    });
  }

  return {
    freshRun, freshBattle, restoreBattle, readDates, restore, flush, closeToast,
    check, equipment, settle, finish, renderBook, prepareShare, style, summaryMarkup,
    paintFrame, paintTitle, sectionHeight, paintNew,
  };
})();
