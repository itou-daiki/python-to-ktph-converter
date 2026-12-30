/**
 * Flowchart Generator using Mermaid.js
 */
class FlowchartGenerator {
    constructor() {
        this.renderVersion = 0;
        this.zoom = 1;
        this.minZoom = 0.5;
        this.maxZoom = 2.5;
        this.zoomStep = 0.1;
        this.renderedSvgElement = null;
        this.currentSvgMarkup = '';
        this.loopBackEdges = [];

        // Initialize mermaid with proper configuration
        if (typeof mermaid !== 'undefined') {
            mermaid.initialize({ 
                startOnLoad: false, // We'll manually render
                theme: 'default',
                securityLevel: 'loose',
                flowchart: {
                    useMaxWidth: false,  // Allow diagram to use natural width
                    htmlLabels: false,  // Use text labels to avoid HTML parsing issues
                    curve: 'linear',
                    padding: 14,
                    nodeSpacing: 32,
                    rankSpacing: 32
                },
                fontFamily: 'arial',
                themeCSS: '.edgeLabel text { paint-order: stroke; stroke: #f7f9fc; stroke-width: 4px; stroke-linejoin: round; }',
                themeVariables: {
                    primaryColor: '#2f73d4',
                    primaryTextColor: '#ffffff',
                    primaryBorderColor: '#2f73d4',
                    lineColor: '#2f73d4',
                    edgeLabelBackground: '#f7f9fc',
                    fontFamily: 'arial',
                    fontSize: '14px'
                },
                gantt: {
                    useMaxWidth: false
                }
            });
            console.log('Mermaid initialized');
        } else {
            console.error('Mermaid not loaded');
        }

        this.setupControls();
        this.updateControlState();
    }

    /**
     * Generate flowchart from Python code with Common Test style labels
     */
    async generateFlowchart(pythonCode) {
        if (!pythonCode || pythonCode.trim() === '') {
            console.log('No code to generate flowchart');
            this.clearFlowchart();
            return;
        }

        try {
            this.loopBackEdges = [];
            
            const result = this.parseCodeStructure(pythonCode.split('\n'));
            if (!result.firstNode) {
                this.clearFlowchart();
                return;
            }

            let mermaidCode = 'flowchart TD\n';
            
            mermaidCode += '    Start([開始]):::terminal\n';
            
            mermaidCode += result.mermaidCode;
            
            mermaidCode += '    End([終了]):::terminal\n';
            
            mermaidCode += '    Start --> ' + result.firstNode + '\n';

            // Connect last nodes to end
            if (result.lastNodes && result.lastNodes.length > 0) {
                mermaidCode += this.connectNodes(result.lastNodes, 'End');
            } else if (result.lastNode) {
                mermaidCode += this.connectNodes([result.lastNode], 'End');
            }

            mermaidCode += this.getFlowchartStyles();
            
            await this.renderFlowchart(mermaidCode);
        } catch (error) {
            this.clearFlowchart();
            document.getElementById('flowchart').textContent = '図を作成できません。' + error.message;
        }
    }

    /**
     * Parse code structure and generate proper branching flowchart
     */
    parseCodeStructure(sourceLines) {
        this.nodeLines = new Map();
        // Validate on the original line numbers, before skipping comments or slicing blocks.
        const converter = new window.Converter();
        const lines = sourceLines.map((raw, i) => converter.atLine(i + 1, () => {
            const {code, restore} = window.Converter.scan(raw);
            const text = code.trim();
            const range = converter.parseRange(text);
            return {
                line: restore(text),
                sourceLine: i,
                indentLevel: this.getIndentLevel(raw),
                rangeLoop: range && this.rangeLabels(range, restore)
            };
        })).filter(row => row.line && row.line !== 'import random');
        return this.parseBlock(lines, {value: 0});
    }

    parseBlock(lines, nodeCounter) {
        let mermaidCode = '';
        let i = 0;
        let firstNode = null;
        let currentLastNodes = []; // Track current ending nodes
        let breakNodes = [];
        let continueNodes = [];
        
        while (i < lines.length) {
            const {line, indentLevel, rangeLoop} = lines[i];
            // Bind the range header to its test, not to the synthetic initialisation.
            const id = 'N' + (nodeCounter.value + (rangeLoop ? 2 : 1));
            this.nodeLines.set(id, lines[i].sourceLine);
            
            if (line === 'break' || line === 'continue') {
                // A jump may be the only statement of a branch. Give it its own inbound edge.
                const jump = 'N' + (++nodeCounter.value);
                if (!firstNode) firstNode = jump;
                mermaidCode += '    ' + jump + '["' + line + '"]:::process\n';
                mermaidCode += this.connectNodes(currentLastNodes, jump);
                (line === 'break' ? breakNodes : continueNodes).push(jump);
                currentLastNodes = [];
                break;
            }

            if (/^(?:async\s+)?def\s+/.test(line)) {
                nodeCounter.value++;
                const definitionNode = 'N' + nodeCounter.value;
                const definitionLabel = this.escapeForMermaid(this.getFunctionDefinitionLabel(line));
                const functionBlockEnd = this.findBlockEnd(lines, i + 1, indentLevel);

                if (!firstNode) firstNode = definitionNode;
                mermaidCode += `    ${definitionNode}["${definitionLabel}"]:::process\n`;
                if (currentLastNodes.length > 0) {
                    mermaidCode += this.connectNodes(currentLastNodes, definitionNode);
                }

                currentLastNodes = [definitionNode];
                i = functionBlockEnd;
                continue;
            }

            nodeCounter.value++;
            const currentNode = 'N' + nodeCounter.value;
            
            if (!firstNode) firstNode = currentNode;

            // Convert Python code to Common Test style for display
            const nodeText = rangeLoop ? null : this.escapeForMermaid(this.getFlowchartNodeText(line));

            if (line.startsWith('if ')) {
                const ifResult = this.parseIfChain(lines, i, indentLevel, nodeCounter, currentNode, nodeText, currentLastNodes);
                mermaidCode += ifResult.mermaidCode;
                currentLastNodes = ifResult.lastNodes;
                breakNodes.push(...(ifResult.breakNodes || []));
                continueNodes.push(...(ifResult.continueNodes || []));
                i = ifResult.endIndex - 1;

            } else if (rangeLoop || line.startsWith('for ') || line.startsWith('while ')) {
                // Handle loops
                // Find loop body
                const loopBlockEnd = this.findBlockEnd(lines, i + 1, indentLevel);
                const loopLines = lines.slice(i + 1, loopBlockEnd);
                let loopBreakNodes = [];

                if (rangeLoop) {
                    const setupNode = currentNode;
                    nodeCounter.value++;
                    const conditionNode = 'N' + nodeCounter.value;

                    mermaidCode += `    ${setupNode}["${this.escapeForMermaid(rangeLoop.setupLabel)}"]:::process\n`;
                    const conditionLabel = this.wrapDecisionLabel(
                        this.escapeForMermaid(rangeLoop.conditionLabel)
                    );
                    mermaidCode += `    ${conditionNode}{"${conditionLabel}"}:::decision\n`;

                    if (currentLastNodes.length > 0) {
                        mermaidCode += this.connectNodes(currentLastNodes, setupNode);
                    }
                    mermaidCode += `    ${setupNode} --> ${conditionNode}\n`;

                    let repeatNodes = [];
                    if (loopLines.length > 0) {
                        const loopResult = this.parseBlock(loopLines, nodeCounter);
                        mermaidCode += loopResult.mermaidCode;
                        loopBreakNodes = loopResult.breakNodes || [];
                        if (loopResult.firstNode) {
                            mermaidCode += `    ${conditionNode} -->|YES（${rangeLoop.variable} に代入）| ${loopResult.firstNode}\n`;
                            repeatNodes = this.uniqueNodes([
                                ...this.getLastNodes(loopResult),
                                ...(loopResult.continueNodes || [])
                            ]);
                        }
                    }

                    if (repeatNodes.length) {
                        const updateNode = 'N' + (++nodeCounter.value);
                        mermaidCode += '    ' + updateNode + '["' + this.escapeForMermaid(rangeLoop.updateLabel) + '"]:::process\n';
                        mermaidCode += this.connectNodes(repeatNodes, updateNode);
                        this.loopBackEdges.push({from: updateNode, to: conditionNode});
                    }

                    currentLastNodes = [
                        this.createEdgeRef(conditionNode, 'NO'),
                        ...loopBreakNodes
                    ];
                } else {
                    mermaidCode += `    ${currentNode}{"${this.wrapDecisionLabel(nodeText)}"}:::decision\n`;

                    // Connect from previous nodes
                    if (currentLastNodes.length > 0) {
                        mermaidCode += this.connectNodes(currentLastNodes, currentNode);
                    }

                    if (loopLines.length > 0) {
                        const loopResult = this.parseBlock(loopLines, nodeCounter);
                        mermaidCode += loopResult.mermaidCode;
                        loopBreakNodes = loopResult.breakNodes || [];
                        if (loopResult.firstNode) {
                            mermaidCode += `    ${currentNode} -->|YES| ${loopResult.firstNode}\n`;
                            const repeatNodes = this.uniqueNodes([
                                ...this.getLastNodes(loopResult),
                                ...(loopResult.continueNodes || [])
                            ]);
                            const loopBackSource = this.mergeLoopBackNodes(repeatNodes, nodeCounter, (code) => {
                                mermaidCode += code;
                            });
                            if (loopBackSource) {
                                this.loopBackEdges.push({
                                    from: loopBackSource,
                                    to: currentNode
                                });
                            }
                        }
                    }

                    // Loop exits to next statement
                    currentLastNodes = [
                        this.createEdgeRef(currentNode, 'NO'),
                        ...loopBreakNodes
                    ];
                }
                i = loopBlockEnd - 1;

            } else {
                // Regular statement
                if (line.includes('print(') || line.includes('input(')) {
                    mermaidCode += `    ${currentNode}[["${nodeText}"]]:::io\n`;  // I/O shape
                } else {
                    mermaidCode += `    ${currentNode}["${nodeText}"]:::process\n`;  // Process shape
                }
                
                // Connect from previous nodes
                if (currentLastNodes.length > 0) {
                    mermaidCode += this.connectNodes(currentLastNodes, currentNode);
                }
                
                currentLastNodes = [currentNode];
            }

            i++;
        }

        return {
            mermaidCode: mermaidCode,
            firstNode: firstNode,
            lastNode: currentLastNodes.length > 0 ? currentLastNodes[0] : null,
            lastNodes: currentLastNodes, // Return all ending nodes
            breakNodes,
            continueNodes,
            nodeId: nodeCounter.value
        };
    }

    /**
     * Parse an if / elif / else chain as one branching structure.
     */
    parseIfChain(lines, startIndex, indentLevel, nodeCounter, firstNodeId, firstNodeText, previousNodes) {
        let mermaidCode = '';
        const branchEndNodes = [];
        const breakNodes = [];
        const continueNodes = [];
        const branches = this.collectIfBranches(lines, startIndex, indentLevel);
        let currentConditionNode = firstNodeId;

        for (let branchIndex = 0; branchIndex < branches.length; branchIndex++) {
            const branch = branches[branchIndex];
            const isFirstBranch = branchIndex === 0;

            if (branch.type !== 'else') {
                if (!isFirstBranch) {
                    nodeCounter.value++;
                    currentConditionNode = 'N' + nodeCounter.value;
                    this.nodeLines.set(currentConditionNode, lines[branch.index].sourceLine);
                }

                const rawText = isFirstBranch
                    ? firstNodeText
                    : this.escapeForMermaid(this.getFlowchartNodeText(lines[branch.index].line));
                mermaidCode += `    ${currentConditionNode}{"${this.wrapDecisionLabel(rawText)}"}:::decision\n`;

                if (isFirstBranch) {
                    mermaidCode += this.connectNodes(previousNodes, currentConditionNode);
                } else if (branch.previousConditionNode) {
                    mermaidCode += `    ${branch.previousConditionNode} -->|NO| ${currentConditionNode}\n`;
                }

                const bodyResult = this.parseBranchBody(lines, branch, nodeCounter);
                mermaidCode += bodyResult.mermaidCode;
                breakNodes.push(...(bodyResult.breakNodes || []));
                continueNodes.push(...(bodyResult.continueNodes || []));

                if (bodyResult.firstNode) {
                    mermaidCode += `    ${currentConditionNode} -->|YES| ${bodyResult.firstNode}\n`;
                    branchEndNodes.push(...bodyResult.lastNodes);
                } else {
                    branchEndNodes.push(this.createEdgeRef(currentConditionNode, 'YES'));
                }

                const nextBranch = branches[branchIndex + 1];
                if (!nextBranch) {
                    branchEndNodes.push(this.createEdgeRef(currentConditionNode, 'NO'));
                } else if (nextBranch.type !== 'else') {
                    nextBranch.previousConditionNode = currentConditionNode;
                } else {
                    nextBranch.previousConditionNode = currentConditionNode;
                }
            } else {
                const bodyResult = this.parseBranchBody(lines, branch, nodeCounter);
                mermaidCode += bodyResult.mermaidCode;
                breakNodes.push(...(bodyResult.breakNodes || []));
                continueNodes.push(...(bodyResult.continueNodes || []));

                if (bodyResult.firstNode) {
                    mermaidCode += `    ${branch.previousConditionNode} -->|NO| ${bodyResult.firstNode}\n`;
                    branchEndNodes.push(...bodyResult.lastNodes);
                } else {
                    branchEndNodes.push(this.createEdgeRef(branch.previousConditionNode, 'NO'));
                }
            }
        }

        const mergedLastNodes = this.mergeBranchEndNodes(branchEndNodes, nodeCounter, (code) => {
            mermaidCode += code;
        });

        return {
            mermaidCode,
            lastNodes: mergedLastNodes,
            breakNodes: this.uniqueNodes(breakNodes),
            continueNodes: this.uniqueNodes(continueNodes),
            endIndex: branches.length > 0 ? branches[branches.length - 1].bodyEnd : startIndex + 1
        };
    }

    /**
     * Collect all branches belonging to one if / elif / else chain.
     */
    collectIfBranches(lines, startIndex, indentLevel) {
        const branches = [];
        let index = startIndex;

        while (index < lines.length) {
            const {line, indentLevel: currentIndent} = lines[index];
            const isFirst = index === startIndex;
            const isElif = line.startsWith('elif ');
            const isElse = line === 'else:';

            if (currentIndent !== indentLevel || (!isFirst && !isElif && !isElse)) {
                break;
            }

            const nextBranchIndex = this.findNextIfBranch(lines, index + 1, indentLevel);
            const blockEnd = this.findBlockEnd(lines, index + 1, indentLevel);
            const bodyEnd = nextBranchIndex !== null && nextBranchIndex <= blockEnd ? nextBranchIndex : blockEnd;

            branches.push({
                type: isElse ? 'else' : (isElif ? 'elif' : 'if'),
                index,
                bodyStart: index + 1,
                bodyEnd
            });

            if (isElse || nextBranchIndex === null) {
                break;
            }

            index = nextBranchIndex;
        }

        return branches;
    }

    /**
     * Find the next elif or else at the same indentation level.
     */
    findNextIfBranch(lines, startIndex, indentLevel) {
        for (let i = startIndex; i < lines.length; i++) {
            const {line, indentLevel: currentIndent} = lines[i];
            if (currentIndent < indentLevel) {
                return null;
            }
            if (currentIndent === indentLevel) {
                if (line.startsWith('elif ') || line === 'else:') {
                    return i;
                }
                return null;
            }
        }

        return null;
    }

    /**
     * Parse the body of one branch and normalize its exit nodes.
     */
    parseBranchBody(lines, branch, nodeCounter) {
        const branchLines = lines.slice(branch.bodyStart, branch.bodyEnd);
        if (branchLines.length === 0) {
            return {
                mermaidCode: '',
                firstNode: null,
                lastNodes: [],
                breakNodes: [],
                continueNodes: []
            };
        }

        const result = this.parseBlock(branchLines, nodeCounter);
        return {
            mermaidCode: result.mermaidCode,
            firstNode: result.firstNode,
            lastNodes: this.getLastNodes(result),
            breakNodes: result.breakNodes || [],
            continueNodes: result.continueNodes || []
        };
    }

    /**
     * Connect a list of previous nodes to a target node.
     */
    connectNodes(fromNodes, toNode) {
        let mermaidCode = '';
        for (const fromNode of fromNodes) {
            const nodeId = this.getNodeId(fromNode);
            const edgeLabel = this.getEdgeLabel(fromNode);
            mermaidCode += edgeLabel
                ? `    ${nodeId} -->|${edgeLabel}| ${toNode}\n`
                : `    ${nodeId} --> ${toNode}\n`;
        }
        return mermaidCode;
    }

    mergeBranchEndNodes(endNodes, nodeCounter, appendMermaidCode) {
        const uniqueEndNodes = this.uniqueNodes(endNodes);
        if (uniqueEndNodes.length <= 1) {
            return uniqueEndNodes;
        }

        const junctionNode = this.createJunctionNode(nodeCounter);
        appendMermaidCode(`    ${junctionNode}[" "]:::junction\n`);
        appendMermaidCode(this.connectNodes(uniqueEndNodes, junctionNode));
        return [junctionNode];
    }

    mergeLoopBackNodes(fromNodes, nodeCounter, appendMermaidCode) {
        const uniqueFromNodes = this.uniqueNodes(fromNodes);
        if (uniqueFromNodes.length === 0) return null;
        if (uniqueFromNodes.length === 1) return this.getNodeId(uniqueFromNodes[0]);

        const junctionNode = this.createJunctionNode(nodeCounter);
        appendMermaidCode(`    ${junctionNode}[" "]:::junction\n`);
        appendMermaidCode(this.connectNodes(uniqueFromNodes, junctionNode));
        return junctionNode;
    }

    /**
     * Normalize parser results to an array of unique exit nodes.
     */
    getLastNodes(result) {
        if (result.lastNodes && result.lastNodes.length > 0) {
            return this.uniqueNodes(result.lastNodes);
        }
        return result.lastNode ? [result.lastNode] : [];
    }

    uniqueNodes(nodes) {
        const unique = new Map();
        nodes.filter(Boolean).forEach((node) => {
            const key = `${this.getNodeId(node)}:${this.getEdgeLabel(node)}`;
            if (!unique.has(key)) {
                unique.set(key, node);
            }
        });
        return Array.from(unique.values());
    }

    createJunctionNode(nodeCounter) {
        nodeCounter.value++;
        return `J${nodeCounter.value}`;
    }

    createEdgeRef(node, label = '') {
        return {node, label};
    }

    getNodeId(nodeRef) {
        return typeof nodeRef === 'string' ? nodeRef : nodeRef.node;
    }

    getEdgeLabel(nodeRef) {
        return typeof nodeRef === 'string' ? '' : (nodeRef.label || '');
    }

    getFlowchartStyles() {
        return [
            '    classDef terminal fill:#075bb8,stroke:#075bb8,color:#ffffff;',
            '    classDef process fill:#f5f8fc,stroke:#778fa8,color:#142944;',
            '    classDef decision fill:#fff2db,stroke:#ae4309,color:#762f09;',
            '    classDef io fill:#e8f2ff,stroke:#075bb8,color:#07468d;',
            '    classDef junction fill:transparent,stroke:transparent,color:transparent;'
        ].join('\n') + '\n';
    }

    getFunctionDefinitionLabel(pythonCode) {
        const match = pythonCode.match(/^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*:/);
        if (!match) return '関数を定義';

        return `関数 ${match[1]}(${match[2].trim()}) を定義`;
    }

    /**
     * Use compact labels for decision diamonds so branching nodes stay readable.
     */
    getFlowchartNodeText(pythonCode) {
        const converted = pythonCode.trim();

        if (this.isControlStatement(converted)) {
            return this.convertControlStatementToCompactLabel(converted);
        }

        return this.convertPythonToCommonTestStyle(converted);
    }

    isControlStatement(pythonCode) {
        return /^(if|elif|for|while)\b/.test(pythonCode);
    }

    convertControlStatementToCompactLabel(pythonCode) {
        const ifMatch = pythonCode.match(/^if\s+(.+)\s*:/);
        if (ifMatch) {
            return this.normalizeFlowchartLabel(ifMatch[1]);
        }

        const elifMatch = pythonCode.match(/^elif\s+(.+)\s*:/);
        if (elifMatch) {
            return this.normalizeFlowchartLabel(elifMatch[1]);
        }

        const whileMatch = pythonCode.match(/^while\s+(.+)\s*:/);
        if (whileMatch) {
            return this.normalizeFlowchartLabel(whileMatch[1]);
        }

        const forMatch = pythonCode.match(/^for\s+(\w+)\s+in\s+(.+)\s*:/);
        if (forMatch) {
            return this.normalizeFlowchartLabel(`${forMatch[1]} を ${forMatch[2]} から順に取り出す`);
        }

        return this.normalizeFlowchartLabel(pythonCode.replace(/:\s*$/, ''));
    }

    rangeLabels({variable, start, limit, step}, restore) {
        // Only the YES edge assigns to the loop variable. A failed test leaves it untouched.
        const increase = step > 0n;
        const candidate = variable + ' の候補';
        return {
            variable,
            setupLabel: candidate + ' = ' + restore(start),
            conditionLabel: candidate + (increase ? ' ≤ ' : ' ≥ ') + restore(limit),
            updateLabel: candidate + 'を ' + (increase ? step + ' 増やす' : -step + ' 減らす')
        };
    }

    normalizeFlowchartLabel(label) {
        return label.trim();
    }

    wrapDecisionLabel(label, maxLineLength = 18) {
        const normalized = this.normalizeFlowchartLabel(label);
        if (normalized.length <= maxLineLength) return normalized;

        const midpoint = normalized.length / 2;
        const logicalOperators = Array.from(normalized.matchAll(/\s+(and|or)\s+/g));
        if (logicalOperators.length > 0) {
            const bestOperator = logicalOperators.reduce((best, match) => (
                Math.abs(match.index - midpoint) < Math.abs(best.index - midpoint) ? match : best
            ));
            const left = normalized.slice(0, bestOperator.index).trim();
            const right = normalized.slice(bestOperator.index).trim();
            if (left && right) return `${left}<br/>${right}`;
        }

        const breakPositions = Array.from(normalized.matchAll(/\s+/g)).map((match) => match.index);
        if (breakPositions.length === 0) return normalized;

        const breakPosition = breakPositions.reduce((best, position) => (
            Math.abs(position - midpoint) < Math.abs(best - midpoint) ? position : best
        ));
        return `${normalized.slice(0, breakPosition).trim()}<br/>${normalized.slice(breakPosition).trim()}`;
    }

    /**
     * Get indentation level of a line
     */
    getIndentLevel(line) {
        const match = line.match(/^(\s*)/);
        return match ? match[1].length : 0;
    }

    /**
     * Find the end of a code block
     */
    findBlockEnd(lines, startIndex, parentIndentLevel) {
        for (let i = startIndex; i < lines.length; i++) {
            if (lines[i].indentLevel <= parentIndentLevel) {
                return i;
            }
        }
        return lines.length;
    }

    /**
     * Find corresponding else statement for an if
     */
    findElseStatement(lines, ifIndex, ifIndentLevel) {
        const blockEnd = this.findBlockEnd(lines, ifIndex + 1, ifIndentLevel);
        
        if (blockEnd < lines.length) {
            const {line: nextLine, indentLevel: nextIndentLevel} = lines[blockEnd];
            
            if (nextLine.startsWith('else:') && nextIndentLevel === ifIndentLevel) {
                return blockEnd;
            }
        }
        
        return null;
    }

    /**
     * Convert Python code to Common Test style notation for flowchart display
     */
    convertPythonToCommonTestStyle(pythonCode) {
        let converted = pythonCode.trim();
        
        // Keep a complete assignment, including subscripts and expressions around input.
        const {code, restore} = window.Converter.scan(converted);
        if (/^print\s*\(/.test(code)) {
            // Reuse the conversion of print separators, including sep="".
            try {
                return new window.Converter().pythonToCommonTest(converted);
            } catch {
                return converted;
            }
        }
        const text = code
            .replace(/\bint\s*\(\s*input\s*\([^()]*\)\s*\)/g, '【外部からの入力】')
            .replace(/\bfloat\s*\(\s*input\s*\([^()]*\)\s*\)/g, '【実数の入力】')
            .replace(/\binput\s*\([^()]*\)/g, '【文字列の入力】');
        return restore(text);
    }

    /**
     * Escape special characters for Mermaid while preserving Japanese text
     */
    escapeForMermaid(text) {
        // Encode literal characters for Mermaid separately from comparison operators.
        const {code, strings, restore} = window.Converter.scan(text);
        const label = code
            .replace(/<=/g, '≤')
            .replace(/>=/g, '≥')
            .replace(/!=/g, '≠')
            .replace(/</g, '＜')
            .replace(/>/g, '＞')
            .replace(/\s+/g, ' ')
            .trim();
        for (let i = 0; i < strings.length; i++) {
            // One glyph per character while Mermaid measures the label. Restore as SVG text only.
            strings[i] = strings[i].replace(/["#&<>\\ \uE100-\uE17F]/g, ch =>
                ch.charCodeAt(0) >= 0xE100 ? '\uE100' + ch : String.fromCharCode(0xE100 + ch.charCodeAt(0)));
        }
        return restore(label);
    }

    /**
     * Render the flowchart
     */
    async renderFlowchart(mermaidCode) {
        const flowchartDiv = document.getElementById('flowchart');
        const version = ++this.renderVersion;
        try {
            // Fix escaped newlines in the mermaid code
            mermaidCode = mermaidCode.replace(/\\n/g, '\n');
            
            
            if (typeof mermaid === 'undefined') {
                throw new Error('Mermaid library not loaded');
            }
            
            // Clear previous content
            flowchartDiv.innerHTML = '';
            this.renderedSvgElement = null;
            this.currentSvgMarkup = '';
            
            const viewport = document.createElement('div');
            viewport.className = 'flowchart-viewport';

            const canvas = document.createElement('div');
            canvas.className = 'flowchart-canvas';

            const diagramContainer = document.createElement('div');
            const diagramId = 'mermaid-diagram-' + version;
            diagramContainer.className = 'mermaid flowchart-diagram';

            canvas.appendChild(diagramContainer);
            viewport.appendChild(canvas);
            flowchartDiv.appendChild(viewport);

            const renderResult = await mermaid.render(diagramId, mermaidCode);
            if (version !== this.renderVersion) return;
            diagramContainer.innerHTML = renderResult.svg;
            if (typeof renderResult.bindFunctions === 'function') {
                renderResult.bindFunctions(diagramContainer);
            }

            this.currentSvgMarkup = renderResult.svg;
            this.renderedSvgElement = diagramContainer.querySelector('svg');
            for (const span of this.renderedSvgElement.querySelectorAll('tspan')) {
                if (!/[\uE100-\uE17F]/.test(span.textContent)) continue;
                span.textContent = span.textContent.replace(/\uE100(.)|[\uE101-\uE17F]/g,
                    (ch, escaped) => escaped || String.fromCharCode(ch.charCodeAt(0) - 0xE100));
                span.style.whiteSpace = 'pre';
            }
            this.drawLoopBackEdges();
            this.trimSvgViewBox();
            this.zoom = 1;
            this.applyZoom();
            this.centerFlowchartViewport();
            this.updateControlState();
            this.nodesByLine = new Map();
            for (const node of this.renderedSvgElement.querySelectorAll('.node')) {
                const id = node.id.match(/^(?:flowchart-)?(N\d+)(?:-|$)/)?.[1];
                const line = this.nodeLines.get(id);
                if (line !== undefined) this.nodesByLine.set(line, node);
            }
            const ui = window.uiManager;
            this.highlightLine(ui?.linePairs[ui.pairIndex]?.[0]);
            
            console.log('Flowchart rendered successfully');
        } catch (error) {
            if (version !== this.renderVersion) return;
            console.error('Error rendering flowchart:', error);
            flowchartDiv.innerHTML = '';
            this.renderedSvgElement = null;
            this.currentSvgMarkup = '';
            this.updateControlState();

            const errorContainer = document.createElement('div');
            errorContainer.className = 'flowchart-error';

            const title = document.createElement('p');
            title.className = 'flowchart-error-title';
            title.textContent = 'フローチャート生成エラー:';

            const message = document.createElement('p');
            message.className = 'flowchart-error-message';
            message.textContent = error.message;

            const hint = document.createElement('p');
            hint.className = 'flowchart-error-hint';
            hint.textContent = 'コードを確認してください';

            errorContainer.append(title, message, hint);
            flowchartDiv.appendChild(errorContainer);
        }
    }

    // Move only the diagram viewport. A control line such as "else" has no separate node.
    highlightLine(line) {
        const node = this.nodesByLine?.get(line);
        if (this.highlighted === node) return;
        this.highlighted?.classList.remove('paired-node');
        this.highlighted = node;
        if (!node) return;
        node.classList.add('paired-node');
        const frame = document.getElementById('flowchart');
        const box = frame.getBoundingClientRect();
        const target = node.getBoundingClientRect();
        if (target.top < box.top || target.bottom > box.bottom || target.top > box.top + frame.clientHeight / 2) {
            frame.scrollTop += target.top - box.top + target.height / 2 - Math.max(target.height / 2 + 16, 72);
        }
        if (target.left < box.left || target.right > box.right) {
            frame.scrollLeft += target.left - box.left + (target.width - frame.clientWidth) / 2;
        }
    }

    clearFlowchart() {
        this.nodesByLine = this.highlighted = null;
        this.renderVersion++;
        document.getElementById('flowchart').innerHTML = '';
        this.renderedSvgElement = null;
        this.currentSvgMarkup = '';
        this.zoom = 1;
        this.updateControlState();
    }

    setupControls() {
        this.zoomOutButton = document.querySelector('.flowchart-zoom-out-button');
        this.zoomResetButton = document.querySelector('.flowchart-zoom-reset-button');
        this.zoomInButton = document.querySelector('.flowchart-zoom-in-button');
        this.saveButton = document.querySelector('.flowchart-save-button');

        if (this.zoomOutButton) {
            this.zoomOutButton.addEventListener('click', () => this.zoomOut());
        }
        if (this.zoomResetButton) {
            this.zoomResetButton.addEventListener('click', () => this.resetZoom());
        }
        if (this.zoomInButton) {
            this.zoomInButton.addEventListener('click', () => this.zoomIn());
        }
        if (this.saveButton) {
            this.saveButton.addEventListener('click', () => this.saveAsPng());
        }
    }

    zoomIn() {
        this.setZoom(this.zoom + this.zoomStep);
    }

    zoomOut() {
        this.setZoom(this.zoom - this.zoomStep);
    }

    resetZoom() {
        this.setZoom(1);
    }

    setZoom(value) {
        const nextZoom = Math.min(this.maxZoom, Math.max(this.minZoom, value));
        this.zoom = Math.round(nextZoom * 100) / 100;
        this.applyZoom();
        this.updateControlState();
    }

    applyZoom() {
        const svg = this.getRenderedSvg();
        const canvas = document.querySelector('#flowchart .flowchart-canvas');
        if (!svg || !canvas) return;

        const size = this.getSvgNaturalSize(svg);
        svg.style.width = `${size.width}px`;
        svg.style.height = `${size.height}px`;
        svg.style.transform = `scale(${this.zoom})`;
        svg.style.transformOrigin = 'top left';
        canvas.style.width = `${Math.ceil(size.width * this.zoom)}px`;
        canvas.style.height = `${Math.ceil(size.height * this.zoom)}px`;
    }

    centerFlowchartViewport() {
        const flowchart = document.getElementById('flowchart');
        if (!flowchart) return;

        flowchart.scrollLeft = Math.max(0, (flowchart.scrollWidth - flowchart.clientWidth) / 2);
        flowchart.scrollTop = 0;
    }

    updateControlState() {
        const hasDiagram = Boolean(this.getRenderedSvg());
        const controls = [this.zoomOutButton, this.zoomResetButton, this.zoomInButton, this.saveButton];
        controls.forEach((button) => {
            if (button) button.disabled = !hasDiagram;
        });

        if (this.zoomOutButton) this.zoomOutButton.disabled = !hasDiagram || this.zoom <= this.minZoom;
        if (this.zoomInButton) this.zoomInButton.disabled = !hasDiagram || this.zoom >= this.maxZoom;
        if (this.zoomResetButton) {
            this.zoomResetButton.textContent = hasDiagram ? `${Math.round(this.zoom * 100)}%` : '100%';
        }
    }

    getRenderedSvg() {
        if (this.renderedSvgElement && this.renderedSvgElement.isConnected) {
            return this.renderedSvgElement;
        }
        this.renderedSvgElement = document.querySelector('#flowchart svg');
        return this.renderedSvgElement;
    }

    drawLoopBackEdges() {
        const svg = this.getRenderedSvg();
        if (!svg || !this.loopBackEdges.length) return;

        const existingGroup = svg.querySelector('.flowchart-loop-back-edges');
        if (existingGroup) existingGroup.remove();

        this.ensureLoopArrowMarker(svg);
        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        group.setAttribute('class', 'flowchart-loop-back-edges');
        const contentBox = this.getSvgContentBounds(svg);

        this.loopBackEdges.forEach((edge, index) => {
            const fromElement = this.getSvgNodeElement(svg, edge.from);
            const toElement = this.getSvgNodeElement(svg, edge.to);
            if (!fromElement || !toElement) return;

            const fromBox = this.getSvgNodeBounds(svg, fromElement);
            const toBox = this.getSvgNodeBounds(svg, toElement);
            if (!fromBox || !toBox) return;
            const gap = 44 + (index * 18);
            const startX = fromBox.x + (fromBox.width / 2);
            const startY = fromBox.y + fromBox.height;
            const endX = toBox.x;
            const endY = toBox.y + (toBox.height / 2);
            const sideX = (contentBox ? contentBox.x : Math.min(fromBox.x, toBox.x)) - gap;
            const lowerY = startY + 24;
            const d = [
                `M ${startX} ${startY}`,
                `L ${startX} ${lowerY}`,
                `L ${sideX} ${lowerY}`,
                `L ${sideX} ${endY}`,
                `L ${endX} ${endY}`
            ].join(' ');

            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('class', 'flowchart-loop-back-path');
            path.setAttribute('d', d);
            path.setAttribute('fill', 'none');
            path.setAttribute('stroke', '#2f73d4');
            path.setAttribute('stroke-width', '2');
            path.setAttribute('marker-end', 'url(#flowchart-loop-arrow)');
            group.appendChild(path);

            this.expandSvgViewBox(svg, sideX - 8, lowerY + 8);
        });

        const firstNode = svg.querySelector('.node');
        if (firstNode && firstNode.parentNode) {
            firstNode.parentNode.insertBefore(group, firstNode);
        } else {
            svg.appendChild(group);
        }
    }

    getSvgContentBounds(svg) {
        const nodes = Array.from(svg.querySelectorAll('.node:not(.junction)'))
            .map((node) => this.getSvgNodeBounds(svg, node))
            .filter(Boolean);
        if (nodes.length === 0) return null;

        const minX = Math.min(...nodes.map((node) => node.x));
        const minY = Math.min(...nodes.map((node) => node.y));
        const maxX = Math.max(...nodes.map((node) => node.x + node.width));
        const maxY = Math.max(...nodes.map((node) => node.y + node.height));

        return {
            x: minX,
            y: minY,
            width: maxX - minX,
            height: maxY - minY
        };
    }

    getSvgNodeBounds(svg, element) {
        if (!svg || !element || typeof element.getBBox !== 'function') return null;

        const box = element.getBBox();
        // Paths are siblings of the nodes. Remove the viewport translation and scale,
        // including viewBox changes made for an earlier (inner) loop.
        const nodeMatrix = element.getCTM();
        const parentMatrix = element.parentNode.getCTM();
        if (!nodeMatrix || !parentMatrix) return box;
        const matrix = parentMatrix.inverse().multiply(nodeMatrix);

        const corners = [
            this.transformSvgPoint(svg, matrix, box.x, box.y),
            this.transformSvgPoint(svg, matrix, box.x + box.width, box.y),
            this.transformSvgPoint(svg, matrix, box.x, box.y + box.height),
            this.transformSvgPoint(svg, matrix, box.x + box.width, box.y + box.height)
        ].filter(Boolean);
        if (corners.length === 0) return box;

        const xValues = corners.map((point) => point.x);
        const yValues = corners.map((point) => point.y);
        const minX = Math.min(...xValues);
        const maxX = Math.max(...xValues);
        const minY = Math.min(...yValues);
        const maxY = Math.max(...yValues);

        return {
            x: minX,
            y: minY,
            width: maxX - minX,
            height: maxY - minY
        };
    }

    transformSvgPoint(svg, matrix, x, y) {
        const point = svg.createSVGPoint();
        point.x = x;
        point.y = y;
        return point.matrixTransform(matrix);
    }

    getSvgNodeElement(svg, nodeId) {
        const escapedId = typeof CSS !== 'undefined' && CSS.escape
            ? CSS.escape(nodeId)
            : nodeId.replace(/[^A-Za-z0-9_-]/g, '\\$&');
        return svg.querySelector(`#${escapedId}`)
            || Array.from(svg.querySelectorAll('.node')).find((node) => (
                node.id === nodeId || node.id.startsWith(`flowchart-${nodeId}-`)
            ));
    }

    ensureLoopArrowMarker(svg) {
        let defs = svg.querySelector('defs');
        if (!defs) {
            defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
            svg.insertBefore(defs, svg.firstChild);
        }

        if (svg.querySelector('#flowchart-loop-arrow')) return;

        const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
        marker.setAttribute('id', 'flowchart-loop-arrow');
        marker.setAttribute('viewBox', '0 0 10 10');
        marker.setAttribute('refX', '9');
        marker.setAttribute('refY', '5');
        marker.setAttribute('markerWidth', '7');
        marker.setAttribute('markerHeight', '7');
        marker.setAttribute('orient', 'auto-start-reverse');

        const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        arrow.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
        arrow.setAttribute('fill', '#2f73d4');
        marker.appendChild(arrow);
        defs.appendChild(marker);
    }

    expandSvgViewBox(svg, minX, maxY) {
        const viewBox = svg.viewBox && svg.viewBox.baseVal;
        if (!viewBox || !viewBox.width || !viewBox.height) return;

        const currentMinX = viewBox.x;
        const currentMinY = viewBox.y;
        const currentMaxX = viewBox.x + viewBox.width;
        const currentMaxY = viewBox.y + viewBox.height;
        const nextMinX = Math.min(currentMinX, minX);
        const nextMaxY = Math.max(currentMaxY, maxY);

        if (nextMinX !== currentMinX || nextMaxY !== currentMaxY) {
            const nextWidth = currentMaxX - nextMinX;
            const nextHeight = nextMaxY - currentMinY;
            svg.setAttribute('viewBox', `${nextMinX} ${currentMinY} ${nextWidth} ${nextHeight}`);
        }
    }

    trimSvgViewBox() {
        const svg = this.getRenderedSvg();
        if (!svg || typeof svg.getBBox !== 'function') return;

        try {
            const box = svg.getBBox();
            if (!box.width || !box.height) return;

            const padding = 16;
            svg.setAttribute(
                'viewBox',
                `${box.x - padding} ${box.y - padding} ${box.width + (padding * 2)} ${box.height + (padding * 2)}`
            );
        } catch (_) {
            // Some browsers can fail getBBox while fonts are settling; the original viewBox is still usable.
        }
    }

    getSvgNaturalSize(svg) {
        const viewBox = svg.viewBox && svg.viewBox.baseVal;
        if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
            return {width: viewBox.width, height: viewBox.height};
        }

        const width = parseFloat(svg.getAttribute('width')) || svg.getBoundingClientRect().width || 800;
        const height = parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height || 600;
        return {width, height};
    }

    async saveAsPng() {
        const svg = this.getRenderedSvg();
        if (!svg) {
            this.flashButton(this.saveButton, 'なし');
            return;
        }

        try {
            const size = this.getSvgNaturalSize(svg);
            const clonedSvg = svg.cloneNode(true);
            clonedSvg.removeAttribute('style');
            clonedSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
            clonedSvg.setAttribute('width', String(size.width));
            clonedSvg.setAttribute('height', String(size.height));

            const svgText = new XMLSerializer().serializeToString(clonedSvg);
            const svgBlob = new Blob([svgText], {type: 'image/svg+xml;charset=utf-8'});
            const url = URL.createObjectURL(svgBlob);
            const image = new Image();

            await new Promise((resolve, reject) => {
                image.onload = resolve;
                image.onerror = reject;
                image.src = url;
            });

            const exportScale = 2;
            const canvas = document.createElement('canvas');
            canvas.width = Math.ceil(size.width * exportScale);
            canvas.height = Math.ceil(size.height * exportScale);
            const context = canvas.getContext('2d');
            context.fillStyle = '#f7f9fc';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, 0, 0, canvas.width, canvas.height);

            URL.revokeObjectURL(url);

            const pngBlob = await new Promise((resolve) => {
                canvas.toBlob(resolve, 'image/png');
            });
            if (!pngBlob) throw new Error('PNG画像を作成できませんでした');

            this.downloadBlob(pngBlob, this.createDownloadFileName());
            this.flashButton(this.saveButton, '保存済');
        } catch (error) {
            console.error('Failed to save flowchart image:', error);
            this.flashButton(this.saveButton, '失敗');
        }
    }

    downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    createDownloadFileName() {
        const timestamp = new Date()
            .toISOString()
            .replace(/[:.]/g, '-')
            .replace('T', '_')
            .replace('Z', '');
        return `flowchart_${timestamp}.png`;
    }

    flashButton(button, text) {
        if (!button) return;
        const originalText = button.textContent;
        button.textContent = text;
        setTimeout(() => {
            button.textContent = originalText;
            this.updateControlState();
        }, 1200);
    }
}

// Export for use in other modules
window.FlowchartGenerator = FlowchartGenerator;
