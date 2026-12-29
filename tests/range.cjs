const {test} = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../assets/js/modules/converter.js');
const converter = new window.Converter();
require('../assets/js/modules/ui.js');
require('../assets/js/modules/flowchart.js');
window.converter = converter;
const ui = new window.UIManager();
const graph = Object.create(window.FlowchartGenerator.prototype);

test('配列の長さや変数が終点のときも刻み幅を保つ', () => {
    for (const end of ['len(a)', 'n', 'min(n, 8)']) {
        for (const step of [2, 3, 10]) {
            const source = `for i in range(0, ${end}, ${step}):\n    print(i)`;
            const exam = converter.pythonToCommonTest(source);
            assert.equal(converter.commonTestToPython(exam), source);
        }
    }
});

test('負の終点・空区間・降順も含めて両方向で範囲を保つ', () => {
    for (let start = -3; start <= 3; start++) {
        for (let end = -3; end <= 3; end++) {
            for (const step of [-3, -1, 1, 2]) {
                const source = `for i in range(${start}, ${end}${step === 1 ? '' : ', ' + step}):`;
                const exam = converter.pythonToCommonTest(source);
                assert.equal(converter.commonTestToPython(exam), source);
            }
        }
    }
    assert.equal(converter.pythonToCommonTest('for i in range(5, -1, -2):'),
        'i を 5 から 0 まで 2 ずつ減らしながら繰り返す:');
});

test('不正または向きを確定できない刻み幅で変換しない', () => {
    for (const step of ['0', '-0', 'step', '1+1', '0.5']) {
        assert.throws(() => converter.pythonToCommonTest('for i in range(1, 5, ' + step + '):'), /刻み幅/);
    }
    assert.throws(() => converter.commonTestToPython('i を 0 から 8 まで 0 ずつ増やしながら繰り返す:'), /刻み幅/);
});

test('降順の境界に届く・届かない・空の区別をどちらから変換しても対応行に示す', () => {
    for (const [start, stop, limit, sequence] of [
        [11, 4, 5, /11 → 8 → 5.*最後は 5、3回分/],
        [11, 3, 4, /11 → 8 → 5.*最後は 5、3回分/],
        [11, 10, 11, /最後は 11、1回分/],
        [4, 4, 5, /0回.*値なし/],
        [1, 4, 5, /0回.*値なし/]
    ]) {
        const py = `for i in range(${start}, ${stop}, -3):`;
        const common = `i を ${start} から ${limit} まで 3 ずつ減らしながら繰り返す:`;
        assert.equal(converter.pythonToCommonTest(py), common);
        assert.equal(converter.commonTestToPython(common), py);
        const hint = ui.lineHint(py, common);
        assert.match(hint, sequence);
        assert.ok(hint.includes(`終点 ${stop} は含まず、${limit} 以上`));
    }
    assert.match(ui.lineHint('for i in range(4):', ''), /0 → 1 → 2 → 3.*最後は 3、4回分.*3 以下/);
    assert.doesNotMatch(ui.lineHint('for i in range(9, n, -2):', ''), /回分|→/);
});

test('大きな範囲は列挙せず、対応行と図で整数の桁を失わない', () => {
    const py = 'for i in range(0, 9007199254740993, 2):';
    const hint = ui.lineHint(py, '');
    assert.match(hint, /0 → 2 → … → 9007199254740992.*4503599627370497回分/);
    graph.loopBackEdges = [];
    const {mermaidCode} = graph.parseCodeStructure([py, '    print(i)']);
    assert.match(mermaidCode, /9007199254740992/);
});

test('変数刻みは増減とも両方向で止め、図も空行やコメントを含めた行番号を示す', () => {
    for (const [step, direction] of [[3,'増やし'],[-3,'減らし']]) {
        const prefix = ['# test', '', 'step = ' + step];
        const code = [...prefix, 'for i in range(9, 2, step):', '    print(i)'];
        const exam = ['# test', '', 'step = 3', 'i を 9 から 3 まで step ずつ' + direction + 'ながら繰り返す:', '⎿ 表示する(i)'];
        const check = e => e.sourceLine === 4 && /刻み幅/.test(e.message);
        assert.throws(() => converter.pythonToCommonTest(code.join('\n')), check);
        assert.throws(() => converter.commonTestToPython(exam.join('\n')), check);
        assert.throws(() => graph.parseCodeStructure(code), check);
    }
});

test('整数以外の境界や余計な引数で別の範囲を作らない', () => {
    for (const args of ['11, 4, -03', '11, 04, -3', '11, 3.5, -3']) {
        assert.throws(() => converter.pythonToCommonTest('for i in range(' + args + '):'), /1行目/);
    }
    for (const bounds of ['9, 1 から 0', '2 から 4, 2', '2 から 3.5', '2 から 3.5-1', '2 から 03-1']) {
        assert.throws(() => converter.commonTestToPython('i を ' + bounds + ' まで 1 ずつ増やしながら繰り返す:'), /1行目/);
    }
});

test('図の候補が範囲外なら、0回でも終了時でも変数を更新しない', () => {
    for (const start of [2, 14]) {
        graph.loopBackEdges = [];
        const {mermaidCode} = graph.parseCodeStructure([
            'i = 42', 'for i in range(' + start + ', 3, -4):', '    print(i)', 'print(i)'
        ]);
        assert.ok(mermaidCode.includes('i の候補 = ' + start));
        assert.match(mermaidCode, /i の候補 ≥ 4/);
        assert.match(mermaidCode, /N3 -->\|YES（i に代入）\| N4/);
        assert.match(mermaidCode, /i の候補を 4 減らす/);
        assert.match(mermaidCode, /N3 -->\|NO\| N6/);
        assert.doesNotMatch(mermaidCode, /i = (?:2|14|i - 4)"/);
    }
});
