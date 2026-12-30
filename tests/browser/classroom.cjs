// Optional end-to-end check. Run against a local HTTP server with Playwright Core on NODE_PATH.
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright-core');
const path = require('node:path');

function loopGap(svg) {
    const paths = Array.from(svg.querySelectorAll('.flowchart-loop-back-path'));
    const nodes = Array.from(svg.querySelectorAll('.node')).map(node => node.getBoundingClientRect());
    // Compare projected SVG coordinates with the actual edges of the update and decision nodes.
    return paths.map(path => {
        const start = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
        const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
        const bottom = nodes.map(n => Math.hypot(start.x - n.left - n.width / 2, start.y - n.bottom));
        const left = nodes.map(n => Math.hypot(end.x - n.left, end.y - n.top - n.height / 2));
        return Math.max(Math.min(...bottom), Math.min(...left));
    });
}

async function classroom(browser, width) {
    const page = await browser.newPage({viewport: {width, height: 844}});
    const errors = [];
    page.setDefaultTimeout(60000);
    page.on('pageerror', error => errors.push(error.message));
    let answer = '8';
    page.on('dialog', dialog => dialog.type() === 'prompt' ? dialog.accept(answer) :
        dialog.type() === 'confirm' && dialog.message().includes('上書き') ? dialog.accept() : dialog.dismiss());
    const editor = index => page.locator('.CodeMirror').nth(index);
    const set = (index, text) => editor(index).evaluate((el, v) => el.CodeMirror.setValue(v), text);
    const read = index => editor(index).evaluate(el => el.CodeMirror.getValue());
    const press = selector => page.press(selector, 'Enter');
    const status = () => page.textContent('#conversionStatus');
    const shot = async name => {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, name);
        if (process.env.SHOTS) await page.screenshot({path: path.join(process.env.SHOTS, width + '-' + name + '.png')});
    };
    const run = async () => {
        await page.click('.run-button');
        await page.waitForSelector('.run-button:enabled', {timeout: 90000});
        return (await page.textContent('#output')).trim();
    };
    const right = () => press('.convert-button-right');
    const left = () => press('.convert-button-left');
    try {
        const origin = 'http://127.0.0.1:' + (process.env.PORT || 8765) + '/';
        await page.goto(origin);
        await page.waitForFunction(() => !!window.uiManager);
        await shot('empty');
        await press('#trySearch');
        await page.waitForSelector('#flowchart svg');
        assert.match(await page.textContent('#flowchart'), /break/);
        assert.equal(await page.locator('.paired-line').count(), 2);
        assert.match(await page.textContent('#pairHint'), /終点/);
        await shot('loaded');
        await press('#nextPair');
        const selected = await page.textContent('#pairLocation');
        assert.match(selected, /7行目/);
        await press('.share-generate-button');
        const sampleLink = await page.inputValue('#shareUrl');
        const shared = await browser.newPage({viewport: {width, height: 844}});
        try {
            await shared.goto(sampleLink);
            await shared.waitForSelector('#flowchart svg');
            await shared.waitForSelector('.paired-line');
            assert.equal(await shared.locator('.paired-line').count(), 2);
            assert.equal(await shared.textContent('#pairLocation'), selected);
            // Old links and a pair that contradicts the source both use the sample default.
            const data = JSON.parse(Buffer.from(sampleLink.split('#')[1], 'base64url').toString());
            for (const pair of [undefined, [6, 7]]) {
                const hash = Buffer.from(JSON.stringify({...data, pair})).toString('base64url');
                await shared.goto('about:blank');
                await shared.goto(origin + '#' + hash);
                await shared.waitForSelector('#flowchart svg');
                assert.match(await shared.textContent('#pairLocation'), /Python 6行目.*共通表記 6行目/);
            }
        } finally {
            await shared.close();
        }
        assert.match(await page.textContent('#pairPython'), /print/);
        assert.match(await page.textContent('#pairCommon'), /表示する/);
        await press('#previousPair');
        await editor(0).evaluate(el => {el.CodeMirror.focus(); el.CodeMirror.setCursor(7, 5);});
        assert.match(await page.textContent('#pairCommon'), /もし/);
        await page.keyboard.press('ArrowDown');
        assert.match(await page.textContent('#pairCommon'), /position = i/);
        assert.match(await run(), /添字 2 → 8\n見つかった添字は 2$/);
        await shot('found');
        answer = '7';
        assert.match(await run(), /添字 5 → 3\n見つかりませんでした$/);
        answer = 'invalid';
        assert.match(await run(), /3行目[\s\S]*ValueError/);
        answer = '5';
        assert.match(await run(), /見つかった添字は 0$/);
        assert.equal(await page.locator('.problem-line').count(), 0);
        await press('.python-format-button');
        await right();
        await press('.common-format-button');
        await left();
        assert.match(await run(), /見つかった添字は 0$/);
        await press('.share-generate-button');
        const link = await page.inputValue('#shareUrl');
        assert.ok(link.startsWith(origin + '#'));
        const pair = [await read(0), await read(1)];
        await page.goto(origin);
        await page.goto(link);
        await page.reload();
        await page.waitForSelector('#flowchart svg');
        assert.deepEqual([await read(0), await read(1)], pair);
        await press('.python-tutor-generate-button');
        assert.match(await page.inputValue('#pythonTutorUrl'), /pythontutor/);
        await press('.share-generate-button');
        await set(1, '表示する(99)');
        assert.equal(await page.inputValue('#shareUrl'), '');
        assert.equal(await page.locator('.paired-line').count(), 0);
        const bad = 'a = [1]\nfor i in range(0, 10, 0):\n    print(i)';
        await set(0, bad);
        await right();
        assert.match(await status(), /2行目.*刻み幅/);
        assert.equal(await read(1), '表示する(99)');
        assert.equal(await read(0), bad);
        await shot('error');
        await press('#problemJump');
        assert.equal(await editor(0).evaluate(el => el.CodeMirror.getCursor().line), 1);
        const source = 'a = [10, 20, 30, 40, 50]\nfor i in range(0, len(a), 2):\n    print(a[i])';
        await set(0, source);
        await right();
        await press('#conversionUndo');
        assert.equal(await read(1), '表示する(99)');
        await right();
        await left();
        assert.equal(await read(0), source);
        assert.equal(await run(), '10\n30\n50');
        await page.waitForSelector('#flowchart svg');
        assert.match(await page.textContent('#flowchart'), /i の候補を 2 増やす/);
        await press('.flowchart-zoom-in-button');
        await press('.flowchart-zoom-reset-button');
        const pending = page.waitForEvent('download');
        await page.click('.flowchart-save-button');
        const download = await pending;
        assert.equal(await download.failure(), null);
        assert.match(download.suggestedFilename(), /\.png$/);
        await set(1, '');
        await left();
        assert.equal(await read(0), source);
        await set(1, 'x = 1\nもし x = 1 ならば:\n⎿ 表示する(x)');
        await left();
        assert.match(await status(), /2行目.*==/);
        assert.equal(await read(0), source);
        await set(1, '表示する(1 + 2)');
        await left();
        assert.equal(await run(), '3');
        await checkRanges();
        await set(0, 's = input("番号: ")\nprint(s)');
        await right();
        await left();
        answer = '007';
        assert.match(await run(), /\n007$/);
        await set(0, 'print(s)');
        assert.match(await run(), /1行目[\s\S]*NameError/);
        await set(0, 'x=7\nx//=2\nprint(1e-3, x)');
        await press('.python-format-button');
        assert.equal(await run(), '0.001 3');
        await set(0, '');
        await editor(0).click();
        await page.keyboard.type('pri');
        await page.keyboard.press('Control+Space');
        await page.waitForSelector('.CodeMirror-hints');
        await page.keyboard.press('Enter');
        assert.match(await read(0), /print/);
        await press('.clear-button');
        assert.match(await read(0), /print/);
        await press('[data-panel-kind="python"]');
        await press('[data-content-kind="python"][data-content-zoom-action="increase"]');
        await shot('zoom');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.panel-expanded').count(), 0);
        assert.deepEqual(errors, []);
        console.log(browser.browserType().name(), width, 'OK');
    } catch (error) {
        console.error(await status(), (await page.textContent('#output')).slice(-120), errors);
        await shot('failure');
        throw error;
    } finally {
        await page.close();
    }

    async function checkRanges() {
        const hint = () => page.textContent('#pairHint');
        const diagram = () => page.textContent('#flowchart');
        const drafts = () => Promise.all([read(0), read(1)]);
        const py = 'step = -3\nfor i in range(11, 1, step):\n    print(i)';
        const common = 'step = 3\ni を 11 から 2 まで step ずつ減らしながら繰り返す:\n⎿ 表示する(i)';
        await set(0, py);
        await set(1, common);
        for (const convert of [left, right]) {
            await convert();
            assert.match(await status(), /2行目.*刻み幅/);
            assert.deepEqual(await drafts(), [py, common]);
            assert.equal(await page.isVisible('#comparison'), false);
        }
        await press('.share-generate-button');
        const url = await page.inputValue('#shareUrl');
        await page.goto('about:blank');
        await page.goto(url);
        await page.waitForFunction(() => document.querySelector('#flowchart').textContent.includes('刻み幅'));
        assert.match(await diagram(), /2行目.*刻み幅/);
        assert.equal(await page.locator('#flowchart svg').count(), 0);
        assert.deepEqual(await drafts(), [py, common]);
        assert.equal(await run(), '11\n8\n5\n2');
        for (const [start, limit, stop, output] of [
            [14, 2, 1, '14\n10\n6\n2'], [14, 1, 0, '14\n10\n6\n2'], [2, 4, 3, '']
        ]) {
            const header = 'for i in range(' + start + ', ' + stop + ', -4):';
            const exam = 'i を ' + start + ' から ' + limit + ' まで 4 ずつ減らしながら繰り返す:';
            await set(1, exam + '\n⎿ 表示する(i)');
            await left();
            assert.equal(await read(0), header + '\n    print(i)');
            const expected = output ? /14 → 10 → 6 → 2.*最後は 2、4回分/ : /0回.*値なし/;
            assert.match(await hint(), expected);
            assert.equal(await run(), output || '実行完了（出力なし）');
            await right();
            assert.equal(await read(1), exam + '\n⎿ 表示する(i)');
            assert.match(await hint(), expected);
            assert.equal(await page.locator('.paired-line').count(), 2);
            await page.waitForSelector('#flowchart svg');
            assert.ok((await diagram()).includes('i の候補 ≥ ' + limit));
            assert.match(await diagram(), /YES（i に代入）/);
            const gaps = await page.locator('#flowchart svg').evaluate(loopGap);
            assert.equal(gaps.length, 1);
            assert.ok(gaps[0] < 1, '繰り返しの矢印のずれ ' + gaps[0] + 'px');
            await page.locator('#comparison').scrollIntoViewIfNeeded();
            await shot('range-' + limit);
        }
    }
}

(async () => {
    const browser = await (process.env.ENGINE === 'webkit' ? webkit : chromium).launch();
    try {
        for (const width of (process.env.WIDTHS || '1280,390').split(',')) await classroom(browser, Number(width));
    } finally {
        await browser.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
