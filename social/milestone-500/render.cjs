const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1200,height:675},deviceScaleFactor:2});
await p.goto('file://'+__dirname+'/shipped.html');await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(300);
await p.locator('.card').screenshot({path:__dirname+'/cloak-shipped-this-week.png'});await b.close()})();
