// 每场战斗绑定一份数据。预估使用独立副本，只有实战接入音效、暗门与统计。
// 纯计算工具、怪物与装备定义由 app.js 提供。这里不读写 DOM、存档或计时器。
function createBattleEngine(state, effects = {}) {

  // 先记录出手，再列出这次出手引起的击杀和回复。
  let actionLine = 0;

  // 仅实战和打开的详细预估记录回合边界。每行依次保存明细截止位置、生命、盾、
  // 累计击杀回血、累计击败数。连击的多条文字仍属于同一次行动，0 表示先攻。
  function recordTurn() {
    const battle = state.currentBattle;
    if (!battle?.turns || !battle.details) return;
    battle.turns.push([battle.details.length, state.player.hp, state.player.shield,
      state.battleSpecial.formHeal || 0, battle.defeatedIds.length]);
  }

  function prepareBattle() {
    state.battleClock = null;
    state.battleSpecial = createDefaultBattleSpecial();
    resetEquippedBattleRuntimeSpecialStates();
    const enemies = getActiveBattleEnemies();
    applyBattleStartEnemyAuras(enemies);
    lockBattleStartDefenseBreak(enemies);
    state.player.shield = getBattleStats().shield;
    // 以开战实际补满的护盾为战报起点，不能沿用上一战的余盾。
    state.currentBattle.startShield = state.player.shield;
    state.player.shieldMonsterId = state.encounterId;
    actionLine = 0;
    applyBattleStartHeroEffects(enemies);
    actionLine = state.currentBattle.details?.length || 0;
    applyPreBattleFormEffects();
    recordTurn();
    state.battleClock = makeBattleClock(getBattleStats(), getActiveBattleEnemies());
  }

  // 开战先攻、破盾反伤也能直接结束战斗。由调用方一次性提交结算。
  function stepBattle() {
    if (state.player.hp <= 0) return "defeat";
    if (!getActiveBattleEnemies().length) return "victory";
    const stats = getBattleStats();
    const clock = state.battleClock ??= makeBattleClock(stats, getActiveBattleEnemies());
    if (clock.round > state.currentBattle.roundLimit) return "timeout";
    const enemyClock = getNextEnemyClock();
    if (clock.hero === Infinity && (!enemyClock || enemyClock.time === Infinity)) return "stalemate";
    actionLine = state.currentBattle.details?.length || 0;
    // 速度 3 和 6 等会累积小数误差，同刻仍让勇者先动。
    if (!enemyClock || clock.hero <= enemyClock.time + 1e-9) {
      const killed = resolveHeroStrike(clock.round);
      // 击杀可能解除战士压制，或触发速度词条。下一次出手应使用变化后的速度。
      clock.hero += getActionInterval(killed ? getBattleStats().speed : stats.speed);
    } else {
      const enemy = state.enemies.find((item) => item.id === enemyClock.id);
      if (enemy) resolveMonsterStrike(enemy, stats, clock.round);
      if (enemy?.hp <= 0 && state.activeEnemyIds.length) {
        // 反伤发生在两次出手之间，保留勇者已经等过的进度。
        const speed = getBattleStats().speed;
        if (speed > 0 && speed !== stats.speed) {
          const left = stats.speed > 0 ? Math.max(0, clock.hero - enemyClock.time) * stats.speed : 1;
          clock.hero = enemyClock.time + left / speed;
        }
      }
      enemyClock.time += getActionInterval(getEffectiveEnemySpeed(enemy, getActiveBattleEnemies()));
    }
    recordTurn();
    clock.round += 1;
    if (state.player.hp <= 0) return "defeat";
    if (!getActiveBattleEnemies().length) return "victory";
    return clock.round > state.currentBattle.roundLimit ? "timeout" : "";
  }

  function lockBattleStartDefenseBreak(enemies = getActiveBattleEnemies(), battleSpecial = state.battleSpecial) {
    if (!battleSpecial) return;
    const breakCount = getAliveTraitEnemies(enemies).filter((enemy) => hasTrait(enemy, "defenseBreakAura")).length;
    battleSpecial.defenseBreakSourceCount = breakCount;
    battleSpecial.defenseBreakRatio = getEnemyDefenseBreakRatioForCount(breakCount);
    battleSpecial.defenseBreakBase = breakCount > 0
      ? Math.max(0, getPlayerBattleStats(battleSpecial).def || 0)
      : 0;
  }

  function expandEnemiesForBattle(enemies) {
    if (shouldSummonArchmageMages(enemies)) {
      const archmage = enemies[0];
      const leftMage = makeSummonedMage(archmage, 0);
      const battleArchmage = { ...archmage, slot: 1, summonedBattleCenter: true, summonBattleKind: "archmage" };
      const rightMage = makeSummonedMage(archmage, 2);
      state.enemies = [leftMage, battleArchmage, rightMage];
      state.enemyFaceDownIds = new Set();
      state.enemyFlipDownIds = new Set();
      return getExpandedBossTargetEnemies(state.enemies);
    }
    if (!shouldSummonKnightCaptainGuards(enemies)) return enemies;
    const captain = enemies[0];
    const leftGuard = makeSummonedGuard(captain, 0);
    const battleCaptain = { ...captain, slot: 1, summonedBattleCenter: true, summonBattleKind: "knightCaptain" };
    const rightGuard = makeSummonedGuard(captain, 2);
    state.enemies = [leftGuard, battleCaptain, rightGuard];
    state.enemyFaceDownIds = new Set();
    state.enemyFlipDownIds = new Set();
    return getExpandedBossTargetEnemies(state.enemies);
  }

  function shouldSummonKnightCaptainGuards(enemies) {
    return state.floor === 30
      && Array.isArray(enemies)
      && enemies.length === 1
      && enemies[0]?.typeKey === "knightCaptain"
      && hasTrait(enemies[0], "summonGuards")
      && !enemies[0].summonedBattleCenter;
  }

  function shouldSummonArchmageMages(enemies) {
    return state.floor === 38
      && Array.isArray(enemies)
      && enemies.length === 1
      && enemies[0]?.typeKey === "archmage"
      && hasTrait(enemies[0], "summonMageOnAttack")
      && !enemies[0].summonedBattleCenter;
  }

  function applyBattleStartEnemyAuras(enemies = getActiveBattleEnemies()) {
    const activeEnemies = Array.isArray(enemies) ? enemies.filter(Boolean) : [];
    const shieldBonus = sumEnemyTraitValues(activeEnemies, "teamShield");
    if (shieldBonus > 0) {
      for (const enemy of activeEnemies) {
        enemy.maxShield = Math.max(0, enemy.maxShield || 0) + shieldBonus;
        enemy.shield = Math.max(0, enemy.shield || 0) + shieldBonus;
      }
    }
  }

  function applyBattleStartHeroEffects(enemies = getActiveBattleEnemies()) {
    const activeEnemies = Array.isArray(enemies) ? enemies.filter((enemy) => enemy?.hp > 0) : [];
    if (activeEnemies.some((enemy) => hasTrait(enemy, "breakShield")) && state.player.shield > 0) {
      const sourceEnemy = activeEnemies.find((enemy) => hasTrait(enemy, "breakShield"));
      const shieldLoss = state.player.shield;
      state.player.shield = 0;
      if (state.currentBattle.feats) state.currentBattle.feats.lost = true;
      const reflectResult = applyShieldReflectDamageToEnemy(sourceEnemy, shieldLoss);
      const reflectText = reflectResult.totalDamage > 0 ? `，反伤 ${reflectResult.totalDamage}` : "";
      addActionLine(`警卫破盾，护盾清空 ${shieldLoss}${reflectText}。`);
    }
  }

  function buildHeroAttackActionContext() {
    const context = {
      strikeCount: 1,
      sweepRatio: 0,
      shieldDamageRatio: 0,
      lifestealMultiplier: 1,
      attackMultiplier: 1,
      triggeredLabels: [],
      sweepInstances: [],
      shieldCrashInstances: [],
      lifestealInstances: [],
      heavyStrikeInstances: [],
    };
    const triggered = consumeBattleCooldownTriggers("attack");
    for (const instance of triggered) {
      const { effect } = instance;
      if (!effect) continue;
      context.triggeredLabels.push(effect.label);
      if (effect.kind === "cooldownStack") {
        applyCooldownStackGain(instance, state.battleSpecial);
      } else if (effect.key === "sweep") {
        context.sweepRatio = Math.max(context.sweepRatio, effect.spreadRatio || 0);
        context.sweepInstances.push(instance);
      } else if (effect.key === "doubleStrikeSpeedDown") {
        context.strikeCount = Math.max(context.strikeCount, effect.strikeCount || 2);
      } else if (effect.key === "shieldCrashAttackDown") {
        context.shieldDamageRatio += effect.shieldDamageRatio || 0;
        context.shieldCrashInstances.push(instance);
      } else if (effect.key === "lifestealMultiplier") {
        context.lifestealMultiplier = Math.max(context.lifestealMultiplier, effect.multiplier || 1);
        context.lifestealInstances.push(instance);
      } else if (effect.key === "heavyStrike") {
        context.attackMultiplier = Math.max(context.attackMultiplier, effect.attackMultiplier || 1);
        context.heavyStrikeInstances.push(instance);
      }
    }
    return context;
  }

  function makeHeroStrikeContextForIndex(actionContext = {}, strikeIndex = 0) {
    const isFirstStrike = strikeIndex === 0;
    return {
      attackMultiplier: isFirstStrike ? Math.max(1, actionContext.attackMultiplier || 1) : 1,
      shieldDamageRatio: isFirstStrike ? Math.max(0, actionContext.shieldDamageRatio || 0) : 0,
      sweepRatio: isFirstStrike ? Math.max(0, actionContext.sweepRatio || 0) : 0,
      lifestealMultiplier: isFirstStrike ? Math.max(1, actionContext.lifestealMultiplier || 1) : 1,
      shieldCrashInstances: isFirstStrike ? (actionContext.shieldCrashInstances || []) : [],
      lifestealInstances: isFirstStrike ? (actionContext.lifestealInstances || []) : [],
      heavyStrikeInstances: isFirstStrike ? (actionContext.heavyStrikeInstances || []) : [],
      triggeredLabels: isFirstStrike ? (actionContext.triggeredLabels || []) : [],
    };
  }

  function addBattleValueToInstances(instances = [], amount = 0) {
    const value = Math.max(0, Math.trunc(Number(amount) || 0));
    if (value <= 0) return;
    for (const instance of instances) {
      if (!instance?.state) continue;
      instance.state.battleValue = (instance.state.battleValue || 0) + value;
      instance.state.lastBattleValue = value;
    }
  }

  function resolveHeroStrike(round) {
    const actionContext = buildHeroAttackActionContext();
    const results = resolveHeroStrikeAgainstEnemy(getHeroTargetEnemy(), "attack", actionContext);
    const defeatedAny = results.some((hit) => hit.defeated || hit.sweepResults.some((target) => target.defeated));

    for (const hitResult of results) {
      const rawDamage = hitResult.rawDamage;
      const shieldCrashDamage = hitResult.shieldCrashDamage;
      const shieldLoss = hitResult.shieldLoss;
      const hpDamage = hitResult.hpDamage;
      const traitChanges = hitResult.traitChanges || [];

      const parts = [];
      if (rawDamage + shieldCrashDamage <= 0) {
        parts.push("未破防");
      } else {
        if (hpDamage > 0) parts.push(`造成 ${hpDamage} 点伤害`);
      }
      if (shieldLoss > 0) parts.push(`削去护盾 ${shieldLoss}`);
      if (shieldCrashDamage > 0) parts.push(`护盾追加 ${shieldCrashDamage}`);
      if (hitResult.healed > 0 || hitResult.shieldRecovered > 0) {
        const recoveryParts = hitResult.healed > 0 ? [`吸血 +${hitResult.healed}`] : [];
        if (hitResult.shieldRecovered > 0) recoveryParts.push(`护盾+${hitResult.shieldRecovered}`);
        parts.push(recoveryParts.join("，"));
      }
      if (hitResult.strikeCount > 1) parts.push(`连击${hitResult.strikeIndex + 1}/${hitResult.strikeCount}`);
      if (hitResult.sweepResults?.length) {
        parts.push(`横扫 ${hitResult.sweepResults.map((result) => `${result.enemyName} −${result.totalDamage}`).join("、")}`);
      }
      parts.push(...traitChanges);
      addActionLine(`第${round}回合勇者进攻${hitResult.enemyName}，${parts.join("，")}。`);
    }

    if (effects.impact && results.length) {
      const damage = results.reduce((sum, hit) =>
        sum + hit.totalDamage + hit.sweepResults.reduce((extra, target) => extra + target.totalDamage, 0), 0);
      const title = results.some((hit) => hit.enemyId !== results[0].enemyId || hit.sweepResults.length)
        ? "合计" : results[0].enemyName;
      const labels = actionContext.triggeredLabels.join(" · ");
      effects.impact([`第 ${round} 回合`, labels, `${title} ${damage ? "−" + damage : "未破防"}`, defeatedAny ? "击败" : ""].filter(Boolean).join("　"));
    }
    return defeatedAny;
  }

  function resolveHeroStrikeAgainstEnemy(initialEnemy = getHeroTargetEnemy(), source = "attack", actionContext = null) {
    if (!actionContext && source === "attack") actionContext = buildHeroAttackActionContext();
    const strikeCount = Math.max(1, actionContext?.strikeCount || 1);
    const results = [];
    let enemy = initialEnemy;

    for (let strikeIndex = 0; strikeIndex < strikeCount; strikeIndex += 1) {
      if (!enemy || enemy.hp <= 0 || !state.activeEnemyIds.includes(enemy.id)) break;

      const strikeContext = makeHeroStrikeContextForIndex(actionContext || {}, strikeIndex);
      const currentStats = getBattleStats(state.activeEnemyIds);
      const hitResult = applyHeroDamageToEnemy(enemy, currentStats, source, strikeContext);
      const totalDamage = hitResult.totalDamage;
      addBattleValueToInstances(strikeContext.shieldCrashInstances, hitResult.shieldCrashDamage);
      addBattleValueToInstances(strikeContext.heavyStrikeInstances, hitResult.totalDamage);
      const sweepResults = triggerSweepDamage(enemy, totalDamage, source, strikeContext.sweepRatio);
      let healed = 0;
      let shieldRecovered = 0;
      const lifesteal = currentStats.lifesteal || 0;
      if (lifesteal > 0) {
        const recovery = applyHeroLifestealAfterStrike(currentStats, Math.max(0, Math.trunc(lifesteal * Math.max(1, strikeContext.lifestealMultiplier || 1))));
        healed = recovery.hp;
        shieldRecovered = recovery.shield;
        addBattleValueToInstances(strikeContext.lifestealInstances, healed + shieldRecovered);
      }

      const defeated = enemy.hp <= 0;
      results.push({
        ...hitResult,
        enemyId: enemy.id,
        enemyName: enemy.name,
        healed,
        lifesteal,
        strikeIndex,
        strikeCount,
        sweepResults,
        defeated,
        shieldRecovered,
      });

      if (defeated) {
        defeatEnemy(enemy);
        enemy = source === "attack" ? getHeroTargetEnemy() : null;
      } else if (sweepResults.some((result) => result.defeated)) {
        enemy = source === "attack" ? getHeroTargetEnemy() : null;
      }
    }

    return results;
  }

  // 实战才有 feats。逐次记录命中，不能把连击两段相加当作一击。
  function damageEnemy(enemy, damage) {
    const before = enemy.hp;
    const shieldLoss = Math.min(enemy.shield || 0, damage);
    enemy.shield = Math.max(0, (enemy.shield || 0) - shieldLoss);
    const hpDamage = Math.max(0, damage - shieldLoss);
    enemy.hp = Math.max(0, enemy.hp - hpDamage);
    const feats = state.currentBattle?.feats;
    if (feats && before > 0 && enemy.hp === 0) {
      if (before === enemy.maxHp) feats.oneShot = true;
      if (!feats.enemyActed) feats.firstStrike = true;
    }
    return { shieldLoss, hpDamage, totalDamage: shieldLoss + hpDamage };
  }

  function applyHeroDamageToEnemy(enemy, stats, source = "attack", context = {}) {
    const attackMultiplier = Math.max(1, context.attackMultiplier || 1);
    const rawDamage = Math.max(0, Math.trunc((stats.atk || 0) * attackMultiplier) - getEffectiveEnemyDefense(enemy, stats));
    const shieldCrashDamage = getShieldCrashDamage(state.player.shield, context.shieldDamageRatio || 0);
    let damage = rawDamage + shieldCrashDamage;
    damage = applyEnemyIncomingDamageModifiers(enemy, damage, getActiveBattleEnemies());

    const { shieldLoss, hpDamage, totalDamage } = damageEnemy(enemy, damage);
    if (source === "attack" || source === "prebattle" || totalDamage > 0) effects.enemyHit?.(enemy.id);
    const traitChanges = triggerEnemyDamagedTraits(enemy);

    return {
      rawDamage,
      shieldCrashDamage,
      shieldLoss,
      hpDamage,
      totalDamage,
      traitChanges,
      source,
    };
  }

  function triggerSweepDamage(sourceEnemy, totalDamage, source = "attack", ratioOverride = 0) {
    const ratio = Math.max(0, Number(ratioOverride) || 0);
    if (ratio <= 0 || totalDamage <= 0) return [];
    const spreadDamage = Math.floor(totalDamage * ratio);
    if (spreadDamage <= 0) return [];
    const targets = getSweepNeighborEnemies(sourceEnemy);
    const results = [];
    for (const target of targets) {
      const beforeAlive = target.hp > 0;
      const hitResult = applyFixedHeroDamageToEnemy(target, spreadDamage, source);
      if (!hitResult.totalDamage) continue;
      const defeated = beforeAlive && target.hp <= 0;
      results.push({
        ...hitResult,
        enemyId: target.id,
        enemyName: target.name,
        defeated,
      });
      if (defeated) defeatEnemy(target);
    }
    return results;
  }

  function getSweepNeighborEnemies(sourceEnemy) {
    if (!sourceEnemy) return [];
    const sourceIndex = getEnemyVisualIndex(sourceEnemy);
    if (sourceIndex < 0) return [];
    return state.enemies
      .map((enemy, visualIndex) => ({ enemy, visualIndex }))
      .filter((entry) => entry.enemy.id !== sourceEnemy.id && entry.enemy.hp > 0 && state.activeEnemyIds.includes(entry.enemy.id))
      .sort((a, b) => Math.abs(a.visualIndex - sourceIndex) - Math.abs(b.visualIndex - sourceIndex) || a.visualIndex - b.visualIndex)
      .slice(0, 2)
      .map((entry) => entry.enemy);
  }

  function getEnemyVisualIndex(enemy) {
    if (!enemy) return -1;
    return state.enemies.findIndex((item) => item.id === enemy.id);
  }

  function applyFixedHeroDamageToEnemy(enemy, damage, source = "sweep") {
    const fixedDamage = Math.max(0, Math.trunc(damage || 0));
    const modifiedDamage = applyEnemyIncomingDamageModifiers(enemy, fixedDamage, getActiveBattleEnemies());
    const { shieldLoss, hpDamage, totalDamage } = damageEnemy(enemy, modifiedDamage);
    if (totalDamage > 0 || fixedDamage > 0) effects.enemyHit?.(enemy.id);
    const traitChanges = fixedDamage > 0 ? triggerEnemyDamagedTraits(enemy) : [];
    return {
      rawDamage: fixedDamage,
      shieldCrashDamage: 0,
      shieldLoss,
      hpDamage,
      totalDamage,
      traitChanges,
      source,
    };
  }

  function hasActiveShieldReflect() {
    return getEquippedPhotoEffectInstances("shieldReflect").length > 0;
  }

  function applyShieldReflectDamageToEnemy(enemy, shieldLoss = 0) {
    const damage = Math.max(0, Math.trunc(Number(shieldLoss) || 0));
    if (!enemy || damage <= 0 || !hasActiveShieldReflect()) {
      return { rawDamage: damage, shieldLoss: 0, hpDamage: 0, totalDamage: 0, defeated: false };
    }
    const wasAlive = enemy.hp > 0 && state.activeEnemyIds.includes(enemy.id);
    const result = applyFixedHeroDamageToEnemy(enemy, damage, "shieldReflect");
    const defeated = wasAlive && enemy.hp <= 0;
    if (defeated) defeatEnemy(enemy);
    effects.reflect?.(result.totalDamage, defeated);
    if (state.currentBattle?.feats) state.currentBattle.feats.reflect += result.totalDamage;
    addBattleValueToInstances(getEquippedPhotoEffectInstances("shieldReflect"), result.totalDamage);
    return { ...result, defeated };
  }

  function applyPreBattleFormEffects() {
    const config = getHeroFormLevelConfig();
    if ((!config.preBattleStrike && !config.preBattleStrikeBySpeedDiff) || state.battleSpecial.preBattleStruck) return;
    state.battleSpecial.preBattleStruck = true;
    const targets = getActiveBattleEnemies();
    if (!targets.length) return;
    const hitNames = [];
    if (config.preBattleStrikeBySpeedDiff) {
      const enemy = targets.find((item) => getEnemyVisualIndex(item) === 0) || targets[0];
      if (!enemy || enemy.hp <= 0) return;
      const stats = getBattleStats(state.activeEnemyIds);
      const strikeCount = Math.max(0, Math.trunc((stats.speed || 0) - getEffectiveEnemySpeed(enemy, targets)));
      for (let i = 0; i < strikeCount; i += 1) {
        if (enemy.hp <= 0 || !state.activeEnemyIds.includes(enemy.id)) break;
        const results = resolveHeroStrikeAgainstEnemy(enemy, "prebattle");
        if (!results.length) break;
        const totalDamage = results.reduce((sum, result) => sum + result.hpDamage, 0);
        hitNames.push(`${enemy.name}${totalDamage}`);
      }
      if (hitNames.length) addActionLine(`速度形态先攻：${hitNames.join("，")}。`);
      return;
    }
    for (const enemy of targets) {
      if (enemy.hp <= 0) continue;
      const results = resolveHeroStrikeAgainstEnemy(enemy, "prebattle");
      if (!results.length) continue;
      const totalDamage = results.reduce((sum, result) => sum + result.hpDamage, 0);
      const label = results.length > 1 ? `${enemy.name}${totalDamage}（连击${results.length}）` : `${enemy.name}${totalDamage}`;
      hitNames.push(label);
    }
    if (hitNames.length) addActionLine(`速度形态先攻：${hitNames.join("，")}。`);
  }

  function buildHeroHitActionContext() {
    const context = {
      regenMultiplier: 1,
      triggeredLabels: [],
      regenInstances: [],
    };
    const triggered = consumeBattleCooldownTriggers("hit");
    for (const instance of triggered) {
      const { effect } = instance;
      if (!effect) continue;
      context.triggeredLabels.push(effect.label);
      if (effect.kind === "cooldownStack") {
        applyCooldownStackGain(instance, state.battleSpecial);
      } else if (effect.key === "regenMultiplier") {
        context.regenMultiplier = Math.max(context.regenMultiplier, effect.multiplier || 1);
        context.regenInstances.push(instance);
      }
    }
    return context;
  }

  function resolveMonsterStrike(enemy, stats, round) {
    const feats = state.currentBattle?.feats;
    if (feats) feats.enemyActed = true;
    const hitCount = getTraitValue(enemy, "multiHit", 1);
    let totalHpLoss = 0;
    let totalShieldLoss = 0;
    let totalRegen = 0;
    let totalShieldRecovery = 0;
    let totalReflect = 0;
    let monsterStealTotal = 0;
    let immuneCount = 0;
    let attackActionCount = 0;
    const traitChanges = [];

    for (let i = 0; i < hitCount; i += 1) {
      const summoned = trySummonArchmageMage(enemy);
      if (summoned) {
        traitChanges.push(`召唤${summoned.name}`);
        continue;
      }
      attackActionCount += 1;
      const currentStatsBeforeHit = getBattleStats(state.activeEnemyIds);
      const monsterAtk = getMonsterAttackForStrike(enemy, currentStatsBeforeHit, getActiveBattleEnemies());
      const damage = hasTrait(enemy, "magic") ? Math.max(0, monsterAtk) : Math.max(0, monsterAtk - currentStatsBeforeHit.def);
      const immunity = getHeroFormLevelConfig().damageImmunity || 0;
      const isImmune = state.battleSpecial.damageImmuneUsed < immunity && damage > 0;
      if (isImmune) {
        state.battleSpecial.damageImmuneUsed += 1;
        immuneCount += 1;
      }
      const effectiveDamage = isImmune ? 0 : damage;
      const shieldLoss = Math.min(state.player.shield, effectiveDamage);
      const hpLoss = effectiveDamage - shieldLoss;
      if (feats && (hpLoss > 0 || shieldLoss > 0)) feats.lost = true;
      state.player.shield -= shieldLoss;
      state.player.hp = Math.max(0, state.player.hp - hpLoss);
      totalHpLoss += hpLoss;
      totalShieldLoss += shieldLoss;
      effects.heroHit?.();
      if (shieldLoss > 0) {
        const reflectResult = applyShieldReflectDamageToEnemy(enemy, shieldLoss);
        totalReflect += reflectResult.totalDamage || 0;
      }
      const hitContext = buildHeroHitActionContext();
      if (hitContext.triggeredLabels.length) traitChanges.push(`触发${hitContext.triggeredLabels.join("、")}`);

      const currentStats = getHeroFormLevelConfig().missingHpRegenStep
        ? currentStatsBeforeHit
        : getBattleStats(state.activeEnemyIds);
      if (state.player.hp > 0 && currentStats.regen > 0) {
        const regenResult = applyHeroRegenAfterHit(currentStats, hitContext.regenMultiplier);
        totalRegen += regenResult.hp;
        totalShieldRecovery += regenResult.shield;
        addBattleValueToInstances(hitContext.regenInstances, regenResult.hp + regenResult.shield);
      }

      if (enemy.hp <= 0 || !state.activeEnemyIds.includes(enemy.id)) break;

      const monsterSteal = getTraitValue(enemy, "lifesteal", 0);
      if (monsterSteal > 0) {
        const beforeHp = enemy.hp;
        enemy.hp = Math.min(enemy.maxHp, enemy.hp + monsterSteal);
        monsterStealTotal += enemy.hp - beforeHp;
      }

      traitChanges.push(...triggerEnemyAttackTraits(enemy));
      if (state.player.hp <= 0) break;
    }

    const monsterRegen = getTraitValue(enemy, "regen", 0);
    let monsterHealed = 0;
    if (monsterRegen > 0 && enemy.hp > 0) {
      const beforeHp = enemy.hp;
      enemy.hp = Math.min(enemy.maxHp, enemy.hp + monsterRegen);
      monsterHealed = enemy.hp - beforeHp;
    }

    const parts = [];
    if (hitCount > 1) parts.push(`连击${hitCount}`);
    if (immuneCount > 0) parts.push(`免疫${immuneCount}次`);
    parts.push(totalHpLoss > 0 ? `生命损失 ${totalHpLoss}` : "生命无损失");
    if (totalShieldLoss > 0) parts.push(`护盾承受 ${totalShieldLoss}`);
    if (totalReflect > 0) parts.push(`反伤 ${totalReflect}`);
    if (totalRegen > 0) parts.push(`回复 ${totalRegen}`);
    if (totalShieldRecovery > 0) parts.push(`护盾回复 ${totalShieldRecovery}`);
    if (monsterHealed > 0) parts.push(`${enemy.name}回复 ${monsterHealed}`);
    if (monsterStealTotal > 0) parts.push(`${enemy.name}吸取 ${monsterStealTotal}`);
    parts.push(...traitChanges);
    if (attackActionCount > 0 && hasTrait(enemy, "magic")) parts.push("无视防御");
    if (hasTrait(enemy, "breakShield")) parts.push("破盾");
    if (effects.impact) {
      const values = [
        `第 ${round} 回合`, enemy.name,
        totalShieldLoss > 0 && `盾 −${totalShieldLoss}`,
        totalHpLoss > 0 && `生命 −${totalHpLoss}`,
        totalReflect > 0 && `反伤 ${totalReflect}`,
        totalRegen > 0 && `回复 +${totalRegen}`,
      ].filter(Boolean);
      if (values.length === 2) values.push(attackActionCount ? "无伤" : "召唤");
      effects.impact(values.join("　"), { id: enemy.id, name: enemy.name, round, changes: values.slice(2) });
    }
    addActionLine(`第${round}回合${enemy.name}进攻，${parts.join("，")}。`);
  }

  function trySummonArchmageMage(enemy) {
    if (!enemy || !hasTrait(enemy, "summonMageOnAttack")) return null;
    const target = state.enemies
      .filter((item) => item?.typeKey === "mage" && item.summonSourceId === enemy.id)
      .sort((a, b) => (a.archmageSummonSlot ?? a.slot ?? 0) - (b.archmageSummonSlot ?? b.slot ?? 0))
      .find((item) => item.hp <= 0 || !state.activeEnemyIds.includes(item.id));
    if (!target) return null;

    reviveSummonedMage(target, enemy);
    return target;
  }

  function reviveSummonedMage(target, archmage) {
    const slot = Number.isFinite(target.archmageSummonSlot) ? target.archmageSummonSlot : Number.isFinite(target.slot) ? target.slot : 0;
    const id = target.id;
    const visualIndex = Number.isFinite(target.visualIndex) ? target.visualIndex : slot;
    const restored = makeEnemy("mage", archmage.floor || state.floor, slot);
    Object.assign(target, {
      ...restored,
      id,
      slot,
      visualIndex,
      summoned: true,
      summonSourceId: archmage.id,
      archmageSummonSlot: slot,
    });
    state.enemyFaceDownIds.delete(target.id);
    state.enemyFlipDownIds.delete(target.id);
    delete state.enemyHitEffectUntilById[target.id];
    addActiveEnemyIdInExpandedBossOrder(target.id);
    addEnemyClockForRevivedEnemy(target);
  }

  function addActiveEnemyIdInExpandedBossOrder(enemyId) {
    if (!state.activeEnemyIds.includes(enemyId)) state.activeEnemyIds.push(enemyId);
    const orderedIds = getExpandedBossTargetEnemies(state.enemies).map((enemy) => enemy.id);
    const orderSet = new Set(orderedIds);
    if (!orderedIds.length) return;
    const activeSet = new Set(state.activeEnemyIds);
    state.activeEnemyIds = [
      ...orderedIds.filter((id) => activeSet.has(id)),
      ...state.activeEnemyIds.filter((id) => !orderSet.has(id)),
    ];
  }

  function addEnemyClockForRevivedEnemy(enemy) {
    if (!state.battleClock?.enemies || !enemy) return;
    if (state.battleClock.enemies.some((clock) => clock.id === enemy.id)) return;
    const activeEnemies = getActiveBattleEnemies();
    state.battleClock.enemies.push({
      id: enemy.id,
      time: getCurrentBattleClockTime() + getActionInterval(getEffectiveEnemySpeed(enemy, activeEnemies)),
    });
  }

  function applyHeroRegenAfterHit(stats, multiplier = 1) {
    const amount = Math.max(0, Math.trunc((stats?.regen || 0) * Math.max(1, multiplier || 1)));
    const result = { hp: 0, shield: 0 };
    if (amount <= 0) return result;

    const beforeHp = state.player.hp;
    state.player.hp = Math.min(stats.maxHp, state.player.hp + amount);
    result.hp = state.player.hp - beforeHp;
    if (state.currentBattle?.feats) state.currentBattle.feats.regen += result.hp;

    if (shouldRegenAffectShield() && stats.shield > 0) {
      const beforeShield = state.player.shield;
      state.player.shield = Math.min(stats.shield, state.player.shield + amount);
      result.shield = state.player.shield - beforeShield;
    }

    return result;
  }

  function applyHeroLifestealAfterStrike(stats, amount) {
    const recovery = Math.max(0, Math.trunc(Number(amount) || 0));
    const result = { hp: 0, shield: 0 };
    if (recovery <= 0) return result;

    const beforeHp = state.player.hp;
    state.player.hp = Math.min(stats.maxHp, state.player.hp + recovery);
    result.hp = state.player.hp - beforeHp;
    if (state.currentBattle?.feats) state.currentBattle.feats.drain += result.hp;

    if (shouldLifestealAffectShield() && stats.shield > 0) {
      const beforeShield = state.player.shield;
      state.player.shield = Math.min(stats.shield, state.player.shield + recovery);
      result.shield = state.player.shield - beforeShield;
    }

    return result;
  }

  function shouldRegenAffectShield(config = getHeroFormLevelConfig()) {
    return Boolean(config.regenAffectsShield || config.recoveryAffectsShield);
  }

  function shouldLifestealAffectShield(config = getHeroFormLevelConfig()) {
    return Boolean(config.lifestealAffectsShield || config.recoveryAffectsShield);
  }

  function shouldKillHealAffectShield(config = getHeroFormLevelConfig()) {
    return Boolean(config.killHealAffectsShield || config.recoveryAffectsShield);
  }

  function defeatEnemy(enemy) {
    const drops = getEnemyDrops(enemy);
    const defeatedIds = state.currentBattle?.defeatedIds;
    const defeatedTypes = state.currentBattle?.defeatedTypes;
    const hiddenTriggerIndex = effects.hiddenTrigger?.(enemy);
    addLootNamesToCurrentBattle(drops);
    if (Array.isArray(defeatedIds)) defeatedIds.push(enemy.id);
    if (Array.isArray(defeatedTypes)) defeatedTypes.push(enemy.typeKey || "");
    addBattleDetail(`${enemy.name}倒下了。`);
    if (hiddenTriggerIndex) {
      const config = getHiddenLayerConfig(hiddenTriggerIndex);
      addBattleDetail(`墙后咔哒一声，通往${config?.label || "隐藏层"}的暗门开了。`);
    }
    applyFormKillEffects();
    triggerKillSpecial(enemy);
    for (const drop of drops) {
      if (drop.kind === "shard") {
        addFilmShards(drop.amount);
      } else if (drop.kind === "film") {
        addFilmShards(Math.round((drop.amount || 1) * 10));
      }
    }
    removeActiveEnemyIds([enemy.id]);
    if (state.activeEnemyIds.length > 0) {
      state.enemyFlipDownIds.add(enemy.id);
    }
  }

  function applyFormKillEffects() {
    const config = getHeroFormLevelConfig();
    const maxHpGain = Math.max(0, config.killMaxHp || 0);
    const fixedHeal = Math.max(0, config.killHeal || 0);
    const percent = Math.max(0, Number(config.killHealMaxHpPercent) || 0);
    if (maxHpGain <= 0 && fixedHeal <= 0 && percent <= 0) return;
    const stats = getBattleStats(state.activeEnemyIds);
    if (maxHpGain > 0) {
      state.player.baseHp += maxHpGain;
      state.battleSpecial.formHp = (state.battleSpecial.formHp || 0) + maxHpGain;
    }
    const beforeHp = state.player.hp;
    const nextMaxHp = stats.maxHp + maxHpGain;
    const heal = fixedHeal + getPercentHealAmount(nextMaxHp, percent);
    state.player.hp = Math.min(nextMaxHp, state.player.hp + heal);
    const healed = state.player.hp - beforeHp;
    let shieldRecovered = 0;
    if (heal > 0 && shouldKillHealAffectShield() && stats.shield > 0) {
      const beforeShield = state.player.shield;
      state.player.shield = Math.min(stats.shield, state.player.shield + heal);
      shieldRecovered = state.player.shield - beforeShield;
    }
    state.battleSpecial.formHeal = (state.battleSpecial.formHeal || 0) + healed;
    const parts = [];
    if (maxHpGain > 0) parts.push(`生命上限+${maxHpGain}`);
    if (healed > 0) parts.push(`回复${healed}`);
    if (shieldRecovered > 0) parts.push(`护盾+${shieldRecovered}`);
    if (parts.length) addBattleDetail(`${getHeroFormDisplayName()}击杀触发：${parts.join("，")}。`);
  }

  function removeActiveEnemyIds(ids) {
    const idSet = new Set(ids);
    state.activeEnemyIds = state.activeEnemyIds.filter((id) => !idSet.has(id));
    if (state.battleClock?.enemies) {
      // 移除战败者时，其他敌人已排好的行动（包括同时刻的行动）照常执行。
      state.battleClock.enemies = state.battleClock.enemies.filter((clock) => !idSet.has(clock.id));
    }
  }

  function getCurrentBattleClockTime() {
    if (!state.battleClock) return 0;
    const times = [];
    if (Number.isFinite(state.battleClock.hero)) times.push(state.battleClock.hero);
    if (Array.isArray(state.battleClock.enemies)) {
      for (const clock of state.battleClock.enemies) {
        if (Number.isFinite(clock.time)) times.push(clock.time);
      }
    }
    return times.length ? Math.max(0, Math.min(...times)) : 0;
  }

  function addActionLine(text) {
    state.currentBattle?.details?.splice(actionLine++, 0, text);
  }

  function addBattleDetail(text) {
    state.currentBattle?.details?.push(text);
  }

  function addLootNamesToCurrentBattle(drops) {
    if (!state.currentBattle?.lootNames) return;
    for (const drop of drops) {
      const amount = drop.amount || 1;
      const name = drop.kind === "shard"
        ? "胶卷碎片"
        : drop.itemName || (drop.kind === "film" ? "胶卷 +1.0" : "胶卷 +0.1");
      if (drop.kind === "shard" || drop.kind === "film") {
        state.currentBattle.lootNames.push(drop.itemName || name);
        continue;
      }
      for (let i = 0; i < amount; i += 1) {
        state.currentBattle.lootNames.push(name);
      }
    }
  }

  function finishGrowth(result) {
    const battle = state.currentBattle;
    if (!battle || result === "defeat") return;
    if (battle.defeatedIds.length) addCurrentFormKill(battle.defeatedIds.length);
    if (result === "victory" && battle.hiddenLayer) applyHiddenLayerReward(battle.hiddenLayer, battle);
  }

  function makeBattleClock(stats, enemies) {
    return {
      hero: getActionInterval(stats.speed),
      enemies: enemies.map((enemy) => ({
        id: enemy.id,
        time: getActionInterval(getEffectiveEnemySpeed(enemy, enemies)),
      })),
      round: 1,
      encounterId: state.encounterId,
    };
  }

  function getActionInterval(speed) {
    return speed > 0 ? 1 / speed : Infinity;
  }

  function getNextEnemyClock() {
    if (!state.battleClock?.enemies?.length) return null;
    return state.battleClock.enemies
      .filter((clock) => state.activeEnemyIds.includes(clock.id))
      .sort((a, b) => Math.abs(a.time - b.time) > 1e-9 ? a.time - b.time : state.activeEnemyIds.indexOf(a.id) - state.activeEnemyIds.indexOf(b.id))[0] || null;
  }

  function getHeroTargetEnemy() {
    return state.activeEnemyIds
      .map((id) => state.enemies.find((enemy) => enemy.id === id))
      .find(Boolean) || null;
  }

  function getActiveBattleEnemies() {
    return state.activeEnemyIds
      .map((id) => state.enemies.find((enemy) => enemy.id === id))
      .filter((enemy) => enemy && enemy.hp > 0 && !isNonCombatEnemy(enemy));
  }

  function getEnemyDrops(enemy) {
    const shardAmount = getEnemyFilmShardDrop(enemy);
    if (shardAmount <= 0) return [];
    if (shardAmount % 10 === 0) {
      return [{
        kind: "film",
        itemName: `胶卷 +${(shardAmount / 10).toFixed(1)}`,
        amount: shardAmount / 10,
      }];
    }
    return [{
      kind: "shard",
      itemName: `胶卷碎片 +${shardAmount}`,
      amount: shardAmount,
    }];
  }

  function addFilmShards(amount) {
    state.filmShards = normalizeFilmAmount(Math.max(0, state.filmShards + amount));
    const made = Math.floor(state.filmShards / 10);
    if (made > 0) {
      state.filmRolls += made;
      state.filmShards = normalizeFilmAmount(state.filmShards % 10);
    }
  }

  function getHeroFormFilmShardBonus() {
    const config = getHeroFormLevelConfig();
    if (config.noFilmDrop) return 0;
    return clampInt(config.filmDropBonus || 0, -9, 9);
  }

  function getEnemyFilmShardDrop(enemy) {
    if (getHeroFormLevelConfig().noFilmDrop) return 0;
    const baseShards = getEnemyBaseFilmShards(enemy);
    const bonusShards = getGlobalFilmDropBonus() + getHeroFormFilmShardBonus();
    if (enemy?.summoned) return Math.max(0, bonusShards);
    return Math.max(0, baseShards + bonusShards);
  }

  function getGlobalFilmDropBonus() {
    return clampInt(state.globalFilmDropBonus, 0, 999);
  }

  function getHeroFormProgress(formId = state.player.formId) {
    if (!state.formProgress || typeof state.formProgress !== "object") {
      state.formProgress = createDefaultFormProgress();
    }
    if (!state.formProgress[formId]) {
      state.formProgress[formId] = { kills: 0, level: 1 };
    }
    return state.formProgress[formId];
  }

  function getHeroFormLevel(form = getHeroForm()) {
    const progress = getHeroFormProgress(form?.id || defaultHeroFormId);
    return progress.level >= 2 ? 2 : 1;
  }

  function getHeroFormLevelConfig(form = getHeroForm(), level = getHeroFormLevel(form)) {
    const config = form?.levels?.[level] || form?.levels?.[1] || { stats: {}, effects: [] };
    if (!config.superFormUnlockScaling) return config;
    const bonus = 5 + getUnlockedSuperFormCount(state.formProgress);
    return {
      ...config,
      stats: { ...(config.stats || {}), attack: bonus, defense: bonus },
      effects: [`攻防 +${bonus}（5+已解锁超级形态数）`, ...(config.effects || [])],
    };
  }

  function getHeroFormDisplayName(form = getHeroForm()) {
    return getHeroFormLevel(form) >= 2 ? `超级${form.label}` : `${form.label}形态`;
  }

  function adjustHeroResourcesAfterStatChange(oldStats, newStats, oldShield = state.player.shield) {
    if (!oldStats || !newStats) return;
    const maxHpDelta = (newStats.maxHp || 0) - (oldStats.maxHp || 0);
    if (maxHpDelta > 0) {
      state.player.hp += maxHpDelta;
    } else if (maxHpDelta < 0) {
      state.player.hp += maxHpDelta;
    } else {
      state.player.hp = Math.min(state.player.hp, newStats.maxHp);
    }
    state.player.hp = Math.max(0, Math.min(state.player.hp, newStats.maxHp));
    const oldMaxShield = Math.max(0, oldStats.shield || 0);
    const newMaxShield = Math.max(0, newStats.shield || 0);
    if (newMaxShield > oldMaxShield) {
      state.player.shield = Math.min(newMaxShield, Math.max(0, oldShield) + (newMaxShield - oldMaxShield));
    } else {
      state.player.shield = Math.min(Math.max(0, oldShield), newMaxShield);
    }
  }

  function addCurrentFormKill(count = 1) {
    const form = getHeroForm();
    const progress = getHeroFormProgress(form.id);
    if (progress.level >= 2) return false;
    const oldStats = getPlayerStats();
    const oldShield = state.player.shield;
    progress.kills = Math.min(heroFormUpgradeKills, progress.kills + Math.max(0, clampInt(count, 0, 999)));
    if (progress.kills >= heroFormUpgradeKills) {
      progress.kills = heroFormUpgradeKills;
      progress.level = 2;
      const newStats = getPlayerStats();
      adjustHeroResourcesAfterStatChange(oldStats, newStats, oldShield);
      addBattleDetail(`${form.label}形态进化为${getHeroFormDisplayName(form)}。`);
      effects.upgrade?.();
      return true;
    }
    return false;
  }

  function addAllFormExperience(count = 1) {
    const gain = Math.max(0, clampInt(count, 0, 999));
    if (gain <= 0) return [];
    const oldStats = getPlayerStats();
    const oldShield = state.player.shield;
    const upgraded = [];
    for (const form of heroForms) {
      const progress = getHeroFormProgress(form.id);
      if (progress.level >= 2) continue;
      progress.kills = Math.min(heroFormUpgradeKills, progress.kills + gain);
      if (progress.kills >= heroFormUpgradeKills) {
        progress.kills = heroFormUpgradeKills;
        progress.level = 2;
        upgraded.push(form);
        effects.upgrade?.();
      }
    }
    if (upgraded.some((form) => form.id === state.player.formId)) {
      adjustHeroResourcesAfterStatChange(oldStats, getPlayerStats(), oldShield);
    }
    for (const form of upgraded) {
      addBattleDetail(`${form.label}形态进化为${getHeroFormDisplayName(form)}。`);
    }
    return upgraded;
  }

  function applyHiddenLayerReward(layer, battle = state.currentBattle) {
    const config = getHiddenLayerConfig(layer);
    if (!config || state.hiddenLayerState?.rescued?.[config.index]) return "";
    let rewardText = config.rewardText;
    if (config.index === 1) {
      const upgraded = addAllFormExperience(2);
      rewardText = upgraded.length
        ? `解救老人，所有形态经验 +2；${upgraded.map((form) => getHeroFormDisplayName(form)).join("、")}完成进化。`
        : "解救老人，所有形态经验 +2。";
    } else if (config.index === 2) {
      addFilmShards(20);
      rewardText = `解救商人，${getResourceName(state.playMode)} +2.0。`;
    } else if (config.index === 3) {
      state.player.baseAtk += 1;
      state.player.baseDef += 1;
      state.player.baseSpeed += 1;
      rewardText = "解救小偷，获得宝石：攻击、防御、速度各 +1。";
    } else if (config.index === 4) {
      const stats = getPlayerStats();
      state.player.hp = stats.maxHp;
      rewardText = "解救公主，生命回满。再击败魔王，就能迎来真结局。";
    }
    if (battle) {
      battle.hiddenLayer = { index: config.index, label: config.label, npcName: config.npcName };
      battle.hiddenRewardText = rewardText;
      battle.lootNames = Array.isArray(battle.lootNames) ? battle.lootNames : [];
      battle.lootNames.push(getHiddenLayerRewardTitle(config));
    }
    addBattleDetail(rewardText);
    effects.rescue?.(config.index);
    return rewardText;
  }

  function getFilmCount() {
    return normalizeFilmAmount(state.filmRolls + state.filmShards / 10);
  }

  function getBattleStats(activeIds = state.activeEnemyIds) {
    const stats = getPlayerBattleStats();
    const activeEnemies = activeIds
      .map((id) => state.enemies.find((enemy) => enemy.id === id))
      .filter((enemy) => enemy && enemy.hp > 0 && !isNonCombatEnemy(enemy));
    return applyEnemyBattleModifiers(stats, activeEnemies, state.battleSpecial);
  }

  function getEquippedPhotoEffectInstances(key) {
    const activeByKey = getActiveEquippedPhotoSpecialInstancesByKey();
    if (key) return activeByKey.has(key) ? [activeByKey.get(key)] : [];
    return [...activeByKey.values()];
  }

  function getActiveEquippedPhotoSpecialInstancesByKey(equippedItems = getEquippedItems()) {
    const candidates = [];
    for (const item of equippedItems) {
      const slotIndex = state.inventory.findIndex((slotItem) => slotItem?.id && slotItem.id === item.id);
      for (const instance of getItemSpecialInstances(item)) {
        candidates.push({ ...instance, item, slotIndex: slotIndex < 0 ? 999 : slotIndex });
      }
    }
    if (!candidates.length) return new Map();
    candidates.sort((a, b) => {
      const keyDiff = photoSpecialEffects.findIndex((effect) => effect.key === a.key)
        - photoSpecialEffects.findIndex((effect) => effect.key === b.key);
      if (keyDiff) return keyDiff;
      const valueDiff = (b.effect?.value || 0) - (a.effect?.value || 0);
      if (valueDiff) return valueDiff;
      const slotDiff = a.slotIndex - b.slotIndex;
      if (slotDiff) return slotDiff;
      return photoSpecialEffects.findIndex((effect) => effect.key === a.key)
        - photoSpecialEffects.findIndex((effect) => effect.key === b.key);
    });
    const activeByKey = new Map();
    for (const candidate of candidates) {
      if (!activeByKey.has(candidate.key)) activeByKey.set(candidate.key, candidate);
    }
    return activeByKey;
  }

  function getPlayerStats() {
    return getPlayerBaseStats();
  }

  function getPlayerBaseStats(form = getHeroForm()) {
    const bonus = getHeroFormStatsFor(form);
    const inventoryBonus = getInventoryStatBonus();
    for (const key of statOrder) {
      bonus[key] = (bonus[key] || 0) + (inventoryBonus[key] || 0);
    }
    const formFilmStats = getHeroFormFilmStatBonus(form);
    for (const key of statOrder) {
      bonus[key] = (bonus[key] || 0) + (formFilmStats[key] || 0);
    }

    const regen = state.player.baseRegen + (bonus.regen || 0);
    const lifesteal = state.player.baseLifesteal + (bonus.lifesteal || 0);

    return {
      maxHp: state.player.baseHp + (bonus.hp || 0),
      atk: state.player.baseAtk + (bonus.attack || 0),
      def: state.player.baseDef + (bonus.defense || 0),
      speed: state.player.baseSpeed + (bonus.speed || 0),
      regen,
      shield: Math.max(0, state.player.baseShield + (bonus.shield || 0)),
      lifesteal,
    };
  }

  function getBloodrageAttackBonus(hp = state.player.hp, maxHp = getPlayerBaseStats().maxHp) {
    const missing = Math.max(0, Math.trunc(Number(maxHp) || 0) - Math.max(0, Math.trunc(Number(hp) || 0)));
    if (missing <= 0) return 0;
    return getEquippedPhotoEffectInstances("bloodrage")
      .reduce((sum, { effect }) => sum + Math.floor(missing / Math.max(1, effect.threshold || 20)) * Math.max(0, effect.amount || 0), 0);
  }

  function getPlayerBattleStatDelta(battleSpecial = state.battleSpecial, hp = state.player.hp, maxHp = getPlayerBaseStats().maxHp) {
    return {
      atk: (battleSpecial?.attack || 0) + (battleSpecial?.peerlessAttack || 0) + getBloodrageAttackBonus(hp, maxHp),
      def: (battleSpecial?.defense || 0) + (battleSpecial?.peerlessDefense || 0),
      speed: 0,
      regen: getMissingHpRegenBonus(hp, maxHp),
      lifesteal: 0,
    };
  }

  function getMissingHpRegenBonus(hp = state.player.hp, maxHp = getPlayerBaseStats().maxHp, config = getHeroFormLevelConfig()) {
    const step = Math.max(0, Number(config.missingHpRegenStep) || 0);
    const safeMaxHp = Math.max(1, Math.trunc(Number(maxHp) || 0));
    if (step <= 0) return 0;
    const missing = Math.max(0, safeMaxHp - Math.max(0, Math.trunc(Number(hp) || 0)));
    if (missing <= 0) return 0;
    return Math.floor((missing / safeMaxHp) / step);
  }

  function getPlayerBattleStats(battleSpecial = state.battleSpecial, hp = state.player.hp) {
    const stats = getPlayerBaseStats();
    const delta = getPlayerBattleStatDelta(battleSpecial, hp, stats.maxHp);
    stats.atk += delta.atk;
    stats.def += delta.def;
    stats.speed += delta.speed;
    stats.regen += delta.regen;
    stats.lifesteal += delta.lifesteal;
    return stats;
  }

  function getEffectiveEnemyDefense(enemy, stats = getBattleStats(state.activeEnemyIds)) {
    const activeEnemies = Array.isArray(stats?.activeEnemies) ? stats.activeEnemies : getActiveBattleEnemies();
    const effectiveDef = getEffectiveEnemyStats(enemy, activeEnemies).def;
    if (hasTrait(enemy, "sturdy")) {
      return Math.max(effectiveDef, (stats?.atk || 0) - 1);
    }
    const ratio = getHeroFormLevelConfig().ignoreDefenseRatio || 0;
    const ignored = Math.floor(Math.max(0, effectiveDef) * ratio);
    return effectiveDef - ignored;
  }

  function getHeroForm() {
    return heroFormMap.get(state.player.formId) || heroFormMap.get(defaultHeroFormId);
  }

  function getHeroFormStatsFor(form = getHeroForm()) {
    return normalizeSignedStats(getHeroFormLevelConfig(form).stats || {}, 999);
  }

  function getHeroFormFilmStatBonus(form = getHeroForm()) {
    const config = getHeroFormLevelConfig(form);
    if (!config.filmStatCycle) return normalizeStats({}, 999);
    const points = clampInt(Math.floor(getFilmCount()), 0, 999);
    return {
      hp: 0,
      attack: Math.ceil(points / 3),
      defense: Math.floor((points + 1) / 3),
      speed: Math.floor(points / 3),
      shield: 0,
      lifesteal: 0,
      regen: 0,
    };
  }

  function getInventoryStatBonus() {
    const bonus = normalizeStats({}, 999);
    const equipped = getEquippedItems();
    for (const item of equipped) {
      for (const key of statOrder) bonus[key] += item.stats?.[key] || 0;
    }
    // 同名词条只取最靠前的一份。每次结算只扫描一次，避免为每个装备重算全栏词条。
    for (const { effect, state: data } of getActiveEquippedPhotoSpecialInstancesByKey(equipped).values()) {
      if (effect.kind === "killThreshold" && effect.stat) {
        bonus[effect.stat] += clampInt(data.bonus, 0, 999) * effect.amount;
      } else if (effect.kind === "killPermanent" && effect.stat) {
        bonus[effect.stat] += clampInt(data.bonus, 0, 9999);
      }
    }
    return bonus;
  }

  function resetEquippedBattleRuntimeSpecialStates() {
    for (const item of getEquippedItems()) {
      for (const { key, effect, state: data } of getItemSpecialInstances(item)) {
        resetItemBattleRuntimeSpecialState(data, effect, key);
      }
    }
  }

  function consumeBattleCooldownTriggers(trigger) {
    if (!state.currentBattle) return [];
    const triggered = [];
    for (const instance of getEquippedPhotoEffectInstances()) {
      const { effect, state: data } = instance;
      if (!effect || effect.cooldownTrigger !== trigger) continue;
      const cooldown = getSpecialCooldown(effect);
      if (isCooldownStackAtCap(effect, state.battleSpecial)) {
        data.cooldownRemaining = cooldown;
        continue;
      }
      if (!Number.isFinite(data.cooldownRemaining) || data.cooldownRemaining <= 0 || data.cooldownRemaining > cooldown) {
        data.cooldownRemaining = cooldown;
      }
      data.cooldownRemaining = Math.max(0, data.cooldownRemaining - 1);
      if (data.cooldownRemaining <= 0) {
        data.cooldownRemaining = cooldown;
        data.lastTrigger = trigger;
        triggered.push(instance);
      }
    }
    return triggered;
  }

  function triggerKillSpecial(enemy) {
    void enemy;
    const changes = [];
    const activeInstances = getEquippedPhotoEffectInstances();
    if (!activeInstances.length) return;

    for (const { key, effect, state: data, item } of activeInstances) {
      if (effect.kind === "killThreshold") {
        data.kills += 1;
        const targetBonus = Math.floor(data.kills / effect.threshold);
        if (targetBonus > data.bonus) {
          const gain = (targetBonus - data.bonus) * effect.amount;
          data.bonus = targetBonus;
          changes.push(`${formatItemDisplayName(item)} ${statLabels[effect.stat] || effect.stat}+${gain}`);
        }
      } else if (effect.kind === "killPermanent") {
        data.kills += 1;
        data.bonus += effect.amount;
        changes.push(`${formatItemDisplayName(item)} ${statLabels[effect.stat] || effect.stat}+${effect.amount}`);
      } else if (effect.kind === "killHeal") {
        data.kills += 1;
        data.bonus += effect.amount;
        const stats = getBattleStats(state.activeEnemyIds);
        const beforeHp = state.player.hp;
        state.player.hp = Math.min(stats.maxHp, state.player.hp + effect.amount);
        const healed = state.player.hp - beforeHp;
        let shieldRecovered = 0;
        if (effect.amount > 0 && shouldKillHealAffectShield() && stats.shield > 0) {
          const beforeShield = state.player.shield;
          state.player.shield = Math.min(stats.shield, state.player.shield + effect.amount);
          shieldRecovered = state.player.shield - beforeShield;
        }
        data.battleValue = (data.battleValue || 0) + healed + shieldRecovered;
        const parts = [];
        if (healed > 0) parts.push(`生命+${healed}`);
        if (shieldRecovered > 0) parts.push(`护盾+${shieldRecovered}`);
        if (parts.length) changes.push(`${formatItemDisplayName(item)} ${parts.join("，")}`);
      } else if (effect.kind === "killBattleTemp") {
        data.kills += 1;
        state.battleSpecial.peerlessAttack = (state.battleSpecial.peerlessAttack || 0) + effect.amount;
        state.battleSpecial.peerlessDefense = (state.battleSpecial.peerlessDefense || 0) + effect.amount;
        data.battleAttack = (data.battleAttack || 0) + effect.amount;
        data.battleDefense = (data.battleDefense || 0) + effect.amount;
        data.battleValue = (data.battleValue || 0) + effect.amount;
        changes.push(`${formatItemDisplayName(item)} 攻防+${effect.amount}`);
      }
      ensureItemSpecialState(item, key);
    }

    if (changes.length) {
      addBattleDetail(`击杀触发：${changes.join("；")}。`);
    }
  }
  function getEquippedItems() {
    const seen = [];
    return state.inventory
      .slice(0, equipmentSlotLimit)
      .filter((item) => {
        if (!item || item.tooLarge) return false;
        const key = makeExactObjectDuplicateKey(item);
        if (key && seen.includes(key)) return false;
        if (key) seen.push(key);
        return true;
      });
  }


  return {
    addBattleDetail, addCurrentFormKill, addFilmShards,
    adjustHeroResourcesAfterStatChange, applyHeroDamageToEnemy, defeatEnemy,
    expandEnemiesForBattle, finishGrowth, getActionInterval,
    getActiveBattleEnemies, getBattleStats, getEffectiveEnemyDefense,
    getEnemyFilmShardDrop, getEquippedItems, getEquippedPhotoEffectInstances,
    getFilmCount, getGlobalFilmDropBonus, getHeroForm,
    getHeroFormDisplayName, getHeroFormFilmShardBonus, getHeroFormFilmStatBonus,
    getHeroFormLevel, getHeroFormLevelConfig, getHeroFormProgress,
    getHeroFormStatsFor, getInventoryStatBonus, getPlayerBaseStats,
    getPlayerBattleStats, getPlayerStats, prepareBattle,
    removeActiveEnemyIds, resolveHeroStrikeAgainstEnemy, resolveMonsterStrike,
    stepBattle,
  };
}
