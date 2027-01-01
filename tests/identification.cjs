// 固定回包，只在隔离页运行。用同一把剑和同一只杯子逐项改变证据。
const assert = require("node:assert/strict");

module.exports = async function checkIdentification(page) {
  const failures = await page.evaluate(async () => {
    const failures = [];
    const check = (ok, label) => { if (!ok) failures.push(label); };
    const original = window.fetch;
    const picture = makeVisionTestImage();
    const photo = {
      name:"白瓷杯", subject:"马克杯", objectType:"杯子", equipable:true, scene:false, tooLarge:false,
      authentic:"real", clarity:3, subjectArea:3, backgroundClean:2, realPhoto:3, focusLight:2, interesting:2,
      appeal:2, craft:2, stats:["defense","shield"], special:false, confidence:.96,
      identityDescription:"白色、陶瓷、圆柱形、弧形把手", desc:"杯沿有一道浅浅的缺口。",
    };
    const sword = {
      name:"赤纹短剑", subject:"短剑", objectType:"剑", recognizedSubject:"短剑", recognition:"clear_equipment",
      subjectCandidates:[{name:"短剑",evidence:["剑身","横挡护手","短握柄"],missing:[],confidence:.96}],
      visualEvidence:["红色刃纹","护手","短握柄"], missingEvidence:[],
      objectiveAssessment:"黑色剑身，尖端朝右上，有护手，握柄较短。",
      diagnosticFeatures:"剑尖、宽大的剑身、护手、红色短握柄", identityDescription:"黑色剑刃，红色缠柄，赤色刃纹",
      equipable:true, scene:false, clarity:2, appeal:2, craft:2, stats:["attack"], special:false, confidence:.94,
      desc:"一把带红色缠柄和赤色刃纹的短剑，适合近身快速斩击。",
    };
    const settle = (raw,sourceMode="drawing") => balanceItem({...extractJson(JSON.stringify(raw)),sourceMode},"");
    const basic = settle(sword);
    check(basic.itemName === sword.name && basic.stats.attack === 2 && basic.quality.key === "common", "短剑基准");
    for (const [word,extra] of [
      ...["斜长线","长黑线","黑色长线","细长柄","没有长杆","未见独立长柄"].map(word=>[word,{diagnosticFeatures:sword.diagnosticFeatures+"、"+word}]),
      ["反证",{missingEvidence:["长杆"]}],
      ["次选",{subjectCandidates:[...sword.subjectCandidates,{name:"长枪",confidence:.01,evidence:["长杆","枪尖"]}]}],
      ["次选反证",{subjectCandidates:[...sword.subjectCandidates,{name:"长枪",confidence:.01,evidence:["尖端"],missing:["长杆"]}]}],
    ]) {
      const result = settle({...sword,...extra});
      check(result.itemName === sword.name && result.subjectName.includes("短剑")
        && JSON.stringify(result.stats) === JSON.stringify(basic.stats) && result.value === basic.value, "短剑不应变类或改属性 "+word);
    }
    const minimalSword = {
      name:sword.name, subject:"短剑", objectType:"剑", recognition:"clear_equipment",
      visualEvidence:["黑色锐角轮廓","横挡","红色短柄","红色波浪纹"], identityDescription:"刃上有红色波浪纹",
      equipable:true,scene:false,clarity:2,appeal:2,craft:2,stats:["attack"],special:false,confidence:.92,
      desc:"一把缠着红布的短剑。"
    };
    const short = settle(minimalSword);
    check(short.itemName===sword.name && short.stats.attack===basic.stats.attack && !short.tooLarge,"精简格式短剑");
    const cup = settle({...minimalSword,name:"蓝色水杯",subject:"水杯",objectType:"杯子",recognition:"recognizable_object",
      visualEvidence:["蓝色杯身","圆形杯口","右侧弧形把手"],identityDescription:"蓝色、弧形把手",stats:["shield"],desc:"杯口泛着微光。"});
    check(cup.itemName==="蓝色水杯" && cup.drawingRecognition==="recognizable_object","圆形杯口不代表只画了一个圆圈");
    for (const subject of ["手机","游戏卡片"]) {
      const carrier = settle({...photo,subject,objectType:subject,name:"雷鸣长剑",stats:["attack","lifesteal"],
        identityDescription:subject+"上有一把长剑的图案",desc:"剑身和护手上有蓝色的花纹。"},"photo");
      check(carrier.itemName===subject && !carrier.stats.attack && !carrier.stats.lifesteal &&
        !renderItemDescription(carrier).includes("剑身"),"实拍载体 "+subject);
    }
    const conflict = settle({...sword,desc:"这杆长枪枪尖锐利，红缨迎风飘动。"});
    check(!renderItemDescription(conflict).includes("长枪"),"短剑沿用长枪描述");
    const spear = settle({...sword,name:"赤缨长枪",subject:"长枪",objectType:"长枪",recognizedSubject:"长枪",
      objectiveAssessment:"长杆顶端接枪尖",diagnosticFeatures:"枪杆、枪尖、红缨",visualEvidence:["枪杆","红缨","枪尖"],
      subjectCandidates:[],identityDescription:"木质长杆、银色枪尖、红缨",desc:"一把带红色缠柄的短剑。"});
    check(spear.itemName === "赤缨长枪" && !renderItemDescription(spear).includes("短剑"),"长枪必须保留正确名称并更换矛盾描述");
    const longSword = settle({...sword,name:"长剑",subject:"长剑",recognizedSubject:"长剑",desc:"剑身修长，护手微凉。"});
    check(longSword.itemName.includes("长剑"),"不把明确的长剑硬改成短剑");

    const start = mode => {
      state.playMode = mode;
      resetGame();
      enterTowerFromIntro();
      state.lastPhoto = picture;
      state.pendingSourceMode = mode;
    };
    let reply;
    const calls = [];
    try {
      applyPreset("deepseek");
      els.apiKeyInput.value = "offline-only";
      const config = getConfigFromInputs();
      window.fetch = async (url, options) => {
        if (url !== "https://api.deepseek.com/chat/completions") return new Response("{}",{status:503});
        if (reply === "timeout") throw new DOMException("offline","TimeoutError");
        const body = JSON.parse(options.body);
        calls.push(body.messages.at(-1).content.filter(part => part.type === "image_url").map(p => p.image_url.detail));
        const content = typeof reply === "string" ? reply : JSON.stringify(reply);
        return new Response(JSON.stringify({choices:[{message:{content}}]}));
      };
      for (const [mode,body,label] of [
        ["photo",{name:"汽车"},"仅有汽车名"], ["photo",{name:"杯子"},"仅有杯子名"],
        ["photo","这是一把剪刀，金属刀刃。","纯文字"], ["photo",JSON.stringify(photo).slice(0,-1),"截断"],
        ["photo",{...photo,confidence:0},"置信度零"], ["photo",{...photo,confidence:2},"置信度越界"],
        ["photo",{...photo,confidence:.01},"置信度接近零"],["photo",{...photo,confidence:true},"无效置信度"],
        ["photo",{...photo,confidence:undefined},"缺少置信度"],["photo",{...photo,focusLight:3},"拍摄评分越界"],
        ["photo",{...photo,scene:"maybe"},"无效布尔值"], ["photo",{...photo,clarity:0,subjectArea:0},"主体不可辨"],
        ["photo",{...photo,name:"双开门冰箱",subject:"冰箱",objectType:"大型家电",identityDescription:"落地式双开门冰箱"},"明显过大"],
        ["drawing",{...sword,confidence:0},"画作置信度零"], ["drawing",{...sword,recognition:"unrecognizable"},"模型明确未认出"],
        ["drawing",{name:"短剑",stats:["attack"]},"只有名称属性的画作"],
      ]) {
        start(mode);
        reply = body;
        await analyzePhoto();
        check(state.lootError && !state.inventory.some(Boolean) && getFilmCount() === 3 && state.lastPhoto === picture, label+"应保留原图与补给");
      }
      start("photo");
      reply = {...photo,scene:true,equipable:false,name:"海滩",subject:"一片海滩"};
      await analyzePhoto();
      check(getFilmCount()===3 && !state.lootError.includes("尺寸") && /场景|主体/.test(state.lootError),"场景单独提示");
      start("photo");
      reply = {...photo,name:"汽车模型",subject:"汽车模型",objectType:"玩具车",identityDescription:"蓝色、微缩车模、黑色车轮"};
      await analyzePhoto();
      check(getFilmCount()===2 && state.inventory[0] && calls.at(-1).join() === "low","允许手掌大小的模型车，实拍仍用 low");
      const originalId = state.inventory[0]?.id;
      reply = {name:"杯子"};
      await reappraiseSelectedItem();
      check(originalId && originalId===state.inventory[0]?.id && getFilmCount()===2,"不完整重鉴定不替换原装备");
      for (const authentic of [undefined,"unclear"]) {
        const unknown = settle({...photo,authentic},"photo");
        check(unknown.liteAuthentic === "unknown" && unknown.value <= liteNonAuthenticCap(),"来源不明不能按实拍加分");
      }
      // 旧装备仍可以显示和读取，上面直接走结算层的用例覆盖旧数据。
      // 新画作从模型回包进入，校验题材后才允许扣画布。
      const daily = {
        subject:"雨伞",name:"蓝色雨伞",objectType:"雨伞",recognition:"everyday_item",
        visualEvidence:["蓝色伞面","八根伞骨","弯伞柄"],identityDescription:"蓝色伞面、弯伞柄",
        stats:["shield","defense"],clarity:3,craft:3,appeal:3,special:true,confidence:.95,equipable:true,scene:false,
      };
      for (const [denied,label] of [
        [minimalSword,"旧格式短剑"],[{...minimalSword,recognition:"weapon",equipable:false},"武器分类"],
        [{...minimalSword,recognition:"trinket",subject:"玩具弓箭",objectType:"玩具"},"武器仿制品"],
        [{...daily,visualEvidence:["剑身","十字护手","短柄"]},"武器冒充日用品"],
        [{...daily,subject:"冲锋枪",objectType:"枪械"},"错误分类的枪械"],
        [{...daily,subject:"圆盾",objectType:"防具"},"盾牌"],
        [{...daily,subject:"长枪",objectType:"长柄武器"},"长枪"],
        [{...daily,subject:"longsword",objectType:"toy"},"英文武器名称"],
        [{...daily,subject:"城堡",recognition:"other"},"大型物件"],
        [{...daily,subject:"圆圈",recognition:"simple_symbol"},"抽象符号"],
      ]) {
        start("drawing");
        reply=denied;
        await analyzePhoto();
        check(/武器|日用品/.test(state.lootError) && state.lastPhoto===picture && !state.inventory.some(Boolean)
          && getFilmCount()===3, label+"应提示换题材、保留画作和画布");
      }
      const adjudicate = (raw,key="") => balanceItem({...parseAppraisalResponse(JSON.stringify(raw),"drawing"),sourceMode:"drawing"},key);
      for (const [subject,features] of [["剪刀","金属刀刃、两个圆形手柄"],["螺丝刀","螺旋刀头、塑料握柄"],
        ["铅笔","黄色笔身、笔尖、没有剑身"],["风扇","扇叶、圆形网罩、底座"],["发条鸭","黄色鸭身、发条、两个小轮"]]) {
        const obj=adjudicate({...daily,name:subject,subject,objectType:subject,recognition:subject==="发条鸭"?"trinket":"everyday_item",
          visualEvidence:features.split("、"),identityDescription:features});
        check(obj.itemName===subject && !getAppraisalFailureReason(obj),subject+"应按物品本身鉴定");
      }
      const printed=adjudicate({...daily,name:"雷鸣长剑",subject:"水杯",objectType:"杯子",
        visualEvidence:["陶瓷杯身","弧形把手","剑身图案"],identityDescription:"杯口、把手、写着神剑"});
      check(printed.itemName==="水杯" && !printed.stats.attack,"装饰和文字不能把水杯变成武器");
      const strong=Array.from({length:40},(_,i)=>adjudicate(daily,"umbrella-"+i));
      check(strong.some(item=>item.specialEffects.length) && strong.every(item=>item.photoQualityScore>=12),"精细物件可出词条");
      check(!adjudicate({...daily,craft:1}).specialEffects.length,"低完成度不能获得特殊词条");
      start("drawing");
      reply = daily;
      await analyzePhoto();
      check(state.inventory[0]?.itemName === daily.name && getFilmCount()===2 && calls.at(-1).join()==="high","完整简笔画鉴定");
      const kept=state.inventory[0];
      check(state.achievements.firstId === kept.id && state.achievements.modes.join() === "drawing","画作装备来源应记作画图");
      reply=minimalSword;
      await reappraiseSelectedItem();
      check(kept && state.inventory[0]===kept && getFilmCount()===2 && /武器/.test(state.lootError),"重鉴定拒绝武器，保留原装备和补给");
      check(state.achievements.firstId === kept.id && state.achievements.modes.join() === "drawing","拒收武器不改变画图来源和首件记录");
      resetGame();
      enterTowerFromIntro();
      openDrawingCanvasForSelectedSlot();
      drawOnCanvas({x:100,y:100},{x:190,y:100});
      setDrawingTool("eraser");
      drawOnCanvas({x:70,y:100},{x:220,y:100});
      useDrawingAsPendingPhoto();
      check(!state.lastPhoto && state.drawing.open, "擦净后仍能送鉴定");
      setDrawingTool("brush");
      drawOnCanvas({x:100,y:100},{x:190,y:100});
      check(!els.drawingUseBtn.disabled && drawingHasInk(),"擦净后重新绘制仍可使用");
      closeDrawingModal();
      const old = {...photo,itemName:photo.name,subjectName:photo.subject,sourceMode:"photo",id:"old",image:picture,
        appraisalOrigin:apiOrigin(config.baseUrl),photoKey:"img:a",sourcePhotoKey:"img:a"};
      const next = {...old,id:"new",photoKey:"img:b",sourcePhotoKey:"img:b"};
      state.inventory = [old];
      function checkWithConsent(item, config) {
        const pending = findDuplicateIdentifiedItem(item, config);
        document.querySelector("#matchDialog[open] .confirm")?.click();
        return pending;
      }
      for (const [label,changes,send,same] of [
        ["原图", {photoKey:"img:a"},false,true],
        ["描述完全相同",{},true,false],
        ["多出蓝鲸图案",{identityDescription:old.identityDescription+"、蓝鲸图案"},true,false],
        ["同类近义名称",{subjectName:"水杯",identityDescription:old.identityDescription+"、蓝鲸图案"},true,false],
        ["同一只杯子换角度",{},true,true],
        ["画作与实拍",{sourceMode:"drawing"},false,false],
        ["不同服务",{appraisalOrigin:"https://other.invalid"},false,false],
      ]) {
        const before = calls.length;
        reply = {sameObject:same,confidence:.92};
        const match = await checkWithConsent({...next,...changes},config);
        check(Boolean(match)===same && calls.length-before===Number(send)
          && (!send || calls.at(-1).join()==="high,high"),"查重 "+label);
      }
      for (const bad of ["timeout",'{"sameObject":true,"confidence":0.96', {sameObject:true,confidence:.64},
        {sameObject:true,confidence:true}, {sameObject:"false",confidence:1}, {sameObject:true,confidence:2}]) {
        reply = bad;
        check(!await checkWithConsent(next,config),"双图失败或不确定不拦截 "+JSON.stringify(bad));
      }
      const marked = {...old,id:"marked",photoKey:"img:mark",identityDescription:old.identityDescription+"、蓝鲸图案"};
      state.inventory = [old,marked];
      reply = {sameObject:true,confidence:.95};
      const before = calls.length;
      const match = await checkWithConsent({...next,identityDescription:marked.identityDescription},config);
      check(match?.id==="marked" && calls.length===before+1,"只复核最相似的一件");
      check(!findCurrentPhotoDuplicate("img:a","",null,"drawing"),"实拍和画作的同图检查应分开");
    } finally {
      window.fetch=original;
      els.apiKeyInput.value="";
      resetGame();
    }
    return failures;
  });
  assert.deepEqual(failures,[]);
  console.log("ok  日用品和小玩意、拒收武器、重鉴定保留、旧装备、画布擦净与跨模式查重");
};
