// 战前预估和实战回看共用一个窗口。战报只读取当场保存的数据，不用当前装备重算旧战斗。
function getBattleReviewRows(record) {
  const lines = record.details || [];
  const turns = record.turns;
  const rows = [];
  if (!turns?.length) {
    // 兼容原先按文字保存的战报，首行可能是旧版本截断后留下的半个回合。
    for (const line of lines) {
      const match = /^第(\d+)回合/.exec(line);
      const round = match ? Number(match[1]) : null;
      if (!rows.length || (round && round !== rows.at(-1).round)) rows.push({ round, lines: [] });
      rows.at(-1).lines.push(line);
    }
    return rows;
  }
  let last = 0;
  let hp = record.startHp;
  let shield = record.startShield;
  let healed = 0;
  let kills = 0;
  for (let round = 0; round < turns.length; round++) {
    const [end, nextHp, nextShield, totalHeal, totalKills] = turns[round];
    if (end > last || nextHp !== hp || totalKills > kills) {
      const defeated = record.defeatedIds.slice(kills, totalKills).map(id => record.targets?.find(unit => unit.id === id));
      rows.push({
        round, before: hp, hp: nextHp, shieldBefore: shield, shield: nextShield,
        healed: totalHeal - healed, defeated, lines: lines.slice(last, end),
      });
    }
    last = end;
    hp = nextHp;
    shield = nextShield;
    healed = totalHeal;
    kills = totalKills;
  }
  // 进化、救援奖励属于结算。隐藏层恢复生命时不能把它算成最后一击的吸血。
  const finalHp = record.endHp ?? record.hp;
  if (last < lines.length || finalHp !== hp) {
    rows.push({ round: null, before: hp, hp: finalHp, lines: lines.slice(last), defeated: [], settlement: true });
  }
  return rows;
}

function getReviewHighlights(record, rows) {
  const highlights = [];
  const biggestLoss = Math.max(0, ...rows.map(row => row.before - row.hp));
  let guard = 0;
  let sweep = false;
  let biggestShown = false;
  for (const row of rows) {
    const text = row.lines.join(" ");
    const loss = row.before - row.hp;
    const delta = row.hp - record.startHp;
    const total = `累计 ${formatHpDelta(delta).replace("-", "−")}`;
    const kills = row.defeated;
    const shieldLost = row.shieldBefore > 0 && row.shield === 0;
    const defend = (text.match(/触发固守/g) || []).length;
    const firstGuard = !guard && defend;
    const fullGuard = guard < 5 && guard + defend >= 5;
    guard += defend;
    const firstSweep = !sweep && text.includes("横扫 ");
    if (firstSweep) sweep = true;
    const biggest = !biggestShown && loss > 0 && loss === biggestLoss;
    if (biggest) biggestShown = true;
    const add = (title, sub, tone, target) => highlights.push({ row, title, sub, tone, target });
    if (row.settlement) {
      if (text.includes("进化为") || record.hiddenRewardText || row.hp !== row.before) {
        add(record.hiddenRewardText ? "解救成功" : text.includes("进化为") ? "形态进化" : "战后结算", total, "vital");
      } else if (record.result !== "defeat" && text) add("战斗结束", modeText(row.lines.at(-1)), "gold");
    } else if (row.hp <= 0) {
      add("勇者倒下", `${total} · 战败`, "hurt");
    } else if (kills.length) {
      const killName = kills.length === 1 && kills[0] ? "击败" : `击败 ${kills.length} 只怪物`;
      const reflect = text.match(/反伤 (\d+)/);
      const note = row.healed ? `击杀回血 +${row.healed} · ` : reflect ? `反伤 ${reflect[1]} · ` : "";
      add(killName, note + total, "vital", kills.length === 1 ? kills[0] : null);
    } else if (shieldLost) {
      const absorbed = text.match(/护盾承受 (\d+)/)?.[1] || row.shieldBefore;
      const reflect = text.match(/反伤 (\d+)/);
      add("护盾耗尽", `护盾吸收 ${absorbed}` + (reflect ? ` · 反伤 ${reflect[1]}` : loss > 0 ? ` · 失血 ${loss}` : ""), "frost");
    } else if (firstGuard || fullGuard) {
      add(fullGuard ? "固守叠满" : "首次触发固守", `本场防御 +${Math.min(5, guard)}`, "gold");
    } else if (firstSweep) {
      add("触发横扫", "对相邻怪物造成伤害", "gold");
    } else if (biggest) {
      add("单次失血最多", `净损失 ${loss} 点生命`, "hurt");
    } else if (!row.round && text) {
      add("战前先攻", total, "gold");
    }
  }
  const final = rows.at(-1);
  if (final && ["timeout", "stalemate"].includes(record.result)) {
    highlights.push({ row: final, title: record.result === "timeout" ? "达到回合上限" : "速度不足", sub: describeForecast(record), tone: "gold" });
  }
  return highlights;
}

function addReviewText(node, raw, round) {
  const text = modeText(raw).replace(new RegExp(`^第${round}回合`), "");
  const pattern = /生命损失\s*\d+|护盾承受\s*\d+|触发固守|生命无损失|反伤\s*\d+|横扫|造成\s*\d+\s*点伤害|击杀回血\s*\+?\d+|[^，。： ]+倒下了/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const phrase = match[0];
    const tone = /^生命损失|勇者倒下/.test(phrase) ? "hurt" : /倒下|回血/.test(phrase) ? "vital"
      : /固守|横扫|反伤/.test(phrase) ? "gold" : "frost";
    node.append(text.slice(last, match.index));
    addUiText(node, "span", `round-mark ${tone}`, phrase);
    last = match.index + phrase.length;
  }
  node.append(text.slice(last));
}

function reviewRoundLabel(row) {
  if (row.settlement) return "结算";
  if (row.round === 0) return "先攻";
  return row.round ? String(row.round).padStart(2, "0") : "—";
}

function reviewButton(parent, style, text, callback) {
  const button = addUiText(parent, "button", style, text);
  button.type = "button";
  button.addEventListener("click", callback);
  return button;
}

function showBattleReview(record, report, trigger) {
  const dialog = els.forecastDialog;
  if (dialog.open) return;
  const list = els.forecastSteps;
  const overview = els.forecastOverview;
  const tabs = byId("reviewTabs");
  const title = byId("forecastTitle");
  const returnTo = isCareerSummaryOpen() ? els.equipmentDetailBody : els.battleLog;
  const position = returnTo.scrollTop;
  const inStory = isCareerSummaryOpen();
  if (inStory) stopCareerSummaryAutoScroll({ dismissed: true });
  const rows = getBattleReviewRows(record);
  const events = record.turns ? getReviewHighlights(record, rows) : [];
  const count = record.turns ? record.turns.length - 1 : rows.filter(entry => entry.round).length;
  const heading = report ? `第${record.floor}层战报` : "战前预估";
  title.textContent = heading;
  dialog.classList.toggle("report", report);
  dialog.classList.remove("order-study");
  dialog.querySelector(".dialog-close").setAttribute("aria-label",
    inStory ? "关闭战报，返回塔史" : report ? "关闭战报" : "关闭战前预估");
  overview.replaceChildren();
  const info = (text, style = "") => addUiText(overview, "span", style, text);
  if (report) {
    info(`生命 ${record.startHp} → ${record.endHp}`, record.endHp > 0 ? "vital" : "hurt");
    if (record.forecastResult && Number.isFinite(record.forecastHp)) {
      info(record.forecastResult === "defeat" ? "预估战败" : `预估 ${record.forecastHp} 血`, "forecast-result");
    }
    info(`护盾 ${record.startShield} → ${record.endShield}`);
    info(`击败 ${record.defeatedIds.length} 只`);
    const healed = record.turns?.at(-1)?.[3];
    if (healed) info(`击杀回血 +${healed}`);
    const loot = formatLootNames(record.lootNames);
    if (loot !== "无") info(modeText(loot));
    for (const unit of record.survivors || []) {
      const order = Number.isInteger(unit.order) && unit.order > 0 ? `${unit.order} · ` : "";
      info(`${order}${unit.name}剩 ${unit.hp} 血`, "survived");
    }
    if (!record.turns) info("旧档仅显示留存的战斗明细。", "legacy-note");
  } else {
    info(describeForecast(record));
    info(`生命 ${record.startHp} → ${record.hp}`);
    info(`护盾 ${record.startShield} → ${record.shield}`);
    if (record.evolved && record.reflectKill) info("形态进化");
    if (record.healed) info(`击杀回血 +${record.healed}`);
    if (!record.retry && record.result !== "defeat") info(`${getResourceName()} +${formatFilmAmount(record.film)}`);
    if (canStudyOrder()) reviewButton(overview, "order-try", "换序试算", showOrderStudy);
  }
  tabs.hidden = false;
  tabs.replaceChildren();
  tabs.setAttribute("aria-label", report ? "战报显示方式" : "预估记录显示方式");
  let view = "";
  let keyScroll = 0;
  let allScroll = 0;
  const keyButton = reviewButton(tabs, "", "关键", () => display("key"));
  keyButton.setAttribute("aria-label", "关键回合");
  keyButton.hidden = !events.length;
  const allButton = reviewButton(tabs, "", record.turns ? `全部 ${count} 回合` : "已有明细", () => display("all"));
  const display = (next, target) => {
    if (next === view && !target) return;
    if (view === "key") keyScroll = list.scrollTop;
    if (view === "all") allScroll = list.scrollTop;
    view = next;
    const key = view === "key";
    keyButton.setAttribute("aria-pressed", String(key));
    allButton.setAttribute("aria-pressed", String(!key));
    list.setAttribute("aria-label", key ? "战斗关键回合" : "完整回合记录");
    list.replaceChildren();
    let marked;
    if (key) {
      const cols = addUiText(list, "li", "round-cols");
      for (const label of ["回合", "关键变化", "勇者生命"]) addUiText(cols, "span", "", label);
      for (const event of events) {
        const { row, title, sub, tone, target: unit } = event;
        const item = addUiText(list, "li");
        const link = reviewButton(item, "round-link", "", () => display("all", row));
        addUiText(link, "span", "round-num", reviewRoundLabel(row));
        const column = addUiText(link, "span");
        const label = addUiText(column, "span", `round-evt ${tone}`, title);
        if (unit) {
          if (unit.order) addUiText(label, "span", "round-order", unit.order);
          label.append(unit.name);
        }
        addUiText(column, "span", "round-insight", sub);
        const delta = addUiText(link, "span", "round-delta", `${row.before} `);
        addUiText(delta, "i", "", "→");
        addUiText(delta, "b", row.hp < row.before ? "hurt" : row.hp > row.before ? "vital" : "frost", row.hp);
        addUiText(link, "span", "round-chev", "›").setAttribute("aria-hidden", "true");
        const where = row.round ? `第 ${row.round} 回合` : reviewRoundLabel(row);
        link.setAttribute("aria-label", `查看${where}，${label.textContent}，${sub}，生命从 ${row.before} 到 ${row.hp}`);
      }
    } else {
      if (!rows.length) addUiText(list, "li", "legacy-note", "本场没有留存详细回合。");
      for (const row of rows) {
        const li = addUiText(list, "li", "round-row");
        li.dataset.round = row.round ?? "end";
        addUiText(li, "span", "round-num", reviewRoundLabel(row));
        const content = addUiText(li, "div");
        row.lines.forEach((line, i) => addReviewText(addUiText(content, "span",
          i && !/^第\d+回合/.test(line) ? "round-note" : "round-entry"), line, row.round));
        if (!row.lines.length) addUiText(content, "span", "", `生命 ${row.before} → ${row.hp}`);
        if (row === target) {
          li.classList.add("round-focus");
          marked = li;
        }
      }
    }
    if (marked) {
      allButton.focus({ preventScroll: true });
      list.scrollTop += marked.getBoundingClientRect().top - list.getBoundingClientRect().top - 8;
    } else list.scrollTop = key ? keyScroll : allScroll;
  };
  dialog.showModal();
  display(events.length ? "key" : "all");
  dialog.addEventListener("close", () => {
    tabs.replaceChildren();
    list.replaceChildren();
    overview.replaceChildren();
    dialog.classList.remove("order-study");
    if (trigger?.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
    if (report) returnTo.scrollTop = position;
  }, { once: true });
}

function canStudyOrder() {
  if (isEquipmentLocked() || isHiddenLayerActive() || isBossFloor(state.floor) || isImageInputBusy()) return false;
  const selected = getSelectedEnemies();
  return selected.length >= 2 && selected.length <= 3 && selected.every(unit => unit.hp > 0 && !isNonCombatEnemy(unit));
}

function showOrderStudy() {
  if (!canStudyOrder()) return;
  const encounter = state.encounterId;
  const ids = [...state.selectedEnemyIds];
  const dialog = els.forecastDialog;
  const list = els.forecastSteps;
  const tabs = byId("reviewTabs");
  const heading = byId("forecastTitle");
  const overview = els.forecastOverview;
  const restore = [tabs, overview, list].map(el => [...el.childNodes]);
  const oldScroll = list.scrollTop;
  const before = forecastBattle(ids).summary;
  if (!before) return;
  const sameBattle = () => canStudyOrder() && encounter === state.encounterId &&
    state.selectedEnemyIds.length === ids.length && ids.every((id, index) => id === state.selectedEnemyIds[index]);
  const renderOrder = (units, summary, title, better) => {
    const row = addUiText(list, "li", "order-result");
    addUiText(row, "div", "order-kicker", title);
    const line = addUiText(row, "div", "line-up");
    for (const id of units) {
      const enemy = state.enemies.find(unit => unit.id === id);
      if (line.childElementCount) addUiText(line, "i", "", "→");
      const group = addUiText(line, "span");
      const icon = addUiText(group, "img");
      icon.src = getMonsterImageUrl(enemy.typeKey);
      icon.alt = "";
      group.append(enemy.name);
      if (getSelectedEnemies().filter(other => other.name === enemy.name).length > 1) {
        addUiText(group, "b", "order-source", `原${ids.indexOf(id) + 1}`);
      }
    }
    const hp = addUiText(row, "div", "order-health" + (better ? " good" : ""));
    if (summary.result === "defeat") addUiText(hp, "span", "", "会倒下");
    else {
      hp.append(summary.result === "victory" ? "剩 " : "未全胜，剩 ");
      addUiText(hp, "span", "", summary.hp);
      hp.append(" 血");
    }
  };
  dialog.classList.add("order-study");
  heading.textContent = "换序试算";
  tabs.replaceChildren();
  reviewButton(tabs, "order-back", "返回预估", () => {
    dialog.classList.remove("order-study");
    heading.textContent = "战前预估";
    [tabs, overview, list].forEach((el, index) => el.replaceChildren(...restore[index]));
    list.scrollTop = oldScroll;
    overview.querySelector(".order-try")?.focus({ preventScroll: true });
  });
  overview.textContent = `第 ${state.floor} 层 · 战前生命 ${state.player.hp}`;
  const compare = (a, b) => {
    if (!sameBattle()) { dialog.close(); return; }
    const next = [...ids];
    [next[a], next[b]] = [next[b], next[a]];
    const after = forecastBattle(next).summary;
    if (!after) return;
    list.replaceChildren();
    const winner = (x, y) => x.result === "victory" && (y.result !== "victory" || x.hp > y.hp);
    renderOrder(ids, before, "当前顺序", winner(before, after));
    renderOrder(next, after, ids.length === 2 ? "交换先后" : `交换第 ${a + 1}、${b + 1} 只`, winner(after, before));
    overview.querySelectorAll("[data-pair]").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.pair === `${a}-${b}`));
    });
    const actions = addUiText(list, "li", "order-actions");
    reviewButton(actions, "order-confirm", "采用试算顺序", () => {
      if (!dialog.open || !sameBattle()) return;
      state.selectedEnemyIds = next;
      dialog.close();
      saveGame();
      render({ skipBgmEnsure: true });
    });
    list.scrollTop = 0;
  };
  if (ids.length === 3) {
    const group = addUiText(overview, "span", "order-pairs");
    for (const [a, b] of [[0, 1], [1, 2], [0, 2]]) {
      const button = reviewButton(group, "", `${a + 1} ↔ ${b + 1}`, () => compare(a, b));
      button.dataset.pair = `${a}-${b}`;
      button.setAttribute("aria-label", `交换第 ${a + 1}、${b + 1} 只怪物试算`);
    }
  }
  compare(0, 1);
  tabs.querySelector("button").focus({ preventScroll: true });
}

function makeReportLink(entry, row) {
  const button = document.createElement("button");
  button.className = "battle-report-toggle";
  button.type = "button";
  button.setAttribute("aria-label", `${modeText(entry.summary)} 查看战报`);
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-controls", "forecastDialog");
  const words = addUiText(button, "span", "report-words");
  const name = entry.monsterName || "敌人";
  const foes = name.split("、");
  const heading = foes.length > 1 && foes.every(foe => foe === foes[0]) ? `${foes[0]} ×${foes.length}` : name;
  const tag = entry.result === "victory" ? entry.summary.split(" · ")[0] : "";
  if (tag && !entry.hiddenLayer && !isBossRewardFloor(entry.floor) && !isBossFloor(entry.floor) && tag.length <= 3) {
    addUiText(words, "b", "", `${tag} · 第${entry.floor}层 ${heading}`);
    const loot = formatLootNames(entry.lootNames);
    const hp = formatHpDelta(entry.hpDelta).replace("-", "−");
    const remain = tag === "险胜" ? ` · 剩 ${entry.endHp} 血` : "";
    addUiText(words, "b", "", `生命 ${hp}${remain}${loot !== "无" ? " · " + modeText(loot) : ""}`);
  } else {
    words.textContent = modeText(entry.summary);
  }
  addUiText(addUiText(button, "span", "view-report", "战报"), "i").setAttribute("aria-hidden", "true");
  button.addEventListener("click", () => showBattleReview(entry, true, button));
  row.lastChild.replaceWith(button);
}

function getFinalBattleReport() {
  if (!isCareerSummaryOpen() || (!isPlayerDefeated() && !state.gameClear)) return null;
  const report = state.battleReports.find(entry => entry.type === "battle");
  if (!report || report.floor !== state.floor) return null;
  return report.result === (state.gameClear ? "victory" : "defeat") ? report : null;
}

function updateEndingAction() {
  if (!state.gameClear && !isPlayerDefeated()) return;
  const button = els.attackBtn;
  if (getFinalBattleReport()) {
    button.textContent = "回看战报";
    button.setAttribute("aria-label", "回看最后一战的战报");
    button.setAttribute("aria-controls", "forecastDialog");
    button.setAttribute("aria-haspopup", "dialog");
  } else {
    button.textContent = state.gameClear ? "塔史结局" : "战败结局";
    button.setAttribute("aria-label", "查看" + button.textContent);
    button.removeAttribute("aria-controls");
    button.removeAttribute("aria-haspopup");
  }
}

function renderLiveAttacker() {
  if (!lastAttacker || !state.currentBattle || !state.autoBattleTimer) return false;
  const { id, name, round, changes } = lastAttacker;
  const order = getEnemySelectionOrder(id);
  const bar = els.battleReadout;
  bar.replaceChildren();
  bar.classList.add("color-readout");
  addUiText(bar, "span", "turn", `第 ${round} 回合`);
  const actor = addUiText(bar, "span", "who");
  if (order) addUiText(actor, "span", "", order);
  actor.append(name);
  for (const change of changes) {
    const tone = change.startsWith("盾") ? "defend" : change.startsWith("生命") ? "loss" : "";
    addUiText(bar, "span", tone, change);
  }
  return true;
}
