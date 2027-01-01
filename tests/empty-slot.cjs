// node tests/offline.cjs --webkit-empty-slot
// 验证插画在按钮外，且真实点击可以打开对应入口。只在临时页面操作。
const assert = require("node:assert/strict");

module.exports = async function checkEmptySlot(page) {
  await page.locator("#bootLoader").waitFor({ state: "hidden" });
  for (const [width, height] of [[1440, 900], [981, 720], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => {
      resetGame();
      state.playMode = "photo";
      enterTowerFromIntro();
    });
    for (const mode of ["photo", "drawing", "random"]) {
      if (mode !== "photo") await page.click("#gameModeBtn");
      const action = page.locator("#photoActionBtn");
      await action.scrollIntoViewIfNeeded();
      const result = await page.evaluate(() => {
        const art = els.modeArt.getBoundingClientRect();
        const text = els.equipmentDetailDesc.getBoundingClientRect();
        const controls = els.equipmentActions.getBoundingClientRect();
        const hits = [els.photoActionBtn, els.setupModelBtn].filter(btn => !btn.hidden).every(btn => {
          const b = btn.getBoundingClientRect();
          return btn.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
        });
        const separate = art.right <= controls.left || (art.bottom <= text.top && text.bottom <= controls.top);
        return [state.playMode, art.height > 0, separate, hits];
      });
      assert.deepEqual(result, [mode, true, true, true], width + " 空装备格 " + mode);
      if (mode === "photo") {
        await Promise.all([page.waitForEvent("filechooser"), action.click()]);
      } else if (mode === "drawing") {
        await action.click();
        await page.locator("#drawingCanvas").waitFor();
        await page.click("#drawingCancelBtn");
      } else {
        await action.click();
        assert.equal(await page.locator("#wishDialog[open] .wish-card").count(), 3);
        await page.locator(".wish-card").first().click();
        await page.click("#wishConfirm");
        await page.waitForFunction(() => state.inventory[0]?.sourceMode === "random");
      }
    }
  }
  console.log("ok  空装备格插画、说明和按钮没有重叠，拍照、画图、祈愿可以点击");
};
