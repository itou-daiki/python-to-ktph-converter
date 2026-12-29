/** Line-oriented classroom subset. Protect quoted text before recognizing syntax. */
class Converter {
    static scan(line, common = false) {
        const strings = [];
        let code = '';
        let i = 0;
        while (i < line.length && line[i] !== '#' && !(common && line[i] === '＃')) {
            const quote = line[i];
            if (quote !== '"' && quote !== "'") {
                if (quote === '\uE000') throw new Error('特殊文字を取り除いてください。');
                code += line[i++];
                continue;
            }
            if (line.startsWith(quote.repeat(3), i)) {
                throw new Error('三重引用符には未対応です。文字列を1行にしてください。');
            }
            const start = i++;
            while (i < line.length && line[i] !== quote) {
                if (line[i] === '\\') i++;
                i++;
            }
            if (i >= line.length) throw new Error('文字列の引用符を閉じてください。');
            strings.push(line.slice(start, ++i));
            code += '\uE000' + (strings.length - 1) + '\uE001';
        }
        if (common) {
            // Fold only code characters. NFKC over a whole line would change the data being printed.
            if (/[＂＇“”‘’]/.test(code)) throw new Error('文字列は半角の " または \' で囲んでください。');
            const symbols = {'≠': '!=', '≥': '>=', '≧': '>=', '≤': '<=', '≦': '<=', '−': '-', '　': ' '};
            code = code.replace(/[！-～]/g, ch => /[｜％]/.test(ch) ? ch : String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
                .replace(/[≠≥≧≤≦−　]/g, ch => symbols[ch]);
        }
        const restore = text => text.replace(/\uE000(\d+)\uE001/g, (_, n) => strings[n]);
        return {code, comment: line.slice(i).replace(/^＃/, '#'), restore, strings};
    }

    // Split at one nesting level only. Quoted text has already been set aside.
    split(text, separator = ',') {
        const parts = [];
        let start = 0;
        let depth = 0;
        for (let i = 0; i < text.length; i++) {
            if ('(['.includes(text[i])) depth++;
            if (')]'.includes(text[i])) depth--;
            if (!depth && text[i] === separator) {
                parts.push(text.slice(start, i).trim());
                start = i + 1;
            }
        }
        parts.push(text.slice(start).trim());
        return parts;
    }

    // A comma separates dimensions only inside a subscript, never in a list or call.
    subscripts(text, toExam) {
        const stack = [];
        let result = '';
        let lastWasIndex = false;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            const parent = stack.at(-1);
            if (ch === '(' || ch === '[') {
                const index = ch === '[' && /[\w\])]\s*$/.test(result) && !/\b(?:return|in|not|and|or)\s+$/.test(result);
                if (index && /^\s*(?:\]|-\s*\d)/.test(text.slice(i + 1))) {
                    throw new Error('添字を確認してください。末尾は要素数から 1 を引いて指定できます。');
                }
                if (toExam && index && result.trimEnd().endsWith(']') && lastWasIndex) {
                    result = result.trimEnd().slice(0, -1) + ', ';
                } else {
                    result += ch;
                }
                stack.push({ch, index});
            } else if (ch === ')' || ch === ']') {
                if (stack.pop()?.ch !== (ch === ')' ? '(' : '[')) {
                    throw new Error('かっこの対応を確認してください。');
                }
                lastWasIndex = parent.index;
                result += ch;
            } else if (parent?.index && ch === ',') {
                if (toExam || /^\s*(?:[\],]|-\s*\d)/.test(text.slice(i + 1))) {
                    throw new Error('添字を確認してください。Python の二次元配列は a[i][j] と書きます。');
                }
                result += '][';
                while (/\s/.test(text[i + 1])) i++;
            } else if (parent?.index && ch === ':') {
                throw new Error('スライスには未対応です。添字を1つずつ指定してください。');
            } else {
                result += ch;
            }
        }
        if (stack.length) throw new Error('かっこを同じ行で閉じてください。');
        return result;
    }

    pythonToCommonTest(code) {
        return this.convert(code, true);
    }

    commonTestToPython(code) {
        return this.convert(code, false);
    }

    atLine(number, action) {
        try {
            return action();
        } catch (error) {
            const problem = new Error(number + '行目　' + error.message);
            problem.sourceLine = number;
            throw problem;
        }
    }

    convert(source, toExam, {complete = false} = {}) {
        const rows = source.split(/\r?\n/).map((line, i) => this.atLine(i + 1, () => {
            const row = Converter.scan(line, !toExam);
            const body = toExam ? row.code : row.code.replace(/^\s*\(\s*\d+\s*\)\s*/, '');
            const prefix = body.match(toExam ? /^[ \t]*/ : /^[｜⎿│└\s]*/)[0];
            if (toExam && /[^\x00-\x7F\uE000\uE001]/.test(body)) {
                throw new Error('Python の名前や記号は半角で書いてください。全角の表記は共通表記側から変換できます。');
            }
            row.code = body.slice(prefix.length).trim();
            row.number = i + 1;
            row.symbols = prefix.replace(/\s/g, '').replace(/│/g, '｜').replace(/└/g, '⎿');
            row.indent = toExam ? prefix.replace(/\t/g, '        ').length : row.symbols.length;
            if (!row.code && row.comment) {
                row.comment = (row.symbols ? '    '.repeat(row.indent) : prefix) + row.comment;
            }
            return row;
        }));
        const statements = rows.filter(row => row.code);
        this.collectNames(statements, toExam);
        this.needsRandom = false;
        this.notes = [];
        const result = [];
        const pairs = [];
        let position = 0;
        const levels = [0];
        const headers = [];
        for (const row of rows) {
            if (!row.code) {
                result.push(row.comment);
                continue;
            }
            const previous = statements[position - 1];
            const next = statements[++position];
            this.atLine(row.number, () => {
                const prefix = this.blockPrefix(row, previous, next, levels, toExam);
                if (toExam && row.code === 'import random') {
                    if (row.indent) throw new Error('import random は先頭に置いてください。');
                    if (row.comment) result.push(row.comment);
                    return;
                }
                const code = this.checkStatement(row.code, toExam);
                const renamed = code.replace(/\b[A-Za-z_]\w*/g, word => this.names.get(word) ?? word);
                const output = toExam ? this.toExam(renamed, row) : this.toPython(renamed, row);
                const py = toExam ? renamed : output;
                row.header = py.endsWith(':');
                if (row.header && !next && complete) throw new Error('次の行に、この段で行う処理を書いてください。');
                this.checkContext(py, headers, levels.length - 1);
                pairs.push([row.number - 1, result.length]);
                result.push(prefix + row.restore(output) + (row.comment ? '  ' + row.comment : ''));
            });
        }
        if (!toExam && this.needsRandom) result.unshift('import random');
        this.linePairs = pairs.map(([src, dst]) => toExam ? [src, dst] : [dst + Number(this.needsRandom), src]);
        return result.join('\n');
    }

    blockPrefix(row, previous, next, levels, toExam) {
        if (row.indent > levels.at(-1)) {
            if (!previous?.header || (!toExam && row.indent !== levels.at(-1) + 1)) {
                throw new Error(toExam ? '字下げが深すぎます。' : '行頭の ｜ と ⎿ の数を確認してください。');
            }
            levels.push(row.indent);
        } else if (previous?.header) {
            throw new Error(toExam ? '処理を1段字下げしてください。' : '処理の先頭に ｜ または ⎿ を付けてください。');
        }
        while (levels.at(-1) > row.indent) levels.pop();
        if (levels.at(-1) !== row.indent) throw new Error('字下げを前の段にそろえてください。');
        // elif and else continue their own branch even when the inner loop has ended.
        const branch = /^(?:elif\b|else\s*:|そうでなくもし|そうでなければ)/.test(next?.code || '');
        let symbols = '';
        for (let n = 1; n < levels.length; n++) {
            const closes = !next || (next.indent < levels[n] && !(branch && next.indent === levels[n - 1]));
            symbols += closes ? '⎿' : '｜';
        }
        const prefix = symbols.replace(/./g, '$& ');
        if (!toExam && row.symbols !== symbols) {
            throw new Error('制御範囲の記号を確認してください。この行の先頭は「' + prefix.trim() + '」です。');
        }
        return toExam ? prefix : '    '.repeat(levels.length - 1);
    }

    checkContext(py, headers, depth) {
        if (/^(?:else\s*:|elif\b)/.test(py) && !/^(?:if|elif)\b/.test(headers[depth] || '')) {
            throw new Error('同じ段の「もし」に続けて書いてください。');
        }
        headers.length = depth;
        headers.push(py);
        if (/^(break|continue)$/.test(py) && !headers.some(h => /^(for|while)\b/.test(h))) {
            throw new Error('繰り返しの中に書いてください。');
        }
        if (/^return\b/.test(py) && !headers.some(h => /^def\b/.test(h))) {
            throw new Error('関数の中に書いてください。');
        }
        if (/^(?:if|elif|while)\b/.test(py)) {
            if (/===|!==|&&|\|\||(?:\b(?:and|or|not)|[=<>!+\-*/%])\s*(?:\)|:)/.test(py)) {
                throw new Error('条件式を確認してください。比較には == や !=、条件の組み合わせには and、or、not を使います。');
            }
            if (/(^|[^<>=!])=(?!=)/.test(py)) {
                throw new Error('等しいかを比べるときは == を使ってください。');
            }
        }
    }

    checkStatement(code, toExam) {
        if (/[=+\-*/%÷％<>]\s*$/.test(code)) throw new Error('式の続きを確認してください。');
        if (/\b(?:enumerate|zip|map|filter|list|dict|set|tuple|sorted|reversed)\s*\(/.test(code)) {
            throw new Error('この関数には未対応です。配列と添字を使った繰り返しで書いてください。');
        }
        if (toExam && code.includes(';') && this.split(code, ';').some(s => !/^\w+\s*=(?!=)/.test(s))) {
            throw new Error('複数の処理を別の行に分けてください。');
        }
        if (toExam && /^(\w+)\[:\]\s*=\s*\[-?\d+\]\s*\*\s*len\(\1\)$/.test(code)) return code;
        return this.subscripts(code, toExam);
    }

    collectNames(rows, toExam) {
        this.names = new Map();
        const words = new Set();
        for (const row of rows) {
            for (const word of row.code.match(/\b[A-Za-z_]\w*/g) || []) words.add(word);
        }
        for (const row of rows) {
            const match = row.code.match(/^([A-Za-z_]\w*)\s*=\s*\[/);
            if (!match) continue;
            const name = match[1];
            const renamed = (toExam ? name[0].toUpperCase() : name[0].toLowerCase()) + name.slice(1);
            if (name !== renamed && words.has(renamed)) {
                this.atLine(row.number, () => { throw new Error(name + ' と ' + renamed + ' が同じ名前になります。片方を変更してください。'); });
            }
            this.names.set(name, renamed);
        }
    }

    shiftBound(value, delta) {
        if (/^[+-]?\d+$/.test(value)) return String(BigInt(value) + delta);
        if (/\b(?:or|and|not|if|else)\b|[<>|&^]/.test(value)) {
            throw new Error('終点の式は先に計算し、変数に入れてください。');
        }
        const inverse = delta > 0n ? /^(.+?)\s*-\s*1$/ : /^(.+?)\s*\+\s*1$/;
        const match = value.match(inverse);
        if (match && /[\w)\]]$/.test(match[1]) && !/\d[eE]$/.test(match[1])) return match[1];
        return value + (delta > 0n ? '+1' : '-1');
    }

    display(text, toExam, row) {
        const simple = toExam && text.match(/^f\uE000(\d+)\uE001$/);
        if (simple) {
            const literal = row.strings[Number(simple[1])];
            const fragments = literal.slice(1, -1).split(/(\{[A-Za-z_]\w*\})/);
            if (fragments.some((part, i) => i % 2 === 0 && /[{}\\]/.test(part))) {
                throw new Error('f文字列の書式指定には未対応です。値と文字列を分けてください。');
            }
            const values = fragments.map((part, i) => {
                if (i % 2 === 0) return part && literal[0] + part + literal[0];
                const name = part.slice(1, -1);
                return this.names.get(name) ?? name;
            });
            return '表示する(' + values.filter(Boolean).join(', ') + ')';
        }
        const args = this.split(text);
        if (args.at(-1) === '') args.pop();
        let joiner = ', " ", ';
        if (toExam && /^sep\s*=/.test(args.at(-1))) {
            const separator = row.restore(args.at(-1)).match(/^sep\s*=\s*(""|'')$/);
            if (separator) {
                args.pop();
                joiner = ', ';
            }
        }
        if (args.some(arg => !arg || /^(?:\*|\w+\s*=(?!=))/.test(arg))) {
            throw new Error('表示する値をカンマで区切ってください。出力オプションには未対応です。');
        }
        // Python inserts a space by default. The exam's comma concatenates.
        if (toExam) return '表示する(' + args.map(arg => this.examExpression(arg, row)).join(joiner) + ')';
        return 'print(' + args.map(arg => this.pythonExpression(arg, row)).join(', ') + (args.length > 1 ? ', sep=""' : '') + ')';
    }

    examExpression(text, row) {
        if (/\b(?:lambda|yield|await|for|if|else|in|is)\b|:=|[{}@]|(?:\w|\])\s*\.(?!\d)(?!random\b|randint\b)[a-zA-Z_]|\\|\b\w+\uE000/.test(text)) {
            throw new Error('この式には未対応です。計算や条件分岐を別の行に分けてください。');
        }
        const input = (kind, prompt) => {
            this.notes.push({line: row.number, text: kind + 'として入力します。'});
            const label = kind === '整数' ? '外部からの入力' : kind + 'の入力';
            return '【' + label + '】' + (prompt ? '(' + prompt + ')' : '');
        };
        const result = text
            .replace(/\b(int|float|str)\s*\(\s*input\s*\(\s*(\uE000\d+\uE001)?\s*\)\s*\)/g,
                (_, cast, prompt) => input({int: '整数', float: '実数', str: '文字列'}[cast], prompt))
            .replace(/\binput\s*\(\s*(\uE000\d+\uE001)?\s*\)/g, (_, prompt) => input('文字列', prompt))
            .replace(/\b(len|int|str|float)\s*\(/g, (_, name) => ({len: '要素数', int: '整数', str: '文字列', float: '実数'}[name]) + '(')
            .replace(/\brandom\.randint\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/g, '乱数($1,$2)')
            .replace(/\brandom\.random\(\s*\)/g, '乱数()')
            .replace(/\/\//g, '÷').replace(/%/g, '％');
        if (/\binput\s*\(|\brandom\./.test(result)) throw new Error('入力の案内は引用符で囲み、乱数の範囲には整数を書いてください。');
        return result;
    }

    pythonExpression(text, row) {
        const result = text
            .replace(/【(外部から|文字列|実数)の入力】(?:\s*\(\s*(\uE000\d+\uE001)\s*\))?/g,
                (_, type, prompt) => {
                    const call = 'input(' + (prompt || '') + ')';
                    const kind = type === '外部から' ? '整数' : type;
                    this.notes.push({line: row.number, text: kind + 'として入力します。'});
                    if (kind === '文字列') return call;
                    return (kind === '整数' ? 'int' : 'float') + '(' + call + ')';
                })
            .replace(/(要素数|整数|文字列|実数)\s*\(/g, (_, name) => ({要素数: 'len', 整数: 'int', 文字列: 'str', 実数: 'float'}[name]) + '(')
            .replace(/乱数\(\s*(-?\d+\s*,\s*-?\d+)?\s*\)/g, (_, bounds) => {
                this.needsRandom = true;
                return bounds ? 'random.randint(' + bounds.replace(/\s*,\s*/, ', ') + ')' : 'random.random()';
            })
            .replace(/÷/g, '//').replace(/％/g, '%');
        if (/[^\x00-\x7F\uE000\uE001\s]/.test(result) || /[{}@]|:=/.test(result)) {
            throw new Error('未対応の表記です。記号や関数名を対応表で確認してください。');
        }
        return result;
    }

    checkRangeBound(value) {
        // An extra comma in a common-test bound would become another range argument.
        const literal = value.replace(/^[+-]\s*/, '');
        const leadingZero = /^0\d*[1-9]\d*$/.test(literal);
        const float = /^(?:\d+\.\d*|\.\d+)(?:e[+-]?\d+)?$|^\d+e[+-]?\d+$/i.test(literal);
        const string = /^\uE000\d+\uE001$/.test(literal);
        if (leadingZero || float || string || this.split(value).length !== 1) {
            throw new Error('始点と終点にはそれぞれ整数を1つ指定してください。');
        }
    }

    // Input is one comment-free statement with strings masked by scan().
    parseRange(code) {
        const match = code.match(/^for\s+(\w+)\s+in\s+range\s*\((.*)\)\s*:$/);
        if (!match) return null;
        const args = this.split(match[2]);
        if (args.at(-1) === '') args.pop();
        if (!args.length || args.length > 3 || args.includes('')) throw new Error('range の引数を1〜3個にしてください。');
        const [start, stop, stride = '1'] = args.length === 1 ? ['0', args[0]] : args;
        if (!/^[+-]?[1-9]\d*$/.test(stride)) {
            throw new Error('刻み幅には 0 以外の整数を直接書いてください。');
        }
        this.checkRangeBound(start);
        this.checkRangeBound(stop);
        const step = BigInt(stride);
        const limit = this.shiftBound(stop, step > 0n ? -1n : 1n);
        return {variable: match[1], start, stop, step, limit};
    }

    // Count values supplied by range, independently of exits such as break or return.
    rangeValues({start, stop, step}) {
        if (![start, stop].every(value => /^[+-]?\d+$/.test(value))) return null;
        const first = BigInt(start);
        const distance = step > 0n ? BigInt(stop) - first : first - BigInt(stop);
        if (distance <= 0n) return {count: 0n, last: null, preview: []};
        const count = (distance - 1n) / (step > 0n ? step : -step) + 1n;
        const last = first + (count - 1n) * step;
        const preview = count > 5n ? [first, first + step, '…', last]
            : Array.from({length: Number(count)}, (_, i) => first + BigInt(i) * step);
        return {count, last, preview};
    }

    toExam(code, row) {
        const expression = text => this.examExpression(text, row);
        let m;
        if ((m = code.match(/^(\w+)\[:\]\s*=\s*\[(-?\d+)\]\s*\*\s*len\(\1\)$/))) {
            return m[1] + 'のすべての値を' + m[2] + 'にする';
        }
        const range = this.parseRange(code);
        if (range) {
            const {variable, start, limit, step} = range;
            const change = step > 0n ? '増やし' : '減らし';
            return variable + ' を ' + expression(start) + ' から ' + expression(limit) + ' まで ' +
                (step > 0n ? step : -step) + ' ずつ' + change + 'ながら繰り返す:';
        }
        if ((m = code.match(/^for\s+(\w+)\s+in\s+(\w+)\s*:$/))) return m[2] + 'の各要素' + m[1] + 'について繰り返す:';
        if (/^for\b/.test(code)) throw new Error('for は range(終点) または配列名を使い、末尾に : を付けてください。');
        if ((m = code.match(/^(if|elif|while)\s+(.+?)\s*:$/))) {
            const condition = expression(m[2]);
            if (m[1] === 'while') return condition + ' の間繰り返す:';
            return (m[1] === 'if' ? 'もし ' : 'そうでなくもし ') + condition + ' ならば:';
        }
        if (/^else\s*:$/.test(code)) return 'そうでなければ:';
        if ((m = code.match(/^def\s+(\w+)\s*\(([\w,\s]*)\)\s*:$/))) return '関数 ' + m[1] + '(' + m[2] + '):';
        if (/^return\b/.test(code)) return code === 'return' ? 'を返す' : expression(code.slice(6).trim()) + ' を返す';
        if ((m = code.match(/^print\s*\((.*)\)$/))) return this.display(m[1], true, row);
        if ((m = code.match(/^(\w+)\.append\((.+)\)$/))) return m[1] + '配列に要素を追加する(' + expression(m[2]) + ')';
        if ((m = code.match(/^(\w+(?:\s*,\s*\w+)+)\s*=\s*(.+)$/))) {
            const names = this.split(m[1]);
            const values = this.split(m[2]);
            if (names.length !== values.length || values.some((v, i) => !v || names.slice(0, i).some(name => new RegExp('\\b' + name + '\\b').test(v)))) {
                throw new Error('同時代入で値が変わるおそれがあります。一時変数を使ってください。');
            }
            return names.map((name, i) => name + ' = ' + expression(values[i])).join(', ');
        }
        if (/^(?:if|elif|else|while|def|try|except|finally|class|with|async|from|import|match|case|raise|del|assert|global|nonlocal|pass|print)\b|:/.test(code)) {
            throw new Error('未対応の文か、末尾の : に誤りがあります。1行に1つの処理を書いてください。');
        }
        return this.statements(code, true, expression);
    }

    toPython(code, row) {
        const expression = text => this.pythonExpression(text, row);
        let m;
        if ((m = code.match(/^表示する\s*\((.*)\)$/))) return this.display(m[1], false, row);
        if ((m = code.match(/^(もし|そうでなくもし)\s*(.+?)\s*ならば\s*:$/))) {
            return (m[1] === 'もし' ? 'if ' : 'elif ') + expression(m[2]) + ':';
        }
        if (/^そうでなければ\s*:$/.test(code)) return 'else:';
        if ((m = code.match(/^(.+?)\s*の間繰り返す\s*:$/))) return 'while ' + expression(m[1]) + ':';
        if ((m = code.match(/^(\w+)の各要素(\w+)について繰り返す\s*:$/))) return 'for ' + m[2] + ' in ' + m[1] + ':';
        if ((m = code.match(/^(\w+)\s*を\s*(.+?)\s*から\s*(.+?)\s*まで\s*(.+?)\s*ずつ(増やし|減らし)ながら繰り返す\s*:$/))) {
            const [, variable, first, last, stride, direction] = m;
            if (!/^[1-9]\d*$/.test(stride)) throw new Error('刻み幅には正の整数を直接書いてください。');
            this.checkRangeBound(first);
            this.checkRangeBound(last);
            const up = direction === '増やし';
            const step = up ? BigInt(stride) : -BigInt(stride);
            const start = expression(first);
            const stop = this.shiftBound(expression(last), up ? 1n : -1n);
            // Simplifying "x-1" to "x" may expose a non-integer literal.
            this.checkRangeBound(stop);
            const args = step !== 1n ? [start, stop, step] : start === '0' && /^len\(.+\)$/.test(stop) ? [stop] : [start, stop];
            return 'for ' + variable + ' in range(' + args.join(', ') + '):';
        }
        if ((m = code.match(/^関数\s+(\w+)\s*\(([\w,\s]*)\)\s*:$/))) return 'def ' + m[1] + '(' + m[2] + '):';
        if (code.endsWith('を返す')) return ('return ' + expression(code.slice(0, -3).trim())).trim();
        if ((m = code.match(/^(\w+)配列に要素を追加する\((.+)\)$/))) return m[1] + '.append(' + expression(m[2]) + ')';
        if ((m = code.match(/^(\w+)のすべての値を(-?\d+)にする$/))) {
            if (![...this.names.values()].includes(m[1])) throw new Error('先に配列を作り、要素数を決めてください。');
            return m[1] + '[:] = [' + m[2] + '] * len(' + m[1] + ')';
        }
        return this.statements(code, false, expression);
    }

    statements(code, toExam, expression) {
        if (/^(break|continue)$/.test(code)) return code;
        const parts = this.split(code, toExam ? ';' : ',');
        return parts.map(part => {
            if (!/^[A-Za-z_]\w*(?:\s*\[.+\])*\s*(?:(?:[+\-*/%]|\/\/|\*\*|÷|％)?=(?!=)\s*.+|\(.*\))$/.test(part)
                || (toExam && this.split(part).length > 1)) {
                throw new Error('未対応の文です。代入、表示、条件分岐、繰り返しの書き方を確認してください。');
            }
            return expression(part);
        }).join(toExam ? ', ' : '; ');
    }
}

window.Converter = Converter;
