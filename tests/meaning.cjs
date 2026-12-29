const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
global.window = {};
require('../assets/js/modules/converter.js');
const converter = new window.Converter();
const python = code => converter.commonTestToPython(code);
const exam = code => converter.pythonToCommonTest(code);

// Only repository fixtures and synthetic cases are executed. Keep each namespace fresh.
function run(code, input = []) {
    return execFileSync('python3', ['-I', '-c', 'import random; random.seed(42)\n' + code], {
        input: input.join('\n') + '\n', encoding: 'utf8', timeout: 20000
    });
}

test('表示するの加算・添字・商・余りを別々に評価し、文字列はそのまま表示する', () => {
    const source = 'Data = [[1, 2], [3, 4]]\ni = 0\n表示する(1 + 2)\n表示する(Data[i + 1,0])\n表示する(17 ÷ 5,"余り",17 ％ 5)';
    assert.equal(run(python(source)), '3\n3\n3余り2\n');
    const code = 'a = [[7, 8], [9, 10]]\nprint(a[1][0] + 2, "a // % # input()")  # // %';
    assert.match(exam(code), /A\[1,\s*0\]/);
    assert.equal(run(python(exam(code))), '11 a // % # input()\n');
});

test('入力型・プロンプト・文字列中の記号を保持。例示の入力は整数', () => {
    const code = 's = input("番号(#): ")\nx = float(input())\ny = int(input())\nprint(s, x + y)';
    const same = python(exam(code));
    assert.equal(run(same, ['007','1.5','2']), '番号(#): 007 3.5\n');
    assert.equal(run(python('x = 【外部からの入力】\n表示する(x+1)'), ['7']), '8\n');
    assert.equal(run(python(exam(same)), ['007','1.5','2']), '番号(#): 007 3.5\n');
});

test('資料の番号付き二分探索を貼り付け、先頭・中間・末尾・不在の結果を確認', () => {
    const source = fs.readFileSync('docs/reference/共通テスト用プログラム表記.md','utf8')
        .split('## プログラムコード')[1].split('\x60\x60\x60')[1].trim();
    const code = python(source);
    for (const [value, key] of [[3,0],[52,5],[97,9],[85,-1]]) {
        const out = run(code,[value]).trim().split('\n');
        assert.equal(out[1], key < 0 ? '85は見つかりませんでした' : value + 'は' + key + '番目にありました');
        assert.equal(out[3], '0 3');
        assert.equal(out.at(-1), '9 97');
    }
    assert.equal(run(python(exam(code)),[52]),run(code,[52]));
});

test('2字の字下げとコメント付き入れ子、降順、関数の戻り値', () => {
    const source = 'def half(x):\n  return x // 2\nfor i in range(5, -1, -2): # 逆順\n  if i > 1: # 判定\n    print(half(i))\n  else:\n    print("#")';
    assert.equal(run(python(exam(source))), '2\n1\n#\n');
    assert.match(exam(source), /｜ ｜ 表示する/);
});

test('意味が確定しない行を示す。前の文や文字列は対象外', () => {
    for (const code of ['for i, v in enumerate(a):','if x: print(x)','for i in range(3, 9, 0):','for i in range(0, n, step):',
        'x = a[1:3]', 'a, b = b, a', 'x = [i for i in a]', 'import os', 'print(f"{value:.1f}")','x = {"a": 1}', 'if True:']) {
        assert.throws(() => exam('# test\nprint("for in")\n' + code + '\nprint(3)'), /3行目|4行目/);
    }
    assert.throws(() => python('x = 1\nもし x == 1 ならば:\n表示する(x)'), /3行目/);
    assert.throws(() => exam('a = [1]\nA = 2'), /1行目/);
    assert.throws(() => python('x = 2\n未知の文'), /2行目/);
});

test('整形を2回行っても複合演算子、指数、文字列、コメント、実行結果を保つ', () => {
    require('../assets/js/modules/ui.js');
    window.converter = converter;
    const ui = new window.UIManager();
    const code = 'x=7\nx//=2\nx**=2\nprint(1e-3, x, " += #//") # 1e-3';
    const formatted = ui.formatPythonCode(code);
    assert.equal(run(formatted), '0.001 9  += #//\n');
    assert.equal(ui.formatPythonCode(formatted), formatted);
    assert.match(formatted, /# 1e-3/);
});

test('共通表記の「まで」を含めて自分で数え、Python の実行列と両方向で比較する', () => {
    const examples = [];
    const expected = [];
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
        for (const step of [-3, -2, -1, 1, 2, 3]) {
            const up = step > 0;
            const label = up ? '増やし' : '減らし';
            const loop = 'i を ' + a + ' から ' + b + ' まで ' + Math.abs(step) + ' ずつ' + label + 'ながら繰り返す:';
            const items = [];
            for (let i = a; up ? i <= b : i >= b; i += step) items.push(i);
            const converted = python(loop + '\n⎿ 表示する(i)');
            examples.push(converted + '\nprint("end")');
            const values = converter.rangeValues(converter.parseRange(converted.split('\n')[0]));
            assert.equal(values.count, BigInt(items.length));
            assert.equal(values.last, items.length ? BigInt(items.at(-1)) : null);
            expected.push(...items.map(String), 'end');
            const forward = exam('for i in range(' + [a,b,step].join(',') + '):\n    print(i)');
            const m = forward.match(/から (-?\d+) まで (\d+) ずつ(増やし|減らし)/);
            assert.ok(m);
            assert.equal(m[3],label);
            assert.equal(+m[2],Math.abs(step));
            const examItems = [];
            for (let i = a; up ? i <= +m[1] : i >= +m[1]; i += step) examItems.push(i);
            const original = [];
            for (let i = a; up ? i < b : i > b; i += step) original.push(i);
            assert.deepEqual(examItems,original);
            const pyValues = converter.rangeValues(converter.parseRange('for i in range(' + [a,b,step].join(',') + '):'));
            assert.equal(pyValues.count, BigInt(original.length));
            assert.equal(pyValues.last, original.length ? BigInt(original.at(-1)) : null);
        }
    }
    assert.deepEqual(run(examples.join('\n')).trim().split('\n'),expected);
});

test('各教材の原本・共通表記からの変換・往復を同じ入力で実行する', () => {
    require('../assets/js/modules/ui.js');
    window.converter = converter;
    const ui = new window.UIManager();
    const samples = require('../Sample/samples.json').samples;
    const cases = [];
    for (const {folder} of samples) {
        const read = file => fs.readFileSync('Sample/' + folder + '/' + file + '.md','utf8')
            .split('\x60\x60\x60')[1].split('\n').slice(1,-1).join('\n');
        const source = read('python');
        const common = read('common-test');
        const translated = python(common);
        const formatted = ui.formatPythonCode(source);
        const formattedCommon = ui.formatCommonTestCode(common);
        assert.equal(ui.formatPythonCode(formatted), formatted, folder);
        assert.equal(ui.formatCommonTestCode(formattedCommon), formattedCommon, folder);
        const converted = converter.convert(source, true, {complete: true});
        const lines = common.split('\n').flatMap((line, i) => line.trim() && !line.trim().startsWith('#') ? [i] : []);
        assert.deepEqual(converter.linePairs.map(pair => pair[1]), lines, folder);
        const files = [source, translated, python(converted), python(exam(translated)),
            formatted, python(formattedCommon), python(ui.formatCommonTestCode(exam(formatted)))];
        const inputs = {
            'linear-search': [[5],[8],[3],[7]], 'binary-search': [[3],[91],[11]],
            'basic-calculation': [[17,5],[2,0],[-7,3]], conditional: [[-1],[60],[70],[90],[101]],
            'decimal-to-binary': [[0],[13]], 'prime-check': [[1],[7],[9]],
            'function-basic': [[4,5]], 'euclidean-algorithm': [[36,24]], 'hello-world': [[0]]
        };
        for (const input of inputs[folder] || [[]]) cases.push({folder, files, input});
    }
    // Sample prompts differ by design. Compare printed output and consumed inputs separately.
    const driver = [
        'import contextlib,io,json,random,sys',
        'for case in json.load(sys.stdin):',
        '    results = []',
        '    for code in case["files"]:',
        '        random.seed(42)',
        '        remaining = list(map(str,case["input"]))',
        '        with contextlib.redirect_stdout(io.StringIO()) as stream:',
        '            exec(code, {"input":lambda *args: remaining.pop(0)})',
        '        assert not remaining, case["folder"]',
        '        results.append(stream.getvalue())',
        '    assert len(set(results)) == 1, (case["folder"], results)'
    ].join('\n');
    assert.equal(samples.length,20);
    execFileSync('python3',['-I','-c',driver],{input:JSON.stringify(cases),timeout:20000});
});

test('フローチャートで単独の break を分岐から繰り返しの外へつなぐ', () => {
    require('../assets/js/modules/flowchart.js');
    const graph = Object.create(window.FlowchartGenerator.prototype);
    graph.loopBackEdges = [];
    const result = graph.parseCodeStructure(['for i in range(5):','    if i == 2:', '        break','print(i)']);
    assert.match(result.mermaidCode, /break/);
    assert.match(result.mermaidCode, /N3 -->\|YES\| N4/);
    assert.match(result.mermaidCode, /N4 --> N6/);
    assert.doesNotMatch(result.mermaidCode, /N4 --> N5/);
});

test('原稿としての変換では未完成のブロック、代入と比較の混同、負の添字を止める', () => {
    for (const [source,toExam,line] of [
        ['x = 1\nif x > 0:',true,2],['x = 1\nもし x > 0 ならば:',false,2],
        ['x = 1\nもし x = 1 ならば:\n⎿ 表示する(1)',false,2],
        ['a = [1]\nprint(a[-1])',true,2],['A = [1]\n表示する(A[-1])',false,2],
        ['x = 1\nx = [3].pop()',true,2],['s = 1\nx = list(range(3))',true,2],
        ['n = 3\nprint(n); print(n + 1)',true,2],['x = 1\ny = 11 +',true,2],
        ['x = 1\nprint(1)\nimport random as r',true,3],
        ['a = [1]\nx = a[]',true,2],['x = 1\nもし x ならば:\n｜ 表示する(1)',false,3]
    ]) {
        assert.throws(() => converter.convert(source,toExam,{complete:true}),e => e.sourceLine === line,source);
    }
});

test('簡単なf文字列と配列の全要素の初期化は再変換しても同じ値', () => {
    const code = 'n = 7\nprint(f"得点は{n}点")';
    assert.equal(run(python(exam(code))), '得点は7点\n');
    const reset = 'Data = [2,3,1]\nDataのすべての値を0にする\n表示する(Data)';
    assert.equal(run(python(exam(python(reset)))), '[0, 0, 0]\n');
});

test('行対応は import、空行、コメントを飛ばし、生成された行番号に合わせる', () => {
    const source = '# test\nimport random\n\nx = random.randint(1, 6)\nprint(x)';
    const common = exam(source);
    assert.deepEqual(converter.linePairs, [[3,2],[4,3]]);
    python(common);
    assert.deepEqual(converter.linePairs, [[3,2],[4,3]]);
});

test('共通表記を整形しても負の始点・終点と制御範囲を保つ', () => {
    require('../assets/js/modules/ui.js');
    window.converter = converter;
    const ui = new window.UIManager();
    const source = 'i を -3 から -1 まで 2 ずつ増やしながら繰り返す:\n⎿ 表示する(i)';
    const formatted = ui.formatCommonTestCode(source);
    assert.equal(run(python(formatted)), '-3\n-1\n');
    assert.equal(formatted, source);
    assert.equal(ui.formatCommonTestCode(formatted),formatted);
});
