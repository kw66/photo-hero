// 只运行在 offline.cjs 的临时浏览器中，所有密钥、图片与模型回复都是测试数据。
const assert = require("node:assert/strict");

module.exports = async function checkAppraisal(page) {
  const read = fn => page.evaluate(fn);
  const reload = async () => {
    await page.reload();
    await page.waitForSelector("body:not(.is-booting)");
  };
  await read(() => {
    resetGame();
    localStorage.removeItem(STORAGE_KEYS.config);
  });
  await reload();

  const wire = await read(async () => {
    const check = (condition, hint) => { if (!condition) throw Error(hint); };
    const originalFetch = window.fetch;
    const requests = [];
    const testImage = makeVisionTestImage();
    let reply;
    window.fetch = async (url, options) => {
      const body = JSON.parse(options.body);
      const content = body.messages.at(-1).content;
      requests.push({ url, body, headers: options.headers, content, options });
      return new Response(JSON.stringify({ choices: [{ message: { content: reply } }] }));
    };
    const rows = [];
    try {
      check(getActivePresetId() === "deepseek", "首次启动默认使用 DeepSeek");
      check(!els.rememberKey.checked && !els.apiKeyInput.value, "新用户不应带入或默认保存 Key");
      await testVisionApi();
      check(requests.length === 0 && els.chatResult.dataset.state === "missing", "缺少 Key 时不发送测试请求");
      for (const button of document.querySelectorAll(".preset-button")) {
        const id = button.dataset.preset;
        const preset = API_PRESETS[id];
        applyPreset(id);
        const checkHere = (condition, hint) => check(condition, id + " " + hint);
        if (preset.lockedModel) {
          checkHere(els.modelInput.disabled && !els.fixedModelField.hidden && els.fixedModelName.textContent === preset.model, "模型需可见且只读");
          els.modelInput.value = "";
        }
        if (!preset.lockedKey) els.apiKeyInput.value = "offline-" + id;
        if (id === "custom") {
          els.baseUrlInput.value = "https://custom.invalid/v1/chat/completions/";
          els.customModelInput.value = "unit-test";
        }
        const config = getConfigFromInputs();
        checkHere(!getMissingConfigFields(config).length, "配置项缺失");
        checkHere(!getUnsupportedVisionModelMessage(config), "配置不可用");
        reply = "照片勇者 / VISION OK";
        await testVisionApi();
        const test = requests.at(-1);
        checkHere(els.chatResult.dataset.state === "ok", "未通过单图测试");
        if (id === "ollama") {
          checkHere(els.configToggleBtn.dataset.state === "ready", "本页成功识图后应点亮状态");
        }
        checkHere(test.body.max_tokens === 96, "测试应为短识字请求");
        checkHere(test.body.model === config.model && (!preset.lockedModel || config.model === preset.model), "测试模型名");
        checkHere(!JSON.stringify(test.body).includes("subjectCandidates"), "测试误发装备提示词");
        checkHere(test.content.filter(c => c.type === "image_url").length === 1, "测试图数量");
        reply = JSON.stringify({ name:"蓝柄雨伞", subject:"雨伞", stats:["shield"], equipable:true, scene:false,
          recognition:"recognizable_object", visualEvidence:["蓝色伞面","弯曲伞柄"], clarity:2, appeal:2, craft:2, confidence:.91 });
        await analyzeDirectly(config, testImage, {sourceMode:"drawing", reappraise:true});
        const appraise = requests.at(-1);
        checkHere(/\/chat\/completions$/.test(appraise.url), "请求路径重复或未规范化");
        checkHere(appraise.options.redirect === "error" && appraise.options.credentials === "omit", "浏览器凭据隔离");
        const prompt = appraise.content.find(p => p.type === "text").text;
        checkHere(prompt.startsWith(liteIdentificationUserPromptDrawing) && prompt.includes("重鉴定"), "原有画图判据丢失");
        checkHere(appraise.content.filter(c => c.type === "image_url").length === 1, "鉴定图数量");
        if (preset.lockedKey) {
          checkHere(!appraise.headers.Authorization && !appraise.headers["api-key"], "误带其他平台 Key");
        } else {
          checkHere(appraise.headers.Authorization === "Bearer offline-" + id, "Key 串用");
        }
        checkHere(!appraise.body.sourceMode && !appraise.body.experienceTask, "不附带公共代理参数");
        checkHere(appraise.body.model === config.model && appraise.body.max_tokens === 768, "鉴定模型与输出限制");
        checkHere(!test.body.response_format, "识图测试需要纯文本");
        if (id === "deepseek" || id === "ollama") {
          const format = id === "ollama" ? "json_schema" : "json_object";
          checkHere(appraise.body.response_format?.type === format, "画作重鉴定格式");
          checkHere(!("enable_thinking" in appraise.body), "不支持的参数");
        } else {
          checkHere(!appraise.body.response_format, "不向自定义接口附加输出格式");
        }
        if (id === "deepseek") {
          checkHere(appraise.body.thinking.type === "disabled" && appraise.url === "https://api.deepseek.com/chat/completions", "DeepSeek 请求不匹配");
        }
        if (id === "ollama") {
          checkHere(appraise.url === "http://127.0.0.1:11434/v1/chat/completions" && appraise.body.reasoning_effort === "none", "Ollama 本机地址");
        }
        checkHere(!document.querySelector("#compareImages,#useCareerModel"), "旧开关不应显示");
        reply = JSON.stringify({ sameObject:true, confidence:.8 });
        const same = await compareIdentifiedObjects(config, {image:testImage}, {image:testImage});
        const duplicate = requests.at(-1);
        checkHere(same && duplicate.content.filter(c => c.type === "image_url").length === 2, "物品双图比对");
        checkHere(duplicate.body.response_format?.type === (id === "custom" ? undefined : "json_object"), "双图比对不使用装备鉴定格式");
        checkHere([test, duplicate].every(r => r.url === appraise.url && r.body.model === appraise.body.model &&
          r.headers.Authorization === appraise.headers.Authorization && !JSON.stringify(r.body).includes("offline-")), "测试或查重串用配置");
        rows.push([id,config.model]);
      }
      check(!localStorage.getItem(STORAGE_KEYS.config).includes("offline-"), "未勾选时写入了 Key");
      return rows;
    } finally {
      window.fetch = originalFetch;
    }
  });
  assert.deepEqual(wire, [["deepseek","deepseek-flash"],["custom","unit-test"],["ollama","qwen3.5:4b"]]);
  console.log("ok  三种鉴定方式、DeepSeek 固定型号、无 Key 不发请求、识图测试、正式鉴定与双图查重");

  await read(() => {
    localStorage.setItem(STORAGE_KEYS.config, JSON.stringify({
      presetId:"experience", apiKey:"offline-proxy", baseUrl:"https://old.invalid", model:"old",
      playMode:"random", audioSettings:{sfxVolume:21},
    }));
  });
  await reload();
  assert.deepEqual(await read(() => {
    const c = getConfigFromInputs();
    return [c.presetId,c.baseUrl,c.model,c.apiKey,c.playMode];
  }),["deepseek","https://api.deepseek.com","deepseek-flash","","random"]);

  await read(() => {
    localStorage.setItem(STORAGE_KEYS.config, JSON.stringify({
      presetId: "xiaomi", apiKey: "offline-legacy", model: "mimo-v2.5",
      apiKeys: {custom:"offline-custom"}, customBaseUrl: "https://old.invalid/v1", customModel:"old-model",
      models: {siliconflow:"Pro/moonshotai/Kimi-K2.5"}, playMode:"drawing",
    }));
  });
  await reload();
  assert.deepEqual(await read(() => [
    getActivePresetId(), els.modelInput.value, els.apiKeyInput.value, els.rememberKey.checked, state.playMode,
  ]), ["deepseek","deepseek-flash","",false,"drawing"]);
  await page.click('[data-start-mode="drawing"]');
  await page.click("#configToggleBtn");
  const preset = name => page.click('.preset-button[data-preset="' + name + '"]');
  assert.equal(await page.isVisible("#baseUrlInput"),false);
  assert.equal(await page.isVisible("#modelInput"),false);
  assert.equal(await page.isVisible("#apiKeyInput"),true);
  await preset("custom");
  assert.equal(await page.inputValue("#apiKeyInput"),"offline-custom");
  await page.fill("#baseUrlInput","https://other.invalid/v1");
  assert.equal(await page.inputValue("#apiKeyInput"),"");
  await page.fill("#customModelInput","");
  assert.deepEqual(await read(() => getMissingConfigFields(getConfigFromInputs())),["模型名称","API Key"]);
  await page.click("#saveConfigBtn");
  assert.equal(await page.getAttribute("#chatResult","data-state"),"missing");
  await preset("deepseek");
  await page.fill("#apiKeyInput","offline-once");
  await page.click("#saveConfigBtn");
  await reload();
  assert.equal(await page.inputValue("#apiKeyInput"),"");
  await page.click("#configToggleBtn");
  await page.fill("#apiKeyInput","offline-saved");
  await page.check("#rememberKey");
  await reload();
  assert.equal(await page.inputValue("#apiKeyInput"),"offline-saved");
  await page.click("#configToggleBtn");
  await page.uncheck("#rememberKey");
  await preset("custom");
  await page.fill("#customModelInput","gpt-5-test");
  await page.selectOption("#reasoningEffortInput","high");
  await preset("deepseek");
  assert.equal(await page.isVisible("#reasoningEffortField"),false);
  await preset("ollama");
  assert.equal(await page.isVisible("#apiKeyField"),false);
  assert.equal(await page.isVisible("#rememberKey"),false);
  assert.equal(await page.isVisible("#modelInput"),true);
  assert.equal(await page.getAttribute("#configToggleBtn","data-state"),"untested");
  assert.equal(await page.textContent("#modelPull"),"ollama pull qwen3.5:4b");
  await page.click("#configHelp summary");
  // 只在隔离页中模拟成功和拒绝授权，不写系统剪贴板。
  await read(() => {
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
      writeText: async value => { window.testCopy = value; }
    }});
  });
  await page.click("#copyPullBtn");
  assert.deepEqual(await read(() => [window.testCopy,els.copyPullBtn.textContent]),["ollama pull qwen3.5:4b","已复制"]);
  await page.selectOption("#modelInput","qwen3.5:9b");
  assert.equal(await page.textContent("#modelPull"),"ollama pull qwen3.5:9b");
  assert.equal(await page.textContent("#copyPullBtn"),"复制");
  await read(() => { navigator.clipboard.writeText = async () => { throw Error("no permission"); }; });
  await page.click("#copyPullBtn");
  assert.deepEqual(await read(() => [window.getSelection().toString(),els.copyPullBtn.textContent]),["ollama pull qwen3.5:9b","请手动复制"]);
  await page.click("#configHelp summary");
  const localStatus = await read(async () => {
    const savedFetch = window.fetch;
    const status = () => els.configToggleBtn.dataset.state;
    const select = value => { els.modelInput.value=value; els.modelInput.dispatchEvent(new Event("change")); };
    try {
      window.fetch = async () => new Response(JSON.stringify({choices:[{message:{content:"VISION OK"}}]}));
      await testVisionApi();
      const states = [status()];
      select("gemma4:12b");
      states.push(status());
      select("qwen3.5:9b");
      states.push(status());
      window.fetch = async () => new Response("{}",{status:404});
      await testVisionApi();
      states.push(status(),els.chatResult.textContent);
      return states;
    } finally {
      window.fetch = savedFetch;
    }
  });
  assert.deepEqual(localStatus.slice(0,4),["ready","untested","ready","untested"]);
  assert.ok(localStatus[4].includes("qwen3.5:9b"));
  await page.click("#saveConfigBtn");
  await reload();
  assert.deepEqual(await read(() => [getActivePresetId(),getConfigFromInputs().model,els.modelPull.textContent]),["ollama","qwen3.5:9b","ollama pull qwen3.5:9b"]);
  assert.deepEqual(await read(() => {
    const cfg = localStorage.getItem(STORAGE_KEYS.config);
    return [cfg.includes("offline-legacy"),cfg.includes("offline-saved"),cfg.includes("offline-custom"),els.apiKeyInput.value];
  }),[true,false,false,""]);
  // 被移除的入口只保留旧配置。不能将旧 Key 带入 DeepSeek 或覆盖玩家的自定义地址。
  for (const old of ["gpt","gemini"]) {
    await page.evaluate(id => {
      localStorage.setItem(STORAGE_KEYS.config,JSON.stringify({
        presetId:id, model:"retired-model", apiKeys:{[id]:"inactive-secret",custom:"custom-secret"},
        providerOptions:{[id]:{remember:true},custom:{remember:true}},
        customBaseUrl:"https://custom.invalid/v1",customModel:"mine",
      }));
    },old);
    await reload();
    const result=await page.evaluate(id=>{
      const initial=getConfigFromInputs();
      applyPreset("custom",true);
      const custom=getConfigFromInputs();
      const saved=JSON.parse(localStorage.getItem(STORAGE_KEYS.config));
      return [initial.presetId,initial.apiKey,isSelectableApiPreset(id),custom.model,custom.baseUrl,
        custom.apiKey,saved.apiKeys[id],saved.models[id]];
    },old);
    assert.deepEqual(result,["deepseek","",false,"mine","https://custom.invalid/v1","custom-secret","inactive-secret","retired-model"]);
  }
  for (const model of ["qwen3-vl:4b","unrecognized-model"]) {
    await page.evaluate(m=>localStorage.setItem(STORAGE_KEYS.config,JSON.stringify({presetId:"ollama",model:m})),model);
    await reload();
    const [selected, options, command] = await read(()=>[getConfigFromInputs().model,
      Array.from(els.modelInput.options,o=>o.value),els.modelPull.textContent]);
    const old = model === "qwen3-vl:4b";
    assert.equal(selected,old ? model : "qwen3.5:4b");
    assert.equal(options.length,old ? 6 : 5);
    assert.equal(command,"ollama pull " + selected);
  }
  // 已关闭过两个旧开关的存档，升级后也必须启用查重和塔史。
  await read(() => {
    const legacy = { remember:false, compareImages:false, useCareerModel:false };
    localStorage.setItem(STORAGE_KEYS.config,JSON.stringify({
      presetId:"deepseek", model:"obsolete", ...legacy, providerOptions:{deepseek:legacy},
    }));
  });
  await reload();
  assert.deepEqual(await read(() => {
    const c = getConfigFromInputs();
    return [c.presetId,c.model,"compareImages" in c,"useCareerModel" in c,els.rememberKey.checked];
  }),["deepseek","deepseek-flash",false,false,false]);
  console.log("ok  旧预设恢复不串 Key、切换服务、自定义地址、临时与记住 Key、本地模型读档");

  const flow = await read(async () => {
    const check = (condition,hint) => { if (!condition) throw Error(hint); };
    const originalFetch = window.fetch;
    els.apiKeyInput.value = "offline-flow";
    const source = makeVisionTestImage();
    const valid = {
      name:"晴雨伞",subject:"蓝伞",objectType:"雨伞",equipable:true,scene:false,tooLarge:false,authentic:"real",
      clarity:3,subjectArea:3,backgroundClean:2,realPhoto:3,focusLight:2,interesting:2,appeal:2,craft:2,
      stats:["shield","defense"],special:false,desc:"一柄蓝色雨伞，撑开便是护身的小盾。",
      identityDescription:"蓝色伞面、弯曲手柄、黑色伞骨、圆形图案",confidence:.95,
    };
    const good = {choices:[{message:{content:JSON.stringify(valid)}}]};
    const bad = [
      {choices:[{message:{content:"{}"}}]},
      {choices:[{message:{content:'{"error":"bad request"}'}}]},
      {choices:[{message:{content:'{"name":"装备名","subject":"主体"}'}}]},
      {choices:[{message:{content:'{"name":"蓝伞"'},finish_reason:"length"}]},
      {choices:[{message:{content:null,reasoning_content:JSON.stringify(valid)}}]},
      {choices:[{message:{content:"<think>" + JSON.stringify(valid) + "</think>"}}]},
      {choices:[{message:{content:"   "}}]},
    ];
    let payload = good, status = 200, count = 0, sent;
    window.fetch = async (url,options) => {
      if (!String(url).endsWith("/chat/completions")) return new Response("{}",{status:503});
      count++;
      sent = JSON.parse(options.body);
      return new Response(JSON.stringify(payload), {status});
    };
    try {
      resetGame();
      enterTowerFromIntro();
      state.lastPhoto = source;
      state.pendingSourceMode = "photo";
      togglePendingCropMode();
      cancelViewerCropMode();
      check(state.pendingCropRect === null, "首次取消不应保留默认裁剪");
      togglePendingCropMode();
      confirmPendingCrop();
      const originalCrop = JSON.stringify(state.pendingCropRect);
      togglePendingCropMode();
      state.pendingCropRect = {x:0,y:0,width:.3,height:.3};
      cancelViewerCropMode();
      check(JSON.stringify(state.pendingCropRect) === originalCrop, "取消应恢复上次确认的范围");
      for (const invalid of bad) {
        payload = invalid;
        await analyzePhoto();
        check(state.lastPhoto === source && !state.inventory[0] && getFilmCount() === 3 && state.lootError, "无效响应导致扣费或丢图");
      }
      for (status of [401,429,503]) {
        payload = {error:{message:"offline-secret-placeholder"}};
        await analyzePhoto();
        check(!state.lootError.includes("offline-secret") && state.lastPhoto === source && getFilmCount() === 3, "服务失败提示");
      }
      check(!state.achievements.modes.length && !state.achievements.firstId,"失败的鉴定不能占用首件记录");
      check(fleeCurrentFloor() && state.floor === 2,"失败后可以继续登塔");
      const pending = document.querySelector(".equipment-slot.is-pending");
      check(pending && !pending.disabled,"失败后要能找回原图");
      pending.click();
      check(state.lastPhoto === source && !els.analyzePhotoBtn.hidden,"回到待鉴定格");
      status = 200;
      payload = good;
      await analyzePhoto();
      const imageSent = sent.messages.at(-1).content.find(p => p.type === "image_url").image_url.url;
      const promptSent = sent.messages.at(-1).content.find(part => part.type === "text").text;
      check(!sent.sourceMode && promptSent.startsWith(liteIdentificationUserPromptPhoto) && promptSent.includes("圈定主体区域"),"直连照片鉴定协议");
      // 存档保留原图和裁剪框，重鉴定时按裁剪框重新生成发送内容。
      check(imageSent !== source && imageSent === await getReappraisalAnalysisImage(state.inventory[0]) &&
        state.inventory[0].fullImage === source && state.inventory[0].sourceMode === "photo","裁剪图与本地原图");
      check(!state.lastPhoto && getFilmCount() === 2,"仅成功扣一次");
      const id = state.inventory[0].id;
      check(state.achievements.firstId === id && state.achievements.modes.join() === "photo", "成功鉴定才记录照片来源");
      const cost = getReappraisalFilmCost(state.inventory[0]);
      status = 503;
      await reappraiseSelectedItem();
      check(state.inventory[0].id === id && getFilmCount() === 2 && !els.itemError.hidden && !els.analyzePhotoBtn.disabled,"重鉴定失败未保留旧装备和入口");
      status = 200;
      await reappraiseSelectedItem();
      check(state.inventory[0].id !== id && state.inventory.filter(Boolean).length === 1 && getFilmCount() === normalizeFilmAmount(2-cost),"重鉴定重复拦截或扣错差价");
      check(state.achievements.firstId === id && state.achievements.modes.join() === "photo","重鉴定不能改写本局第一件装备");
      check(sent.messages.at(-1).content.find(p => p.type === "image_url").image_url.url === imageSent,"重鉴定泄露圈定区外影像");
      check(findCurrentPhotoDuplicate(makePhotoDuplicateKey(imageSent),makePhotoDuplicateKey(source),state.inventory[0].cropRect,"photo")?.id === state.inventory[0].id,
        "重鉴定后仍要识别同图和相同选区");

      const config = getConfigFromInputs();
      const base = {itemName:"蓝伞",subjectName:"蓝伞",objectType:"雨伞",sourceMode:"photo",image:source,appraisalOrigin:apiOrigin(config.baseUrl)};
      const old = {...base,id:"old",photoKey:"img:old",image:state.inventory[0].image,fullImage:source,identityDescription:valid.identityDescription};
      const next = {...base,id:"new",photoKey:"img:identical",identityDescription:"蓝色伞面、弯曲手柄、黑色伞骨、云朵图案"};
      state.inventory = [old,{...next,id:"other"}];
      let n = count;
      function checkWithConsent(item, config) {
        const pending = findDuplicateIdentifiedItem(item, config);
        document.querySelector("#matchDialog[open] .confirm")?.click();
        return pending;
      }
      check((await checkWithConsent(next,config))?.id === "other" && count === n,"疑似重复不应盖过精确命中");
      state.inventory = [old];
      payload = {choices:[{message:{content:'{"sameObject":true,"confidence":0.9}'}}]};
      const ask = byId("matchDialog");
      const no = findDuplicateIdentifiedItem(next,config);
      check(ask.open && count === n && document.activeElement.classList.contains("stay"),"发送旧图前要明确询问，默认取消");
      check(ask.querySelector("img").src === old.image && !ask.textContent.includes(config.apiKey),"确认窗口仅展示实际比对图片");
      ask.querySelector(".stay").click();
      const stopped = await no.then(() => false, error => error.name === "AbortError");
      check(stopped && count === n && getFilmCount() === normalizeFilmAmount(2-cost),"取消既不能发送，也不能绕过查重");
      check((await checkWithConsent(next,config))?.id === "old" && count === n+1,"同服务疑似物品复核");
      const compared = sent.messages.at(-1).content.filter(c => c.type === "image_url").map(c => c.image_url.url);
      check(compared.length === 2 && compared[0] === old.image && compared[0] !== old.fullImage, "查重应只发上一次的选区缩图");
      n = count;
      check((await checkWithConsent(next,{...config,compareImages:false}))?.id === "old" && count === n+1, "旧开关不再禁用同源查重");
      n = count;
      check(!await checkWithConsent(next,{...config,baseUrl:"https://other.invalid"}),"跨服务商");
      delete old.appraisalOrigin;
      check(!await checkWithConsent(next,config) && count === n,"旧档图片跨来源外发");

      resetGame();
      enterTowerFromIntro();
      state.lastPhoto = source;
      state.pendingSourceMode = "photo";
      let finish;
      window.fetch = () => new Promise(resolve => { finish = () => resolve(new Response(JSON.stringify(good))); });
      const late = analyzePhoto();
      cancelAnalyzePhoto();
      finish();
      await late;
      check(getFilmCount()===3 && state.lastPhoto===source && !state.inventory[0],"取消后响应仍结算");
      const stale = analyzePhoto();
      resetGame();
      enterTowerFromIntro();
      finish();
      await stale;
      check(getFilmCount()===3 && !state.lastPhoto && !state.inventory[0] && !state.lootError,"旧局响应污染新局");
      const test = testVisionApi();
      applyPreset("ollama",true);
      finish();
      await test;
      check(!visionTestController && !els.chatResult.textContent.includes("测试成功"),"旧测试覆盖新服务");
      window.fetch = (url,{signal}) => new Promise((resolve,reject) => {
        signal.addEventListener("abort",() => reject(signal.reason),{once:true});
      });
      const error = await fetchJsonWithTimeout("https://offline.invalid",{},10).catch(e=>e);
      check(error?.name === "TimeoutError","超时未正确返回");
      return true;
    } finally {
      window.fetch = originalFetch;
      applyPreset("deepseek");
    }
  });
  assert.equal(flow,true);
  console.log("ok  失败重试、裁剪、差价、查重优先级、取消、超时、重开和迟到响应");

  const itemCases = await read(() => {
    resetGame();
    enterTowerFromIntro();
    const identify = (sourceMode, name, objectType, features, stats = ["speed"], details = {}) => {
      const raw = {
        name, subject:name, recognizedSubject:name, objectType, equipable:true, scene:false,
        tooLarge:false, authentic:"real", clarity:3, subjectArea:3, backgroundClean:2, realPhoto:3,
        focusLight:2, interesting:2, appeal:2, craft:2, stats, special:false, desc:"一把",
        identityDescription:features, confidence:.92,
        ...(sourceMode === "drawing" ? {
          recognition:"clear_equipment", visualEvidence:features.split("、"),
          diagnosticFeatures:features, objectiveAssessment:features,
        } : {}),
        ...details,
      };
      return balanceItem({...extractJson(JSON.stringify(raw)),sourceMode},"");
    };
    const items = [
      identify("photo","银汤匙","汤匙","金属、银色、细长握柄"),
      identify("photo","蓝色签字笔","签字笔","蓝色笔杆、黑色笔尖、圆柱形"),
      identify("photo","折叠伞","雨伞","蓝伞面、弯柄、金属中杆",["defense","shield"]),
      identify("photo","风扇","风扇","白色、小型、旋转、扇叶"),
      identify("drawing","短剑","短剑","蓝色尖刃、横挡护手、黑色握柄",["attack","speed"]),
      identify("drawing","旗帜","旗帜","三叉戟、三个尖头、尖刃、长杆、握柄",["attack"]),
      identify("drawing","神秘小物","神秘小物","弓身、弓弦、箭头、箭羽",["attack"]),
      identify("drawing","旗帜","旗帜","红色旗面、竖直旗杆、布面侧边连接旗杆",["hp"],{recognition:"recognizable_object"}),
      identify("drawing","未成形线团","线团","杂乱线条",[],{recognition:"unrecognizable",equipable:false}),
      identify("photo","电脑截图","图片","显示器截图",[],{authentic:"screenshot"}),
    ];
    const previous = {
      ...items[5], id:"old", itemName:"旧塔短剑", subjectName:"旧塔短剑",
      description:"旧塔短剑握着趁手，出手又快又利落。",stats:normalizeStats({attack:1,speed:1},20), value:17,
    };
    state.inventory = [previous,{...items[9],id:"old-screen"}];
    saveGame();
    loadSave();
    const [first,second] = state.inventory;
    return {
      items: items.map(item=>[item.itemName,item.stats,item.specialEffects,item.description,getAppraisalFailureReason(item)]),
      restored:[first.itemName,first.description,first.stats.speed,second.liteAuthentic],
    };
  });
  const [spoon,pen,umbrella,fan,blade,pole,bow,flag,scribble] = itemCases.items;
  assert.equal(spoon[1].hp + spoon[1].regen + spoon[1].speed,0);
  assert.ok(spoon[1].attack || spoon[1].defense || spoon[1].shield);
  assert.ok(!spoon[2].includes("killHpBoost") && !spoon[2].includes("killMaxHp"));
  assert.ok(pen[1].attack && !pen[1].speed);
  assert.ok(umbrella[1].defense || umbrella[1].shield);
  assert.ok(fan[1].speed);
  assert.equal(blade[0],"霜纹短剑");
  assert.ok(blade[1].attack && blade[1].speed && blade[3] !== "一把");
  assert.match(pole[0],/三叉戟/);
  assert.match(bow[0],/弓/);
  assert.match(flag[0],/旗/);
  assert.ok(scribble[4]);
  assert.deepEqual(itemCases.restored,["旧塔短剑","旧塔短剑握着趁手，出手又快又利落。",1,"screenshot"]);
  console.log("ok  十种固定回包的识别判据、属性与已结算装备保留");

  const career = await read(async () => {
    const realFetch=window.fetch;
    const sent=[];
    try {
      resetGame();
      state.playMode="random";
      enterTowerFromIntro();
      wishForRandomEquipment();
      els.wishChoices.firstElementChild.click();
      els.wishConfirm.click();
      state.gameClear=true;
      state.floor=40;
      state.careerSummary=buildLocalCareerSummary();
      applyPreset("deepseek");
      els.apiKeyInput.value="";
      let reply="《打开最后一扇门》\n风停了。\n背包上满是灰。\n石墙后传来敲门声。";
      window.fetch=async (url,options)=>{
        if (url !== "https://api.deepseek.com/chat/completions") return realFetch(url,options);
        sent.push(JSON.parse(options.body));
        return new Response(JSON.stringify({choices:[{message:{content:reply}}]}));
      };
      await requestCareerSummary();
      const defaultCount=sent.length;
      els.apiKeyInput.value="offline-career-only";
      state.gameClear=false;
      const won = {floor:40, defeatedIds:["40-0-demon"], defeatedTypes:["demon"]};
      completeGame(won);
      completeGame(won);
      for (let i=0; i<50 && state.careerSummaryRequest; i++) await new Promise(resolve=>setTimeout(resolve,10));
      if (sent.length !== 1 || state.careerSummary?.status !== "ai") throw Error("通关应自动请求一次塔史");
      const summary = getCareerSummaryParagraphs(state.careerSummary);
      const stringOnly=sent[0].messages.every(m=>typeof m.content === "string");
      const serialized=JSON.stringify(sent[0]);
      state.careerSummary=buildLocalCareerSummary();
      reply="   ";
      await requestCareerSummary();
      return [
        defaultCount,stringOnly,!/data:image|offline-career-only|appraisalOrigin/.test(serialized),
        serialized.includes("未解救公主"),summary.title,summary.paragraphs.length,
        state.careerSummary.status,!!state.careerSummary.text,!!sent[0].response_format,
      ];
    } finally {
      window.fetch=realFetch;
    }
  });
  assert.deepEqual(career,[0,true,true,true,"打开最后一扇门",3,"error",true,false]);
  console.log("ok  旧开关均关闭时也查重，通关自动请求一次纯文字塔史，未配置或失败时回退本地结局");

  const localWire = await read(async () => {
    const realFetch = window.fetch;
    const rows = [];
    try {
      applyPreset("ollama");
      const image = makeVisionTestImage();
      for (const option of els.modelInput.options) {
        els.modelInput.value = option.value;
        els.modelInput.dispatchEvent(new Event("change"));
        const model = option.value;
        const config = getConfigFromInputs();
        const calls = [];
        let reply;
        window.fetch = async (url, options) => {
          const body = JSON.parse(options.body);
          if (url !== "http://127.0.0.1:11434/v1/chat/completions" || body.model !== model ||
              body.reasoning_effort !== "none" || options.headers.Authorization || options.headers["api-key"])
            throw Error("本机地址、型号或密钥隔离错误");
          const content = body.messages.at(-1).content;
          calls.push([Array.isArray(content) ? content.filter(p=>p.type==="image_url").length : 0, body.response_format ?? null]);
          return new Response(JSON.stringify({choices:[{message:{content:reply}}]}));
        };
        reply="VISION OK";
        await testVisionApi();
        reply=JSON.stringify({name:"茶杯",subject:"茶杯",stats:["defense"],equipable:true,scene:false,tooLarge:false,
          clarity:3,subjectArea:2,backgroundClean:1,realPhoto:3,focusLight:2,interesting:2,
          authentic:"real",identityDescription:"白瓷、弧形杯柄",confidence:.92});
        await analyzeDirectly(config,image,{sourceMode:"photo"});
        reply=JSON.stringify({name:"发条小鸭",subject:"发条小鸭",stats:["speed"],equipable:true,scene:false,
          recognition:"trinket",visualEvidence:["发条","橙色小轮"],clarity:3,craft:2,appeal:2,confidence:.94});
        await analyzeDirectly(config,image,{sourceMode:"drawing",reappraise:true});
        reply=JSON.stringify({sameObject:true,confidence:.91});
        await compareIdentifiedObjects(config,{image},{image});
        reply="《旧塔》\n勇者收起伞，走下塔去。";
        state.careerSummary=buildLocalCareerSummary();
        await requestCareerSummary();
        if (state.careerSummary.status!=="ai") throw Error(model+" 塔史生成失败");
        rows.push({model, calls, cmd:els.modelPull.textContent, hint:els.localModelAdvice.textContent});
      }
      return rows;
    } finally {
      window.fetch = realFetch;
    }
  });
  assert.deepEqual(localWire.map(r=>r.model),["qwen3.8:27b","qwen3.5:9b","gemma4:12b","bonsai-2:9b","qwen3.5:4b"]);
  for (const row of localWire) {
    assert.deepEqual(row.calls.map(([count,format])=>[count,format?.type ?? null]),
      [[1,null],[1,"json_schema"],[1,"json_schema"],[2,"json_object"],[0,null]]);
    for (const [index,drawing] of [[1,false],[2,true]]) {
      const {strict,schema} = row.calls[index][1].json_schema;
      const props = schema.properties;
      assert.equal(strict,true);
      assert.equal(schema.type,"object");
      assert.equal(schema.additionalProperties,false);
      assert.deepEqual(schema.required,Object.keys(props));
      const modeFields = drawing ? ["recognition","visualEvidence"] :
        ["tooLarge","authentic","subjectArea","realPhoto","backgroundClean","focusLight","interesting"];
      assert.deepEqual([...schema.required].sort(),[
        "subject","objectType","name","equipable","scene","clarity","craft","appeal",
        "identityDescription","stats","special","desc","confidence",...modeFields,
      ].sort());
      for (const key of ["equipable","scene","special"]) assert.equal(props[key].type,"boolean");
      assert.deepEqual(props.confidence.enum,Array.from({length:101},(_,i)=>i/100));
      for (const key of ["clarity","craft","appeal"]) assert.deepEqual(props[key].enum,[0,1,2,3]);
      assert.deepEqual(props.stats.items.enum,["hp","attack","defense","speed","shield","lifesteal","regen"]);
      assert.deepEqual([props.stats.minItems,props.stats.maxItems],[1,3]);
      if (drawing) {
        assert.equal(props.visualEvidence.items.type,"string");
        assert.deepEqual(props.recognition.enum,["everyday_item","trinket","weapon","other","unrecognizable"]);
      } else {
        assert.equal(props.tooLarge.type,"boolean");
        assert.deepEqual(props.authentic.enum,["real","web","screenshot","ai","product","unknown"]);
        for (const key of ["subjectArea","realPhoto"]) assert.deepEqual(props[key].enum,[0,1,2,3]);
        for (const key of ["backgroundClean","focusLight","interesting"]) assert.deepEqual(props[key].enum,[0,1,2]);
      }
    }
    assert.equal(row.cmd,"ollama pull "+row.model);
    assert.match(row.hint,/显存/);
  }
  console.log("ok  五款本地模型的照片与画作鉴定格式、配置切换、识图、查重和塔史请求");

  // 模型即使没有遵守 schema，也不能把漏填的字段推断成 true，或直接把置信度截到 1。
  const rejected = await read(async () => {
    const originalFetch = window.fetch;
    const image = makeVisionTestImage();
    const results = [];
    try {
      applyPreset("ollama");
      for (const [mode,reply] of [
        ["photo",{subject:"雨伞",name:"黑色折叠伞",equipable:true,scene:false,tooLarge:false,
          clarity:2,subjectArea:3,realPhoto:2,backgroundClean:1,focusLight:2,interesting:1,
          identityDescription:"黑色、收拢的伞面",confidence:2}],
        ["drawing",{subject:"剑",name:"",stats:["attack"],identityDescription:"三角形剑尖、十字护手",
          clarity:3,craft:2,appeal:2,confidence:.95}],
      ]) {
        resetGame();
        state.playMode = mode;
        enterTowerFromIntro();
        state.lastPhoto = image;
        state.pendingSourceMode = mode;
        let requests = 0;
        const endpoint = buildChatEndpoint(getConfigFromInputs().baseUrl);
        window.fetch = async (url, options) => {
          // 页面加载后的资源预取与统计也会调用 fetch，只统计本次鉴定请求。
          if (url !== endpoint) return originalFetch(url, options);
          requests++;
          return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)}}]}));
        };
        await analyzePhoto();
        results.push([requests, /不完整/.test(state.lootError), state.lastPhoto === image,
          state.inventory.some(Boolean), getFilmCount()]);
      }
    } finally {
      window.fetch = originalFetch;
      resetGame();
    }
    return results;
  });
  assert.deepEqual(rejected,[[1,true,true,false,3],[1,true,true,false,3]]);
  console.log("ok  本地模型置信度越界、画作漏填字段均保留待鉴定图与补给");
};
