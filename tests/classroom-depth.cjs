const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
global.window = {};
require('../assets/js/modules/converter.js');
require('../assets/js/modules/ui.js');
require('../assets/js/modules/flowchart.js');
const c = window.converter = new window.Converter();
const ui = new window.UIManager();
const exam = source => c.convert(source, true, {complete: true});
const python = source => c.convert(source, false, {complete: true});
const run = (code, input = '') => execFileSync('python3', ['-I', '-c', code], {
    encoding: 'utf8', input, timeout: 10000
}).trim();

test('線形探索は最初の一致で終了。添字と何回目かを別々に照合する', () => {
    const sample = file => readFileSync('Sample/linear-search/' + file + '.md', 'utf8')
        .split('\x60\x60\x60')[1].split('\n').slice(1, -1).join('\n');
    const replace = code => code.replace('[5, 2, 8, 1, 9, 3]', '[13, 6, 6, -2, 0]');
    const py = replace(sample('python'));
    const fromExam = python(replace(sample('common-test')));
    const values = [13, 6, 6, -2, 0];
    for (const [target, position, count] of [[13,0,1], [0,4,5], [6,1,2], [9,-1,5], [-2,3,4]]) {
        const expected = values.slice(0,count).map((v,i) => (i + 1) + '回目　添字 ' + i + ' → ' + v);
        expected.push(position < 0 ? '見つかりませんでした' : '見つかった添字は ' + position);
        for (const code of [py, fromExam, python(exam(py)), python(exam(fromExam))]) {
            const output = run(code, target + '\n').replace(/^探す値を入力してください: /, '');
            assert.deepEqual(output.split('\n'), expected);
        }
    }
});

test('何回目かの補足は同じ変数の添字と 1 を足した値を出力するときだけ示す', () => {
    const hint = line => ui.lineHint(window.Converter.scan(line).code, '');
    assert.match(hint('print(k + 1, a[k])'), /添字 k .*k \+ 1.*何回目/);
    for (const line of ['print(k + 1, a[j])', 'print(3 + 1, a[3])', 'print(k+1, "a[k]")']) {
        assert.doesNotMatch(hint(line), /何回目/);
    }
});

test('全角の番号・記号を共通表記のコード部分だけで読み、文字列・コメント・空行を保つ', () => {
    const src = '（１）　Ａ　＝　［［５，１１］，［９，１８］］\n\n（２） もし Ａ［０，１］ ＞＝ ９ ａｎｄ Ａ［１，０］ ≠ ０ ならば：　＃ ＠Ａ！\n（３） ⎿ 表示する（"答え＃（  ）Ａ，９",Ａ［１，１］ ÷ ４，Ａ［１，１］％４）';
    const py = python(src);
    assert.match(py, /a\[0\]\[1\].*and a\[1\]\[0\] != 0:  # ＠Ａ！/);
    assert.deepEqual(c.linePairs, [[0,0],[2,2],[3,3]]);
    for (const code of [py, python(exam(py)), python(ui.formatCommonTestCode(src))]) {
        assert.equal(run(code), '答え＃（  ）Ａ，９42');
    }
});

test('条件の短絡、二次元添字、関数の戻り値、字下げした説明行を往復', () => {
    const src = [
        'def choose(data, i):', '    # 記号 # != ｜ ÷', '    if i == 2 or (data[i][0] != 1 and not data[i][1] < 5):',
        '        return 8', '    else:', '        return data[i][1] // 2', '', 'a = [[3, 7], [1, 9]]',
        'print("＃#  != ÷", choose(a, 0), choose(a, 1), choose(a, 2))'
    ].join('\n');
    const common = exam(src);
    const restored = python(common);
    assert.match(restored, /\n    # 記号 # != ｜ ÷\n/);
    assert.match(restored, /data\[i\]\[1\]/);
    for (const code of [src, restored, python(ui.formatCommonTestCode(common)), python(exam(ui.formatPythonCode(src)))]) {
        assert.equal(run(code), '＃#  != ÷ 8 4 8');
    }
});

test('無効なPythonを変換成功にしない。未対応の条件や全角演算子は元の行を返す', () => {
    for (const line of ['if x ＞ 1:', 'if x ==== 3:', 'if x == 2 && x < 4:', 'if x == 2 or:', 'if x >= :']) {
        assert.throws(() => exam('x = 3\n# 条件\n' + line + '\n    print(x)'), e => e.sourceLine === 3, line);
    }
    assert.throws(() => python('x = 3\nもし x ＝＝ ３ ＆＆ x ＜ ４ ならば：\n⎿ 表示する(x)'), /2行目/);
    assert.throws(() => python('x = 3\n表示する（＂＃＂）'), /2行目/);
});

test('フローチャートが文字列の比較記号や連続空白を演算子として書き換えない', () => {
    const graph = Object.create(window.FlowchartGenerator.prototype);
    const {mermaidCode} = graph.parseCodeStructure(['if x >= 1:', '    print("a<=b  !=  #")']);
    assert.match(mermaidCode, /x ≥ 1/);
    assert.doesNotMatch(mermaidCode, /a≤b|b ≠/);
});
