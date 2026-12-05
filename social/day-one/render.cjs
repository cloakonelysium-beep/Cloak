const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1300,height:700},deviceScaleFactor:2});
await p.goto('file://'+__dirname+'/graphics.html');await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(400);
for(const id of ['title','shielded','token','holders','next'])await p.locator('#'+id).screenshot({path:`${__dirname}/${id}.png`});await b.close()})();
