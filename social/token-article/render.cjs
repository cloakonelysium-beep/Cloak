const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1500,height:700},deviceScaleFactor:2});
await p.goto('file://'+__dirname+'/graphics.html');await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(300);
for(const id of ['cover','tokenomics','engine','vote'])await p.locator('#'+id).screenshot({path:`${__dirname}/${id}.png`});await b.close()})();
