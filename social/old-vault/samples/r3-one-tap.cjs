const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1200,height:675},deviceScaleFactor:2});
await p.goto('file://'+__dirname+'/s3-one-tap.html');await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(300);
await p.locator('.card').screenshot({path:__dirname+'/sample-3-one-tap.png'});await b.close()})();
