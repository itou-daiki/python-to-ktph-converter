// Run sequentially with classroom.cjs on the local HTTP server. Use an isolated clipboard.
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright-core');
const path = require('node:path');

async function exercise(browser, width) {
    const page = await browser.newPage({viewport: {width, height: 860}});
    const errors = [];
    page.setDefaultTimeout(60000);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {value: {writeText: async value => { window.copied = value; }}});
    });
    let input = '3';
    page.on('dialog', d => d.type() === 'prompt' ? d.accept(input) :
        d.type() === 'confirm' && d.message().includes('上書き') ? d.accept() : d.dismiss());
    const editor = i => page.locator('.CodeMirror').nth(i);
    const read = i => editor(i).evaluate(el => el.CodeMirror.getValue());
    const set = (i, code) => editor(i).evaluate((el, s) => el.CodeMirror.setValue(s), code);
    const drafts = () => Promise.all([read(0), read(1)]);
    const press = selector => page.press(selector, 'Enter');
    const text = selector => page.textContent(selector);
    const run = async () => {
        await press('.run-button');
        await page.waitForSelector('.run-button:enabled', {timeout: 90000});
        return text('#output');
    };
    const checkUnlinked = async () => {
        assert.equal(await text('#output'), '');
        assert.equal(await page.locator('#flowchart svg').count(), 0);
        assert.equal(await page.isVisible('#comparison'), false);
        assert.equal(await page.isDisabled('.flowchart-save-button'), true);
    };
    const share = async () => {
        await press('.share-generate-button');
        const url = await page.inputValue('#shareUrl');
        await press('.share-copy-button');
        assert.equal(await page.evaluate(() => window.copied), url);
        await page.goto('about:blank');
        await page.goto(url);
        await page.waitForFunction(() => window.uiManager?.getCommonTestCode());
    };
    try {
        await page.goto('http://127.0.0.1:' + (process.env.PORT || 8765) + '/');
        await page.waitForFunction(() => window.uiManager);
        await press('#trySearch');
        await page.waitForSelector('#flowchart svg');
        const sample = await drafts();
        for (const [i, button] of ['.convert-button-right', '.convert-button-left'].entries()) {
            await editor(i).evaluate(el => el.CodeMirror.focus());
            await page.keyboard.press('Escape');
            assert.equal(await page.locator(button).evaluate(el => el === document.activeElement), true);
            await page.keyboard.press('Tab');
            assert.deepEqual(await drafts(), sample);
        }
        assert.match(await run(), /6回目　添字 5 → 3\n見つかった添字は 5/);
        const duplicate = sample[1].replace('[5, 2, 8, 1, 9, 3]', '[4, 9, 9, 6]');
        await set(1, duplicate + '\n未対応');
        await checkUnlinked();
        await press('.convert-button-left');
        await checkUnlinked();
        assert.match(await text('#conversionStatus'), /16行目/);
        const invalid = await drafts();
        assert.deepEqual(invalid, [sample[0], duplicate + '\n未対応']);
        await press('#conversionUndo');
        assert.deepEqual(await drafts(), sample);
        await page.waitForSelector('#flowchart svg');
        await press('#conversionUndo');
        assert.deepEqual(await drafts(), invalid);
        await checkUnlinked();
        // Viewing the last linked version must not turn an unchanged Python draft
        // into a separate edit. A retry with the typo still present must not run it.
        assert.equal(await text('.run-button'), '変換して実行');
        assert.equal(await run(), '');
        await checkUnlinked();
        await share();
        await checkUnlinked();
        assert.deepEqual(await drafts(), invalid);
        assert.match(await text('#conversionStatus'), /未変換|一致していません/);
        await run();
        assert.match(await text('.bottom-right .panel-title'), /Python のみ/);
        await set(1, duplicate);
        await press('.convert-button-left');
        input = '9';
        assert.match(await run(), /2回目　添字 1 → 9\n見つかった添字は 1/);
        const now = await drafts();
        for (const [i, button] of ['.python-copy-button', '.common-copy-button'].entries()) {
            await press(button);
            assert.equal(await page.evaluate(() => window.copied), now[i]);
        }
        await share();
        await page.waitForSelector('#flowchart svg');
        assert.deepEqual(await drafts(), now);
        assert.equal(await text('#output'), '');
        assert.equal(await page.isVisible('#comparison'), true);
        const typo = duplicate.replace('[4, 9, 9, 6]', '[6, 3, 8, 8]').replace('== target', '= target');
        await set(1, typo);
        assert.equal(await run(), '');
        assert.match(await text('#conversionStatus'), /8行目/);
        await press('#conversionUndo');
        await press('#conversionUndo');
        await press('#problemJump');
        assert.equal(await editor(1).evaluate(el => el.CodeMirror.getCursor().line), 7);
        await set(1, typo.replace('= target', '== target'));
        input = '8';
        assert.match(await run(), /3回目　添字 2 → 8\n見つかった添字は 2/);
        assert.match(await read(0), /\[6, 3, 8, 8\]/);
        await editor(1).evaluate(el => { el.CodeMirror.focus(); el.CodeMirror.setCursor(6, 2); });
        const atPrint = await text('#pairLocation');
        assert.match(atPrint, /7行目/);
        assert.match(await text('#pairHint'), /i \+ 1.*何回目/);
        await share();
        await page.waitForSelector('#flowchart .paired-node');
        assert.equal(await text('#pairLocation'), atPrint);
        assert.match(await text('#flowchart .paired-node'), /回目/);
        assert.equal(await text('#output'), '');
        input = '6';
        assert.match(await run(), /1回目　添字 0 → 6\n見つかった添字は 0/);
        await press('.share-generate-button');
        assert.ok(await page.inputValue('#shareUrl'));
        await press('#nextPair');
        assert.equal(await page.inputValue('#shareUrl'), '');
        // Both drafts independently changed. Looking back must not allow automatic overwrite.
        await set(0, 'print(81)');
        await set(1, typo);
        await press('.convert-button-left');
        await press('#conversionUndo');
        await press('#conversionUndo');
        await set(1, '表示する(92)');
        assert.equal(await text('.run-button'), 'Python のみ実行');
        assert.equal((await run()).trim(), '81');
        assert.deepEqual(await drafts(), ['print(81)', '表示する(92)']);
        assert.equal(await page.locator('.bottom-right .panel-header').evaluate(header =>
            [...header.querySelectorAll('button, h2')].every(el => el.clientHeight <= 44)), true);
        const common = '（１）　Ａ＝［［３，１２］，［８，１３］］\n\n（２）もし Ａ［１，１］ ≧ １０ ならば：　＃ Ａ < ０\n（３）⎿ 表示する（"＃ A<=B  != ",Ａ［１，１］÷２）';
        await set(1, common);
        await press('.convert-button-left');
        assert.equal(await read(1), common);
        assert.equal((await run()).trim(), '＃ A<=B  != 6');
        await page.waitForSelector('#flowchart svg');
        const labels = (await page.locator('#flowchart .node').allTextContents()).join(' ').replace(/\u00a0/g, ' ');
        assert.ok(labels.includes('＃ A<=B  != '), labels);
        await press('.common-format-button');
        await press('.convert-button-left');
        assert.equal((await run()).trim(), '＃ A<=B  != 6');
        await set(0, 'x = 1\nprint(x)');
        await press('.convert-button-right');
        await page.waitForSelector('#flowchart svg');
        await page.evaluate(() => {
            const execute = window.executor.runPythonCode.bind(window.executor);
            window.executor.runPythonCode = (...args) => new Promise(resolve => {
                window.resumeRun = () => resolve(execute(...args));
            });
        });
        await press('.run-button');
        await page.waitForFunction(() => window.resumeRun);
        await set(1, '表示する(20)');
        await page.evaluate(() => window.resumeRun());
        await page.waitForSelector('.run-button:enabled');
        await checkUnlinked();
        await set(0, Array.from({length: 80}, (_,i) => 'print("record' + i + '")').join('\n'));
        await press('.convert-button-right');
        await page.waitForSelector('#flowchart svg');
        const before = await drafts();
        await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
        const printed = await text('#printWorkspace');
        for (const code of before) for (const line of code.split('\n')) assert.ok(printed.includes(line), line);
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
        assert.deepEqual(await drafts(), before);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        assert.deepEqual(errors, []);
        console.log(browser.browserType().name(), width, 'OK');
    } catch (err) {
        if (process.env.SHOTS) await page.screenshot({path: path.join(process.env.SHOTS, width + '-draft-error.png')});
        console.error(await text('#conversionStatus'), errors);
        throw err;
    } finally { await page.close(); }
}

(async () => {
    const browser = await (process.env.ENGINE === 'webkit' ? webkit : chromium).launch();
    try {
        for (const width of (process.env.WIDTHS || '1280,390').split(',')) await exercise(browser, Number(width));
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
