const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {execFileSync} = require('node:child_process');
global.window = {};
require('../assets/js/modules/converter.js');
const c = new window.Converter();
const py = source => c.convert(source, false, {complete: true});
const exam = source => c.convert(source, true, {complete: true});

function listings(name) {
    const html = readFileSync(name + '-overview.html', 'utf8');
    return [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].map(m =>
        m[1].replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'));
}

// Only the checked-in examples are executed; inputs are synthetic and the namespace is fresh per case.
function compare(cases) {
    const program = [
        'import sys, json, contextlib, io, random',
        'for i, (versions, answers, expected) in enumerate(json.load(sys.stdin)):',
        '    for code in versions:',
        '        random.seed(17)',
        '        prompts = iter(answers)',
        '        with contextlib.redirect_stdout(io.StringIO()) as out:',
        '            exec(code, {"input": lambda *args: next(prompts)})',
        '        assert next(prompts, None) is None, i',
        '        result = out.getvalue().strip()',
        '        if expected is None: expected = result',
        '        assert result == expected, (i, result, expected)'
    ].join('\n');
    execFileSync('python3', ['-I','-c',program], {input: JSON.stringify(cases), timeout: 15000});
}

test('共通表記の概要に掲載した全例は独立して実行でき、往復後も出力が一致する', () => {
    const blocks = listings('commontest');
    assert.equal(blocks.length, 16);
    const inputs = {6: ['春','終了'], 10: ['あお','16'], 13: ['4'], 15: ['97']};
    const cases = blocks.map((source, i) => {
        const code = py(source);
        return [[code,py(exam(code))], inputs[i] || [], null];
    });
    cases[6][2] = 'カウント: 0\nカウント: 1\nカウント: 2\nカウント: 3\nカウント: 4\n入力: 春\n入力: 終了';
    cases[10][2] = '名前: あお\n年齢: 16';
    cases[13][2] = '3回目　添字 2 で見つかりました';
    cases[14][2] = 'ソート前のデータ:\n64\n34\n25\n12\n22\n11\n90\nソート後のデータ:\n11\n12\n22\n25\n34\n64\n90';
    cases[15][2] = '0～99の数字を入力してください\n97は添字9にありました';
    cases.push([cases[13][0], ['10'], '5回調べましたが見つかりませんでした']);
    cases.push([cases[15][0], ['0'], '0～99の数字を入力してください\n0は見つかりませんでした']);
    compare(cases);
});

test('Python 概要の全例は実行可能。変換の範囲外と明示した例は該当行で止める', () => {
    const blocks = listings('python');
    assert.equal(blocks.length, 12);
    const cases = blocks.map((code, i) => {
        const versions = [code];
        if (code.includes('# Python のみ')) {
            assert.throws(() => exam(code), e => e.sourceLine > 0);
        } else {
            versions.push(py(exam(code)));
        }
        return [versions, i === 6 ? ['q'] : [], null];
    });
    compare(cases);
});
