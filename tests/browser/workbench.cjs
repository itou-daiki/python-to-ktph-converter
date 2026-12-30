// Run one browser at a time against the local static site.
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright-core');

async function check(browser, width) {
    const page = await browser.newPage({viewport: {width, height: 844}});
    page.setDefaultTimeout(90000);
    const failures = [];
    page.on('pageerror', e => failures.push(e.message));
    const warnings = [];
    let accept = false;
    let answer = null;
    page.on('dialog', dialog => {
        if (dialog.type() === 'prompt') return answer === null ? dialog.dismiss() : dialog.accept(answer);
        warnings.push(dialog.message());
        return accept ? dialog.accept() : dialog.dismiss();
    });
    const editor = i => page.locator('.CodeMirror').nth(i);
    const set = (i, s) => editor(i).evaluate((el, value) => el.CodeMirror.setValue(value), s);
    const drafts = () => page.locator('.CodeMirror').evaluateAll(els => els.map(el => el.CodeMirror.getValue()));
    const enter = selector => page.press(selector, 'Enter');
    const right = () => enter('.convert-button-right');
    const left = () => enter('.convert-button-left');
    const run = async () => {
        await enter('.run-button');
        await page.waitForSelector('.run-button:enabled', {timeout: 120000});
        return page.textContent('#output');
    };
    const visible = async selector => {
        const box = await page.locator(selector).boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 844, selector);
    };
    try {
        await page.goto('http://127.0.0.1:' + (process.env.PORT || 8765) + '/');
        await page.waitForFunction(() => window.uiManager);
        await set(1, '表示する(16 ÷ 3)');
        assert.match(await page.textContent('.run-button'), /変換して実行/);
        assert.equal((await run()).trim(), '5');
        await set(1, '表示する(16 ％ 3)');
        assert.equal((await run()).trim(), '1');
        await set(1, '表示する(');
        assert.equal(await run(), '');
        assert.match(await page.textContent('#conversionStatus'), /1行目/);
        await set(1, '');
        await set(0, 'print(17)');
        await right();
        await set(1, '表示する(38)');
        const edited = await drafts();
        await right();
        assert.deepEqual(await drafts(), edited, 'Dismissing an overwrite keeps both versions');
        assert.match(warnings[0], /共通表記.*上書き/);
        await left();
        assert.equal(warnings.length, 1, 'Converting a single edit toward an unchanged target stays one click');
        assert.equal((await drafts())[0], 'print(38)');
        await set(0, 'print(47)');
        await left();
        assert.match(warnings[1], /Python.*上書き/);
        assert.equal((await drafts())[0], 'print(47)');
        accept = true;
        await left();
        await enter('#conversionUndo');
        assert.equal((await drafts())[0], 'print(47)');
        await set(0, 's = input("記号")\nprint("完了", s)');
        await right();
        const cancelled = await run();
        assert.match(cancelled, /入力をキャンセル/);
        assert.doesNotMatch(cancelled, /完了|Error/);
        answer = '';
        assert.match(await run(), /完了/);
        answer = '青';
        assert.match(await run(), /完了 青/);

        await set(0, '# labels\nn = 12\n\nif n >= 15:\n    print(1)\nelif n >= 9:\n    print(2)\nelse:\n    print(3)');
        await right();
        await page.waitForSelector('#flowchart svg');
        await editor(1).evaluate(el => { el.CodeMirror.focus(); el.CodeMirror.setCursor(5, 0); });
        assert.match(await page.textContent('#flowchart .paired-node'), /n ≥ 9/);
        await enter('#nextPair');
        assert.match(await page.textContent('#flowchart .paired-node'), /表示する\(2\)/);
        await enter('#nextPair');
        assert.equal(await page.locator('.paired-node').count(), 0, 'else is an edge, not a separate node');
        assert.equal((await run()).trim(), '2');
        await set(1, 'i を 3 から 11 まで 3 ずつ増やしながら繰り返す:\n⎿ 表示する(i)');
        await left();
        await page.waitForSelector('#flowchart .paired-node');
        assert.match(await page.textContent('#flowchart .paired-node'), /候補 ≤ 11/);
        assert.equal((await run()).trim(), '3\n6\n9');
        // Short output must be readable without scrolling through an empty part of the panel.
        assert.ok(await page.locator('#output').evaluate(el => {
            const text = document.createRange();
            text.selectNodeContents(el);
            const box = text.getBoundingClientRect();
            return box.top >= 0 && box.bottom <= innerHeight;
        }));
        await set(1, 'a = 4\nもし a = 2 ならば:\n⎿ 表示する(a)');
        await left();
        await visible('#problemJump');
        await enter('#problemJump');
        assert.equal(await editor(1).evaluate(el => el.CodeMirror.getCursor().line), 1);
        const before = await drafts();
        await enter('#showReference');
        await visible('#reference');
        await enter('#backToCode');
        assert.deepEqual(await drafts(), before);
        assert.equal(warnings.filter(w => !w.includes('上書き')).length, 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        assert.deepEqual(failures, []);
        console.log(browser.browserType().name(), width, 'OK');
    } finally { await page.close(); }
}

(async () => {
    const browser = await (process.env.ENGINE === 'webkit' ? webkit : chromium).launch();
    try {
        for (const width of (process.env.WIDTHS || '1280,390,320').split(',')) await check(browser, Number(width));
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
