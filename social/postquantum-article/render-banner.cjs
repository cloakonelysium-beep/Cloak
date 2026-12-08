const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1500,height:600},deviceScaleFactor:2});
await p.goto('file://'+__dirname+'/banner.html');await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(400);
await p.locator('#banner').screenshot({path:`${__dirname}/banner.png`});await b.close()})();
