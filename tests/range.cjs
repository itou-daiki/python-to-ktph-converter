const {test} = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../assets/js/modules/converter.js');
const converter = new window.Converter();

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
