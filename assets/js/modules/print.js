// CodeMirror only renders lines near the viewport. Build the paper copy from both documents.
function setupWorkspacePrint(ui) {
    const paper = document.createElement('section');
    paper.id = 'printWorkspace';
    document.body.prepend(paper);

    function add(parent, tag, text = '') {
        const element = document.createElement(tag);
        element.textContent = text;
        parent.appendChild(element);
        return element;
    }

    function listing(names, sources, pairs) {
        const table = add(paper, 'table');
        const heading = table.createTHead().insertRow();
        for (const name of names) add(heading, 'th', name);
        const body = table.createTBody();
        const lines = sources.map(s => s.split('\n'));
        const next = lines.map(() => 0);
        const row = limits => {
            const tr = body.insertRow();
            lines.forEach((source, side) => {
                const cell = tr.insertCell();
                if (next[side] >= limits[side]) return;
                const index = next[side]++;
                add(cell, 'span', String(index + 1));
                add(cell, 'code', source[index]);
            });
        };
        // Only verified pairs share a row. Keep intervening comments, imports and blank lines.
        for (const pair of pairs) {
            while (next.some((n, i) => n < pair[i])) row(pair);
            row(pair.map(n => n + 1));
        }
        const end = lines.map(source => source.length);
        while (next.some((n, i) => n < end[i])) row(end);
    }

    function reset() {
        paper.replaceChildren();
        document.body.classList.remove('print-chart', 'short-chart');
    }

    window.addEventListener('beforeprint', () => {
        reset();
        const names = ['Python', '共通テスト用プログラム表記'];
        const sources = [ui.getPythonCode(), ui.getCommonTestCode()];
        const sample = ui.samplesConfig?.samples.find(item => item.id === ui.currentSample);
        add(paper, 'h1', 'Dit-Lab　' + (sample?.title || names.join(' ⇄ ')));
        if (ui.linePairs.length) {
            listing(names, sources, ui.linePairs);
        } else {
            if (sources.every(Boolean)) add(paper, 'p', '編集中の原稿です。左右の対応は未確認です。');
            const problem = document.querySelector('#conversionStatus.conversion-error');
            if (problem) add(paper, 'p', problem.textContent);
            sources.forEach((source, i) => {
                if (source) listing([names[i]], [source], []);
            });
        }
        const output = document.getElementById('output').textContent;
        if (output) {
            add(paper, 'h2', document.querySelector('.bottom-right .panel-title').textContent);
            add(paper, 'pre', output);
        }
        const box = document.querySelector('#flowchart svg')?.viewBox.baseVal;
        if (!box || (!ui.linePairs.length && sources[1])) return;
        // Keep long diagrams legible via the full-resolution PNG instead of shrinking to a strip.
        if (box.width > 1150 || box.height > 1800) {
            add(paper, 'p', '大きなフローチャートは画面の「PNG」から保存できます。');
        } else {
            document.body.classList.add('print-chart');
            // Let the browser move the whole diagram if the remaining page is too short.
            if (box.height <= 720 && box.width <= 850) {
                document.body.classList.add('short-chart');
            }
        }
    });
    window.addEventListener('afterprint', reset);
}
