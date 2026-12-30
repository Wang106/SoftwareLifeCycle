import {test, expect} from '@playwright/test';
const {buildHarness,startHarness} = require('./harness.cjs');
const candidate = {
  internal_project_id:'33333333-3333-4333-8333-333333333333',internal_project_code:'PACK',
  supplier_id:'44444444-4444-4444-8444-444444444444',supplier_code:'S1',supplier_name:'Synthetic',
  model_id:'55555555-5555-4555-8555-555555555555',model_code:'M',
  hardware_id:'66666666-6666-4666-8666-666666666666',hardware_code:'HW-A'
};
let built:{bundlePath:string;dispose():void};
test.beforeAll(async()=>{built=await buildHarness();});
test.afterAll(()=>built?.dispose());

for(const [index,title] of ["hardware retry preserves original bytes and rejects a mismatched receipt","hardware retry after permission loss clears private choices and stops submission"].entries()){
  test(title,async({page,browser},info)=>{
    const server=await startHarness({bundlePath:built.bundlePath});
    const writes:string[]=[],blocked:string[]=[],errors:string[]=[];
    let lists=0;
    let unblock!:()=>void;
    const held=new Promise<void>(resolve=>{unblock=resolve;});
    page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.route('**/*',async route=>{
        const req=route.request();
        const url=new URL(req.url());
        if(url.origin===server.origin && !url.search){
          if(req.method()==='GET' && ['/component/hardware','/component.js'].includes(url.pathname))
            return route.continue();
          if(req.method()==='POST' && url.pathname==='/api/project-hardware'){
            const data=req.postDataJSON();
            if(data.offset===0){
              lists++;
              return route.fulfill({json:{items:[candidate],has_more:false}});
            }
            writes.push(req.postData()!);
            if(writes.length===1){await held;return route.abort('failed');}
            if(index===1)return route.fulfill({status:404,json:{error:'request_denied'}});
            return route.fulfill({json:{assignment_id:'77777777-7777-4777-8777-777777777777',
              audit_event_no:writes.length===2?'BMS-HW-wrong':'BMS-HW-'+data.request_id.replaceAll('-','')}});
          }
        }
        blocked.push(url.pathname);
        return route.abort();
      });
      await page.goto(server.origin+'/component/hardware');
      const button=(name:string)=>page.getByRole('button',{name,exact:true});
      await button('Register existing hardware').click();
      const select=page.getByRole('combobox');
      await select.selectOption('0');
      await page.getByRole('textbox').fill('Synthetic fit');
      const submit=button('Confirm registration');
      await submit.click();
      await expect(submit).toBeDisabled();
      await page.locator('form').evaluate(form=>{form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));});
      await expect.poll(()=>writes.length).toBe(1);
      unblock();
      const retry=button('Retry same request');
      await expect(retry).toBeEnabled();
      await expect(select).toBeDisabled();
      await expect(page.getByRole('textbox')).toBeDisabled();
      const data=JSON.parse(writes[0]);
      expect(data.hardware_id).toBe(candidate.hardware_id);
      expect(data.reason).toBe('Synthetic fit');
      expect(data.request_id).toMatch(/^[0-9a-f-]{36}$/);
      await retry.click();
      if(index===1){
        await expect(page.getByRole('alert')).toContainText('Access or hardware changed');
        await expect(select).toHaveCount(0);
        await expect(page.locator('form,code')).toHaveCount(0);
        await expect(retry).toHaveCount(0);
        expect(writes).toEqual([writes[0],writes[0]]);
      }else{
        await expect.poll(()=>writes.length).toBe(2);
        await expect(retry).toBeEnabled();
        await expect(page.locator('code')).toHaveCount(0);
        await retry.click();
        await expect(page.locator('code')).toHaveText('BMS-HW-'+data.request_id.replaceAll('-',''));
        expect(writes).toEqual([writes[0],writes[0],writes[0]]);
      }
      expect(lists).toBe(1);
      expect(blocked).toEqual([]);
      expect(errors).toEqual([]);
      expect(server.violations).toEqual([]);
      info.annotations.push(
        {type:'browser-engine',description:browser.browserType().name()},
        {type:'synthetic-component-fixture',description:'verified'},
        {type:'browser-worker-index',description:String(info.workerIndex)},
        {type:'evidence-layer',description:'component-only-not-authentication'});
    } finally {unblock();await server.close();}
  });
}
