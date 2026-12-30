/**
 * Python execution engine backed by Pyodide.
 */
class Executor {
    constructor() {
        this.pyodide = null;
        this.initializingPyodide = false;
    }

    async initPyodide() {
        if (!this.pyodide && !this.initializingPyodide) {
            this.initializingPyodide = true;
            document.getElementById('loadingOverlay').style.display = 'flex';
            try {
                this.pyodide = await loadPyodide();
                console.log('Pyodide loaded successfully');
            } catch (error) {
                console.error('Failed to load Pyodide:', error);
                throw error;
            } finally {
                document.getElementById('loadingOverlay').style.display = 'none';
                this.initializingPyodide = false;
            }
        } else if (this.initializingPyodide) {
            while (this.initializingPyodide) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
        }

        return this.pyodide;
    }

    async runPythonCode(pythonCode, isCurrent = () => true) {
        const outputDiv = document.getElementById('output');
        outputDiv.textContent = '';
        delete outputDiv.dataset.state;

        if (!this.pyodide) {
            await this.initPyodide();
        }
        if (!isCurrent()) return;

        const capturedOutput = [];
        this.pyodide.globals.set('capturedOutput', capturedOutput);
        const globals = this.pyodide.runPython('dict(__name__="__main__")');

        try {
            this.pyodide.runPython(`
import builtins
import js

if not hasattr(builtins, '_ORIGINAL_PRINT'):
    builtins._ORIGINAL_PRINT = builtins.print
if not hasattr(builtins, '_ORIGINAL_INPUT'):
    builtins._ORIGINAL_INPUT = builtins.input

builtins.print = builtins._ORIGINAL_PRINT
builtins.input = builtins._ORIGINAL_INPUT
captured_output = capturedOutput

def custom_print(*args, sep=' ', end='\\n', file=None, flush=False):
    text = sep.join(str(arg) for arg in args) + end
    captured_output.append(text)

def custom_input(prompt=''):
    if prompt:
        captured_output.append(prompt)
    value = js.window.prompt(prompt if prompt else '入力してください:')
    if value is None:
        raise EOFError("DitLabInputCancelled")
    captured_output.append(str(value) + ' ← 入力\\n')
    return value

builtins.print = custom_print
builtins.input = custom_input
            `);

            const result = await this.pyodide.runPythonAsync(pythonCode, {globals});
            if (this.pyodide.isPyProxy(result)) result.destroy();
            if (!isCurrent()) return;
            this.renderCapturedOutput(capturedOutput.join(''), outputDiv);
            outputDiv.scrollTop = outputDiv.scrollHeight;
        } catch (error) {
            if (!isCurrent()) return;
            const trace = error.message.trim();
            const line = [...trace.matchAll(/File "<exec>", line (\d+)/g)].at(-1)?.[1];
            const detail = trace.split('\n').at(-1);
            if (detail === 'EOFError: DitLabInputCancelled') {
                this.renderCapturedOutput(capturedOutput.join('') + '入力をキャンセルしたため、実行を中止しました。', outputDiv);
                return;
            }
            outputDiv.dataset.state = 'error';
            const hints = {
                ValueError: '入力した値と、整数・実数などの型を確認してください。',
                ZeroDivisionError: '割る数が 0 になっています。',
                IndexError: '先頭の添字は 0、最後は要素数 − 1 です。',
                NameError: '変数名と、使う前に値を代入したかを確認してください。',
                SyntaxError: 'かっこやコロン、記号を確認してください。',
                IndentationError: '字下げを確認してください。'
            };
            const hint = hints[detail.split(':')[0]];
            const location = line ? 'Python ' + line + '行目' : 'Python実行エラー';
            this.renderCapturedOutput(capturedOutput.join('') + [location, hint, detail].filter(Boolean).join('\n'), outputDiv);
            if (line) window.uiManager?.showExecutionLine(Number(line) - 1);
        } finally {
            globals.destroy();
            this.restorePythonBuiltins();
        }
    }

    renderCapturedOutput(output, outputDiv) {
        if (!output) {
            outputDiv.textContent = '実行完了（出力なし）';
            return;
        }

        const marker = '← 入力';
        const parts = output.split(marker);
        outputDiv.replaceChildren();

        parts.forEach((part, index) => {
            outputDiv.appendChild(document.createTextNode(part));
            if (index < parts.length - 1) {
                const markerElement = document.createElement('span');
                markerElement.className = 'execution-input-marker';
                markerElement.textContent = marker;
                outputDiv.appendChild(markerElement);
            }
        });
    }

    restorePythonBuiltins() {
        if (!this.pyodide) return;

        try {
            this.pyodide.runPython(`
if hasattr(builtins, '_ORIGINAL_PRINT'):
    builtins.print = builtins._ORIGINAL_PRINT
if hasattr(builtins, '_ORIGINAL_INPUT'):
    builtins.input = builtins._ORIGINAL_INPUT
if 'captured_output' in globals():
    del captured_output
if 'custom_print' in globals():
    del custom_print
if 'custom_input' in globals():
    del custom_input
            `);
        } catch (error) {
            console.warn('Failed to restore Python built-ins:', error);
        }
    }
}

window.Executor = Executor;
