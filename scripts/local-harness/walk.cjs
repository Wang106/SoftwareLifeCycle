// Local-only end-to-end walk of the application-release form against the harness stack.
// Loopback + self-signed certificates only; this is a verification script, not CI.
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const requireFromFrontend = createRequire(path.join(__dirname, '..', '..', 'frontend', 'package.json'));
const { chromium } = requireFromFrontend('playwright-core');

const APP = process.env.HARNESS_WEB_ORIGIN || 'https://localhost:3000';
const STATE = process.env.HARNESS_STATE_DIR || path.join(__dirname, '.state');
const SHOTS = path.join(STATE, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

async function shot(page, name, fullPage = true) {
  await page.screenshot({ path: path.join(SHOTS, name), fullPage });
  console.log('shot', name);
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 1100, height: 1000 },
    locale: 'en-US',
  });
  await context.addCookies([{ name: 'slc_language', value: 'en', domain: 'localhost', path: '/', secure: true }]);
  const page = await context.newPage();
  page.on('console', message => { if (message.type() === 'error') console.log('console:', message.text().slice(0, 200)); });

  console.log('1. login');
  await page.goto(`${APP}/account`, { waitUntil: 'domcontentloaded' });
  await page.click('form[action="/auth/login"] button[type=submit]');
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForFunction(() => !location.pathname.startsWith('/auth/'), null, { timeout: 30000 });
  console.log('   after login ->', page.url());
  await shot(page, '1-after-login.png');

  console.log('2. open creation form');
  await page.goto(`${APP}/releases/application/new`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#asr-project_id', { timeout: 30000 });
  await page.waitForFunction(() => {
    const select = document.querySelector('#asr-project_id');
    return select && select.options.length > 1;
  }, null, { timeout: 30000 }).catch(() => console.log('   project catalog did not populate'));
  const options = await page.$$eval('#asr-project_id option, #asr-standard_base_release_id option', nodes =>
    nodes.map(node => ({ select: node.parentElement.id, text: node.textContent.trim(), value: node.value })));
  console.log('   options:', JSON.stringify(options, null, 1));
  const readOnly = await page.locator('text=Currently cannot save online').count();
  console.log('   read-only banner present:', readOnly > 0);
  await shot(page, '2-form.png');

  console.log('3. choose project and standard release');
  const pick = async (selector, needle) => {
    const value = await page.$$eval(selector + ' option', (nodes, n) => {
      const hit = nodes.find(node => node.textContent.includes(n));
      return hit ? hit.value : null;
    }, needle);
    if (!value) throw new Error(`no option matching ${needle} in ${selector}`);
    await page.selectOption(selector, value);
  };
  await pick('#asr-project_id', 'Project X');
  await pick('#asr-standard_base_release_id', '5.1.12');
  const version = `1.0.0-harness-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`;
  await page.fill('#asr-version', version);
  console.log('   version:', version);
  await page.fill('#asr-release_notes', 'harness walk');
  await page.fill('#asr-reason', 'local harness verification');
  await shot(page, '3-filled.png');

  console.log('4. prepare immutable preview');
  await page.click('button[type=submit]');
  await page.waitForSelector('[aria-label="Creation review"]', { timeout: 30000 });
  const preview = await page.innerText('[aria-label="Creation review"]');
  console.log('   preview text:', preview.replace(/\s+/g, ' ').slice(0, 600));
  await shot(page, '4-preview.png');

  console.log('5. confirm and submit');
  await page.check('[aria-label="Creation review"] input[type=checkbox]');
  await page.click('text=Submit empty DRAFT');
  await page.waitForFunction(() => document.body.innerText.includes('Empty DRAFT created')
    || document.body.innerText.includes('rejected')
    || document.body.innerText.includes('Outcome unknown'), null, { timeout: 30000 });
  const outcome = (await page.innerText('body')).replace(/\s+/g, ' ');
  const line = outcome.match(/(Original audit receipt verified[^.]*\.|Request rejected[^.]*\.|Outcome unknown[^.]*\.)/);
  console.log('   outcome:', line ? line[1] : 'see screenshot');
  const link = await page.$$eval('a[href^="/releases/application/"]', nodes => nodes.map(n => n.getAttribute('href')));
  console.log('   created link:', link);
  await page.locator('[role=status]').last().scrollIntoViewIfNeeded().catch(() => {});
  await shot(page, '5-submitted.png', false);

  console.log('6. receipt lookup via recovery text only');
  const recoveryText = await page.inputValue('#asr-recovery-export');
  const fresh = await context.newPage();
  await fresh.goto(`${APP}/releases/application/new`, { waitUntil: 'domcontentloaded' });
  await fresh.fill('textarea[aria-label="Original recovery request"]', recoveryText);
  const restore = fresh.locator('button:has-text("Restore for receipt lookup only")');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await fresh.waitForTimeout(500);
    await restore.click();
    const ok = await fresh.waitForSelector('text=Outcome unknown', { timeout: 5000 }).then(() => true).catch(() => false);
    if (ok) break;
    console.log('   restore attempt', attempt + 1, 'did not settle, retrying');
    if (attempt === 4) { console.log('   body:', (await fresh.innerText('body')).replace(/\s+/g, ' ').slice(-300)); }
  }
  const restored = (await fresh.innerText('[aria-label="Creation review"]')).match(/Request UUID: (\S+)/);
  console.log('   restored request uuid:', restored ? restored[1] : 'missing');
  await fresh.click('text=Check original audit receipt');
  await fresh.waitForFunction(() => document.body.innerText.includes('Original audit receipt verified')
    || document.body.innerText.includes('Request rejected'), null, { timeout: 30000 });
  const receiptLine = (await fresh.innerText('body')).match(/Open newly created application release[^·]*· (\S+) · (\S+)/);
  console.log('   receipt lookup ->', receiptLine ? `release ${receiptLine[1]} audit ${receiptLine[2]}` : 'see screenshot');
  await fresh.locator('role=status').last().scrollIntoViewIfNeeded().catch(() => {});
  await shot(fresh, '6-receipt.png', false);
  console.log('shot 6-receipt.png');

  await browser.close();
  console.log('screenshots in', SHOTS);
})().catch(error => { console.error('FAILED', error); process.exit(1); });
