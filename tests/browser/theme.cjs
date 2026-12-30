// Run on the local static server with Playwright Core, one engine at a time.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium, webkit} = require('playwright-core');

const base = 'http://127.0.0.1:' + (process.env.PORT || 8765) + '/';
const button = '[data-dit-theme-toggle]';
const key = 'dit-lab-theme';

async function checkTheme(page, dark) {
    assert.equal(await page.getAttribute('html', 'data-theme'), dark ? 'dark' : 'light');
    assert.equal(await page.getAttribute(button, 'aria-pressed'), String(dark));
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(bg === 'rgb(255, 255, 255)', !dark);
}

async function checkFrame(page) {
    const header = page.locator('header');
    const logo = header.locator('[data-dit-logo]');
    assert.equal(await logo.getAttribute('href'), 'https://dit-lab.jp/');
    assert.ok(await logo.locator('img[alt="Dit-Lab."]').evaluate(img => img.naturalWidth > 0));
    assert.equal(await page.locator(button).count(), 1);
    assert.equal(await page.locator('[data-dit-logo]').count(), 1);
    assert.equal(await page.getAttribute(button, 'aria-label'), 'ダークモード');
    assert.equal(await page.locator('[data-dit-credit]').count(), 2);
    for (const section of ['header', 'footer']) {
        const credit = page.locator(section + ' [data-dit-credit=' + section + ']');
        assert.equal(await credit.getAttribute('href'), 'https://dit-lab.jp/profile/');
        assert.equal(await credit.innerText(), 'Created by Dit-Lab,(Daiki ITO)');
        assert.ok(await credit.isVisible());
        for (const name of ['Shinichi UEGAKI', 'Takumi MATSUSHIMA', 'Yuki AKIYOSHI']) {
            assert.ok((await page.innerText(section)).includes(name));
        }
    }
    await page.evaluate(() => scrollTo(0, 0));
    const bounds = await header.boundingBox();
    const left = await logo.boundingBox();
    const right = await page.locator(button).boundingBox();
    assert.deepEqual([left.width, left.height, right.width, right.height], [44, 44, 44, 44]);
    assert.ok(Math.abs(left.x - bounds.x) < 1 && Math.abs(right.x + 44 - bounds.x - bounds.width) < 1);
    assert.ok(Math.abs(left.y - right.y) < 1 && right.y < 42);
    assert.ok(await header.evaluate(el => [...el.querySelectorAll('a,button')].every(item => {
        const rect = item.getBoundingClientRect();
        return rect.width && item.contains(document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2));
    })));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
}

async function check(browser, width) {
    const page = await browser.newPage({viewport: {width, height: 844}, colorScheme: 'light'});
    page.setDefaultTimeout(90000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const enter = selector => page.press(selector, 'Enter');
    try {
        for (const file of ['', 'python-overview.html', 'commontest-overview.html']) {
            await page.goto(base + file);
            await checkTheme(page, false);
            await checkFrame(page);
            if (file) assert.equal(await page.locator('nav [aria-current=page]').count(), 1);
            await enter(button);
            await checkTheme(page, true);
            assert.equal(await page.evaluate(k => localStorage.getItem(k), key), 'dark');
            assert.ok(await page.locator(button).evaluate(el => getComputedStyle(el).outlineStyle !== 'none'));
            await page.reload();
            await checkTheme(page, true);
            await checkFrame(page);
            if (process.env.SHOTS) await page.screenshot({
                path: path.join(process.env.SHOTS, width + '-' + (file || 'app') + '-dark.png')
            });
            await page.emulateMedia({media: 'print'});
            for (const selector of ['header', 'footer', button]) assert.equal(await page.isVisible(selector), false);
            await page.emulateMedia({media: 'screen'});
            await page.press(button, 'Space');
            await checkTheme(page, false);
        }
        await page.goto(base);
        await page.waitForFunction(() => window.uiManager);
        await enter('#trySearch');
        await page.waitForSelector('#flowchart .paired-node');
        await enter('#nextPair');
        await enter('.share-generate-button');
        const url = await page.inputValue('#shareUrl');
        const selection = await page.innerText('#pairLocation');
        await page.click(button);
        await checkTheme(page, true);
        assert.equal(await page.inputValue('#shareUrl'), url);
        assert.equal(await page.innerText('#pairLocation'), selection);
        assert.match(await page.textContent('#flowchart .paired-node'), /回目/);
        // The arrowheads can still appear when an invalid color hides all the lines.
        for (const selector of ['.flowchart-link', '.flowchart-loop-back-path']) {
            const strokes = await page.locator('#flowchart svg ' + selector).evaluateAll(
                paths => paths.map(path => getComputedStyle(path).stroke)
            );
            assert.ok(strokes.length && !strokes.includes('none'), selector);
        }
        await page.emulateMedia({media: 'print'});
        await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
        assert.doesNotMatch(await page.innerText('#printWorkspace'), /Dit-Lab/);
        assert.match(await page.innerText('#printWorkspace'), /回目/);
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
        await page.emulateMedia({media: 'screen'});
        await enter('[data-panel-kind="flowchart"]');
        assert.equal(await page.isVisible('header'), false);
        await page.keyboard.press('Escape');
        assert.ok(await page.isVisible(button));
        // Move to the header in the very same frame as closing the expanded view.
        await enter('[data-panel-kind="flowchart"]');
        await page.evaluate(() => {
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
            document.querySelector('#showReference').focus();
            return new Promise(resolve => requestAnimationFrame(() => resolve()));
        });
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'reference');
        assert.ok(await page.isVisible(button));
        await page.goto(base + 'python-overview.html');
        await checkTheme(page, true);
        await enter('nav a[href="commontest-overview.html"]');
        await checkTheme(page, true);
        assert.deepEqual(errors, []);
        console.log(browser.browserType().name(), width, 'OK');
    } finally { await page.close(); }
}

async function checkPreference(browser) {
    const page = await browser.newPage({colorScheme: 'dark'});
    try {
        await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
            get() { throw new DOMException('Denied', 'SecurityError'); }
        }));
        await page.goto(base + 'python-overview.html');
        await checkTheme(page, true);
        await page.emulateMedia({colorScheme: 'light'});
        await page.waitForSelector('html[data-theme="light"]');
        await page.click(button);
        await checkTheme(page, true);
        await page.reload();
        await checkTheme(page, false);
        console.log(browser.browserType().name(), 'OS and blocked storage OK');
    } finally { await page.close(); }
}

(async () => {
    const browser = await (process.env.ENGINE === 'webkit' ? webkit : chromium).launch();
    try {
        await checkPreference(browser);
        for (const width of [1280, 390, 320]) await check(browser, width);
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
