/**
 * Main Application Entry Point
 */

// Global instances
let converter;
let executor;
let flowchartGenerator;
let uiManager;

/**
 * Initialize the application
 */
window.addEventListener('load', async function() {
    try {
        // Initialize all modules
        console.log('Initializing modules...');
        converter = new Converter();
        console.log('Converter initialized:', converter);
        
        executor = new Executor();
        console.log('Executor initialized:', executor);
        
        flowchartGenerator = new FlowchartGenerator();
        console.log('FlowchartGenerator initialized:', flowchartGenerator);
        
        uiManager = new UIManager();
        console.log('UIManager initialized:', uiManager);
        
        // Initialize UI
        console.log('Setting up editors and event listeners...');
        uiManager.initializeEditors();
        uiManager.setupComparison();
        setupWorkspacePrint(uiManager);
        await uiManager.initializeSamples();
        uiManager.setupEventListeners();

        window.converter = converter;
        window.executor = executor;
        window.flowchartGenerator = flowchartGenerator;
        window.uiManager = uiManager;

        // URL restoration only needs the editors and flowchart; Pyodide loads on first execution.
        await uiManager.loadFromUrl();

        console.log('Application initialized successfully');
        console.log('Global variables verified:');
        console.log('- window.converter:', !!window.converter);
        console.log('- window.executor:', !!window.executor);
        console.log('- window.flowchartGenerator:', !!window.flowchartGenerator);
        console.log('- window.uiManager:', !!window.uiManager);
        
    } catch (error) {
        console.error('Failed to initialize application:', error);
        document.getElementById('output').textContent = 'アプリケーションの初期化に失敗しました: ' + error.message;
    }
});

/**
 * Global functions kept for simple integrations and backwards compatibility.
 */

function convertPythonToCommon() {
    return convertEditor(true);
}

function convertCommonToPython() {
    return convertEditor(false);
}

async function convertEditor(fromPython) {
    if (!uiManager || !converter) return;
    const source = fromPython ? uiManager.pythonEditor : uiManager.commonTestEditor;
    const target = fromPython ? uiManager.commonTestEditor : uiManager.pythonEditor;
    const status = document.getElementById('conversionStatus');
    const undo = document.getElementById('conversionUndo');
    const original = target.getValue();
    const code = source.getValue();
    let converted;
    try {
        if (!code.trim()) {
            throw new Error(fromPython ? 'Python を入力してください。' : '共通テスト表記を入力してください。');
        }
        converted = converter.convert(code, fromPython, {complete: true});
        if (!converter.linePairs.length) throw new Error('変換できる行がありません。');
    } catch (error) {
        uiManager.showProblem(source, error, '変換');
        return;
    }

    // The target cursor moves to the end on replacement. Keep the highlighted pair on a return trip.
    const side = fromPython ? 0 : 1;
    const sourceLine = uiManager.linePairs[uiManager.pairIndex]?.[side] ?? source.getCursor().line;
    const previousPair = uiManager.validDrafts;
    const wasLinked = uiManager.linePairs.length > 0;
    // A changed destination may contain independent work, even following a failed conversion.
    if (converted !== original && original.trim() && previousPair?.code[1 - side] !== original) {
        const destination = fromPython ? '共通表記' : 'Python';
        if (!window.confirm(destination + ' の原稿を変換結果で上書きしますか？ 変換後も次の編集までは元に戻せます。')) return;
    }
    if (converted !== original) {
        target.replaceRange(converted, {line: 0, ch: 0}, {line: target.lastLine(), ch: null}, 'convert');
    }
    const initial = converter.linePairs.findIndex(pair => pair[side] === sourceLine);
    uiManager.linkLines(converter.linePairs, initial);
    if (converted !== original && original.trim()) {
        undo.hidden = false;
        undo.onclick = () => {
            target.setValue(original);
            uiManager.validDrafts = previousPair;
            if (wasLinked) {
                uiManager.restorePair(previousPair);
            } else {
                status.textContent = '変換前の原稿に戻しました。左右は未変換です。';
            }
            target.focus();
        };
    }
    status.textContent = fromPython ? '共通表記に変換済み' : 'Python に変換済み';
    status.classList.toggle('visually-hidden', undo.hidden && !converter.notes.length);
    if (converter.notes.length) {
        status.textContent += '。' + converter.notes.map(note => note.line + '行目は' + note.text).join(' ');
    }
    const linkedRevision = uiManager.revision;
    if (flowchartGenerator) await flowchartGenerator.generateFlowchart(uiManager.getPythonCode());
    return linkedRevision;
}

// Execute code
async function runCode() {
    console.log('=== Run function called ===');
    const outputDiv = document.getElementById('output');
    outputDiv.textContent = '';
    
    console.log('executor exists:', !!executor);
    console.log('uiManager exists:', !!uiManager);
    
    if (!executor) {
        console.error('Executor not initialized');
        alert('Executor not initialized');
        return;
    }
    
    if (!uiManager) {
        console.error('UIManager not initialized');
        alert('UIManager not initialized');
        return;
    }
    
    const runButton = document.querySelector('.run-button');

    if (runButton) {
        runButton.disabled = true;
        runButton.textContent = '実行中';
    }

    let revision = uiManager.revision;
    try {
        if (uiManager.convertBeforeRun) {
            revision = await convertEditor(false);
            if (revision !== uiManager.revision) return;
        }
        uiManager.clearExecutionLine();
        const unlinked = !uiManager.linePairs.length && uiManager.getCommonTestCode().trim();
        document.querySelector('.bottom-right .panel-title').textContent = unlinked ? '実行結果（Python のみ）' : '実行結果';
        // Always run Python code using Pyodide
        const pythonCode = uiManager.getPythonCode();
        if (!pythonCode.trim()) {
            outputDiv.textContent = 'Python を入力するか、共通表記から「Python へ」で変換してください。';
            return;
        }
        await executor.runPythonCode(pythonCode, () => revision === uiManager.revision);
        if (revision !== uiManager.revision) uiManager.clearOutput();
        else {
            const text = document.createRange();
            text.selectNodeContents(outputDiv);
            const bounds = text.getBoundingClientRect();
            if (bounds.bottom > window.innerHeight || bounds.top < 0) {
                outputDiv.closest('.panel').scrollIntoView({block: 'nearest'});
            }
        }
    } catch (error) {
        if (revision !== uiManager.revision) return;
        console.error('Execution failed:', error);
        outputDiv.textContent = 'エラー: ' + error.message;
        alert('実行に失敗しました: ' + error.message);
    } finally {
        if (runButton) {
            runButton.disabled = false;
            uiManager.updateRunLabel();
        }
    }
}

// Make global functions available
window.convertPythonToCommon = convertPythonToCommon;
window.convertCommonToPython = convertCommonToPython;
window.runCode = runCode;
