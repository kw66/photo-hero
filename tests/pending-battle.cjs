// 待鉴定图只留在当前页，未发起鉴定也能战斗。复用 offline.cjs 的断网环境。
const assert = require("node:assert/strict");

module.exports = async function checkPendingBattle(page) {
  const read = fn => page.evaluate(fn);
  const click = selector => page.locator(selector).first().click();
  await read(() => {
    resetGame();
    state.playMode = "drawing";
    enterTowerFromIntro();
    state.selectedSlotIndex = 4;
    render();
    openDrawingCanvasForSelectedSlot();
    drawOnCanvas({x:40,y:40}, {x:175,y:180});
    useDrawingAsPendingPhoto();
    state.battleSpeed = 1;
    render();
  });
  const image = await read(() => state.lastPhoto);
  assert.ok(image.startsWith("data:image/"));
  assert.equal(await read(() => state.lootError), "");
  await click(".enemy-select-card");
  assert.ok(await page.isEnabled("#attackBtn"), "刚画完就能战斗，不需要先触发鉴定失败");
  await click("#gameModeBtn");
  assert.match(await page.innerText("#equipmentDetail"), /祈愿/);
  assert.equal(await read(() => state.playMode), "random");
  assert.equal(await read(() => getPendingSourceMode()), "drawing");
  assert.equal(await page.locator(".equipment-slot:disabled").count(), 9);
  assert.ok(await page.isEnabled("#attackBtn"));
  await click("#attackBtn");
  await page.waitForFunction(() => state.autoBattleTimer && state.currentBattle);
  await click("#fleeBtn");
  assert.deepEqual(await read(() => [state.lastPhoto,state.pendingPhotoSlotIndex,getFilmCount(),state.player.hp]),
    [image,4,3,80]);
  await click("#attackBtn");
  await page.waitForFunction(() => state.autoBattleTimer && state.currentBattle);
  await click("#finishBattleBtn");
  await page.waitForFunction(() => state.floor === 2 && !state.pendingFloorAdvance);
  await click(".equipment-slot.is-pending");
  assert.deepEqual(await read(() => [state.lastPhoto,state.pendingPhotoSlotIndex,state.selectedSlotIndex,
    getPendingSourceMode(), getFilmCount(),state.player.hp,state.inventory.filter(Boolean).length]),
    [image,4,4,"drawing",3.1,59,0]);
  assert.ok(await page.isEnabled("#analyzePhotoBtn"));
  assert.ok(!(await read(() => localStorage.getItem(STORAGE_KEYS.save).includes(state.lastPhoto))));
  await read(() => { startAnalysisRequest(); render(); });
  assert.ok(await page.isDisabled("#attackBtn"));
  assert.ok(await page.isDisabled("#fleeBtn"));
  await click("#analyzePhotoBtn"); // 取消模拟中的请求
  assert.ok(await page.isEnabled("#attackBtn"));
  assert.equal(await read(() => state.lastPhoto), image);
  assert.doesNotMatch(await page.innerText("#equipmentDetailDesc"), /祈愿星/);
  await click("#discardItemBtn");
  assert.equal(await page.locator(".equipment-slot:disabled").count(), 0);
  await click(".equipment-slot");
  await click("#photoActionBtn");
  await click(".wish-card");
  await click("#wishConfirm");
  assert.deepEqual(await read(() => [getFilmCount(),state.inventory[0]?.sourceMode]), [2.1,"random"]);

  const result = await read(() => {
    resetGame();
    state.playMode = "photo";
    enterTowerFromIntro();
    const source = makeVisionTestImage();
    state.lastPhoto = source;
    state.pendingSourceMode = "photo";
    state.infoMode = "item";
    render();
    togglePendingCropMode();
    const editing = els.attackBtn.disabled && !canBypassCurrentFloor();
    render();
    confirmPendingCrop();
    const ready = !els.attackBtn.disabled && !els.fleeBtn.disabled;
    const rect = JSON.stringify(state.pendingCropRect);
    const bypassed = fleeCurrentFloor();
    document.querySelector(".equipment-slot.is-pending").click();
    return [editing, ready, bypassed, state.floor, state.lastPhoto === source,
      rect !== "null" && rect === JSON.stringify(state.pendingCropRect), getFilmCount(), state.lootError];
  });
  assert.deepEqual(result, [true,true,true,2,true,true,3,""]);
  assert.deepEqual(await read(() => {
    resetGame();
    state.playMode = "drawing";
    enterTowerFromIntro();
    openDrawingCanvasForSelectedSlot();
    const editing = els.attackBtn.disabled && els.fleeBtn.disabled;
    render();
    els.drawingCancelBtn.click();
    return [editing, !els.attackBtn.disabled, !els.fleeBtn.disabled];
  }), [true,true,true]);
  console.log("ok  待鉴定画作与照片无需先失败就能战斗，保留原格、原图与选区，鉴定中仍保护补给");
};
