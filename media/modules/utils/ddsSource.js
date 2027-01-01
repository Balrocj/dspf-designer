// Reads and changes DDS source by its fixed columns. Everything that writes to the source uses
// this, so that a change touches only the lines and columns it is about.
//
// Columns (0-based): 5 form type, 6 comment or O for "or", 7-15 conditions, 16 name type,
// 18-27 name, 28 reference, 29-36 length/type/decimals, 37 usage, 38-40 row, 41-43 column,
// 44-79 keywords.
import { isFieldDefinitionLine } from './ddsLine.js';

const KEYWORD_START = 44;
const LINE_END = 80;
const POSITIONED_KEYWORDS = /^(?:DATE|TIME|USER|SYSNAME|MSGCON)$/;
// Keywords whose arguments are independent codes: DSPATR(HI UL) equals DSPATR(HI) DSPATR(UL).
const CODE_LIST_KEYWORDS = new Set(['DSPATR', 'CHECK']);

const withoutCr = (line) => line.endsWith('\r') ? line.slice(0, -1) : line;

function readPosition(line, hasName) {
    const area = line.substring(38, KEYWORD_START).padEnd(6);
    if (!area.trim()) {
        return null;
    }
    const rowText = area.substring(0, 3).trim();
    const colMatch = area.substring(3).match(/^ *(\+?) *(\d{1,3}) *$/);
    if (colMatch && /^\d{0,3}$/.test(rowText) && (rowText || colMatch[1]) && !/\d/.test(line[KEYWORD_START] || '')) {
        return {
            row: rowText ? parseInt(rowText, 10) : null,
            col: parseInt(colMatch[2], 10),
            isRelative: colMatch[1] === '+',
            isAligned: true,
            start: 38,
            end: KEYWORD_START
        };
    }

    // Not in the fixed columns, for example written by versions up to 2.9.0 one column too far right.
    const offset = hasName ? 28 : 18;
    const match = line.substring(offset).match(hasName
        ? /^([ A-Z0-9+]*?)(?<!\d)(\d{1,2}) +(\d{1,3})(?= *$|'| +[A-Z']|[A-Z]{2,})/i
        : /^( *)(\d{1,2}) +(\d{1,3})(?= *'| *[A-Z]{2,})/i);
    if (!match) {
        return null;
    }
    return {
        row: parseInt(match[2], 10),
        col: parseInt(match[3], 10),
        isRelative: false,
        isAligned: false,
        start: offset + match[1].length,
        end: offset + match[0].length
    };
}

// What a single line is, without looking at its neighbours.
export function readDdsLine(rawLine) {
    const line = withoutCr(rawLine);
    if (!line.trim() || line.trim() === 'A') {
        return { kind: 'blank', line };
    }
    if (line[5] !== 'A' || line[6] === '*') {
        return { kind: 'comment', line };
    }
    if (!line.substring(16, LINE_END).trim()) {
        return { kind: 'condition', line };
    }

    const nameArea = line.substring(18, 28);
    const isRecord = line[16] === 'R' && /^[A-Z@#$]/i.test(nameArea);
    const hasName = isRecord
        || (/^[A-Z@#$][A-Z0-9_@#$]* *$/i.test(nameArea) && (line[16] || ' ') !== ' ')
        || isFieldDefinitionLine(line)
        || (/^[A-Z_@#$][A-Z0-9_@#$]* *$/i.test(nameArea) && !line.substring(28, 38).trim());
    const position = isRecord ? null : readPosition(line, hasName);

    let keywordStart = position ? position.end : KEYWORD_START;
    if (!position && !hasName) {
        // Keywords that start left of their column.
        keywordStart = Math.min(KEYWORD_START, 18 + line.substring(18).search(/\S/));
    }
    return {
        kind: 'statement',
        line,
        isRecord,
        name: hasName ? nameArea.trim() : '',
        position,
        keywordStart,
        startsElement: isRecord || hasName || Boolean(position) || line[16] === 'H'
    };
}

// True if the line defines a record, a field or a constant, so that keywords after it belong to it.
export function startsDdsElement(line) {
    const info = readDdsLine(line);
    return info.kind === 'statement' && info.startsElement;
}

// Splits "'Text' COLOR(RED) DSPATR(HI UL)" into its parts.
function splitKeywords(text) {
    const keywords = [];
    let i = 0;
    const skipQuoted = (from) => {
        let j = from + 1;
        while (j < text.length) {
            if (text[j] === "'") {
                if (text[j + 1] !== "'") {
                    return j + 1;
                }
                j++;
            }
            j++;
        }
        return j;
    };

    while (i < text.length) {
        if (text[i] === ' ') {
            i++;
            continue;
        }
        const start = i;
        let name = '';
        if (text[i] === "'") {
            i = skipQuoted(i);
        } else {
            while (i < text.length && /[^\s('()]/.test(text[i])) {
                i++;
            }
            name = text.substring(start, i).toUpperCase();
            if (text[i] === '(') {
                let depth = 0;
                while (i < text.length) {
                    if (text[i] === "'") {
                        i = skipQuoted(i);
                        continue;
                    }
                    depth += text[i] === '(' ? 1 : (text[i] === ')' ? -1 : 0);
                    i++;
                    if (depth === 0) {
                        break;
                    }
                }
            } else if (i === start) {
                i++;
            }
        }
        keywords.push({ name, text: text.substring(start, i) });
    }
    return keywords;
}

// "10 N20" and "O 30" become "10 N20|30", however the source spreads them over lines.
function conditionKey(conditionTexts) {
    const groups = [];
    conditionTexts.forEach(text => {
        const indicators = text.substring(1).match(/N?\d{2}/gi) || [];
        if (indicators.length === 0) {
            return;
        }
        if (groups.length === 0 || text[0] === 'O') {
            groups.push([]);
        }
        groups[groups.length - 1].push(...indicators);
    });
    return groups.map(group => group.join(' ')).join('|');
}

// The elements between two lines. The first one has no main statement if the range does not
// start with an element (keywords on file level).
//
// element:   { name, isRecord, position, main, statements, start, end }
// statement: { index, conditionLines, lineIndexes, condition, text, keywords, keywordStart }
export function readDdsElements(lines, start = 0, end = lines.length) {
    const elements = [];
    let conditionLines = [];
    let statement = null;
    let continuation = '';

    const finish = () => {
        if (statement) {
            statement.keywords = splitKeywords(statement.text);
            statement = null;
        }
        continuation = '';
    };
    const append = (text) => {
        const trimmed = text.trimEnd();
        const sign = trimmed.match(/[+-]$/);
        continuation = sign ? sign[0] : '';
        statement.text += sign ? trimmed.slice(0, -1) : trimmed;
    };

    for (let i = start; i < end; i++) {
        const info = readDdsLine(lines[i]);
        if (info.kind === 'comment') {
            continue;
        }
        if (info.kind === 'blank') {
            finish();
            conditionLines = [];
            continue;
        }
        if (continuation && !(info.startsElement && info.position && info.position.isAligned) && !info.isRecord) {
            const from = Math.min(KEYWORD_START, Math.max(18, 6 + info.line.substring(6).search(/\S/)));
            const text = info.line.substring(from, LINE_END);
            statement.lineIndexes.push(i);
            append(continuation === '+' ? text.trimStart() : text);
            if (!continuation) {
                finish();
            }
            continue;
        }
        finish();
        if (info.kind === 'condition') {
            conditionLines.push(i);
            continue;
        }

        const lineEnd = LINE_END + Math.max(0, info.keywordStart - KEYWORD_START);
        statement = {
            index: i,
            conditionLines,
            lineIndexes: [i],
            condition: conditionKey([...conditionLines.map(index => lines[index]), info.line].map(line => line.substring(6, 16))),
            keywordStart: info.keywordStart,
            text: '',
            keywords: []
        };
        conditionLines = [];
        if (info.startsElement || elements.length === 0) {
            elements.push({
                name: info.name || '',
                isRecord: Boolean(info.isRecord),
                position: info.position,
                main: info.startsElement ? statement : null,
                statements: []
            });
        }
        elements[elements.length - 1].statements.push(statement);
        append(info.line.substring(info.keywordStart, lineEnd));
    }
    finish();

    elements.forEach(element => {
        const first = element.statements[0];
        const last = element.statements[element.statements.length - 1];
        element.start = first.conditionLines.length > 0 ? first.conditionLines[0] : first.index;
        element.end = last.lineIndexes[last.lineIndexes.length - 1];
        const keyword = element.main && element.position && element.main.keywords[0];
        element.kind = element.isRecord ? 'record'
            : element.name ? 'field'
                : !keyword ? 'other'
                    : keyword.text[0] === "'" ? 'constant'
                        : POSITIONED_KEYWORDS.test(keyword.name) ? 'keyword' : 'other';
    });
    return elements;
}

// Line range of a record: start is its R line, end the line after it.
export function findRecordRange(lines, recordName) {
    let start = -1;
    for (let i = 0; i < lines.length; i++) {
        const info = readDdsLine(lines[i]);
        if (info.kind !== 'statement') {
            continue;
        }
        const loose = info.isRecord ? null : info.line.match(/^.{0,5}A\s+R\s+([\w@#$]+)/);
        if (!info.isRecord && !loose) {
            continue;
        }
        if (start >= 0) {
            return { start, end: i };
        }
        const name = info.isRecord ? info.name : loose[1];
        if (name === recordName) {
            start = i;
        }
    }
    return start >= 0 ? { start, end: lines.length } : null;
}

// Characters that an element occupies on the screen, or null if the source does not tell.
export function getConstantLength(element) {
    const keyword = element.main && element.main.keywords[0];
    if (!keyword) {
        return null;
    }
    if (keyword.text[0] === "'") {
        return keyword.text.slice(1, -1).replace(/''/g, "'").length;
    }
    return getKeywordLength(keyword.name, keyword.text);
}

export function getKeywordLength(name, text = name) {
    switch (name) {
        case 'TIME': return 8;
        case 'USER': return 10;
        case 'SYSNAME': return 8;
        case 'MSGCON': {
            const length = text.match(/^MSGCON\(\s*(\d+)/i);
            return length ? parseInt(length[1], 10) : null;
        }
        default: return null;
    }
}

export function formatPosition(row, col) {
    return String(row).padStart(3) + String(col).padStart(3);
}

// Breaks keywords that do not fit into one line: after a blank with +, otherwise with -.
function layOut(head, text) {
    const width = LINE_END - KEYWORD_START;
    const result = [];
    let prefix = head;
    let rest = text;
    while (rest.length > width) {
        let quoted = false;
        let blank = -1;
        for (let i = 0; i < width - 1; i++) {
            if (rest[i] === "'") {
                quoted = !quoted;
            } else if (rest[i] === ' ' && !quoted) {
                blank = i;
            }
        }
        const length = blank > 0 ? blank + 1 : width - 1;
        result.push(prefix + rest.substring(0, length) + (blank > 0 ? '+' : '-'));
        rest = blank > 0 ? rest.substring(length).trimStart() : rest.substring(length);
        prefix = '     A'.padEnd(KEYWORD_START);
    }
    result.push((prefix + rest).trimEnd());
    return result;
}

// The keywords of an element, one entry per code for DSPATR and CHECK, without the text of a
// constant or the DATE, TIME, ... that is the element itself.
function readAtoms(element) {
    const atoms = [];
    element.statements.forEach(statement => {
        const isMain = statement === element.main;
        const condition = isMain ? '' : statement.condition;
        const isOwnText = isMain && (element.kind === 'constant' || element.kind === 'keyword');
        statement.keywords.forEach((keyword, index) => {
            if (isOwnText && index === 0) {
                return;
            }
            const codes = CODE_LIST_KEYWORDS.has(keyword.name)
                ? keyword.text.replace(/^[^(]*\(|\)$/g, '').split(/\s+/).filter(Boolean)
                : [null];
            codes.forEach(code => {
                const value = code === null ? keyword.text.replace(/\s+/g, ' ').replace(/\( | (?=\))/g, m => m.trim()) : `${keyword.name}(${code})`;
                atoms.push({ statement, keyword, name: keyword.name, code, condition, value, key: `${condition}:${value}` });
            });
        });
    });
    return atoms;
}

// Returns the lines of the element after a change.
//
// before/after: the element as the designer writes it for the field in the source and for the
// changed field. Only what differs between the two is changed; everything the designer does not
// know is in neither and stays as it is. rewriteDefinition writes name, type and usage in any case.
export function changeElement({ lines, element, position = null, before = null, after = null, rewriteDefinition = false }) {
    const main = element.main;
    const mainLine = withoutCr(lines[main.index]);
    const cr = lines[main.index].endsWith('\r') ? '\r' : '';
    const statementLines = new Map();
    const inserted = new Map(); // statement -> lines before / after it
    const insertionsFor = (statement) => {
        if (!inserted.has(statement)) {
            inserted.set(statement, { before: [], after: [] });
        }
        return inserted.get(statement);
    };

    let head = mainLine.substring(0, KEYWORD_START).padEnd(KEYWORD_START);
    if (element.position && !element.position.isAligned) {
        const { row, col, start } = element.position;
        const ownHead = mainLine.substring(0, start).trimEnd();
        head = (ownHead.length > 38 ? ownHead.substring(0, 38) : ownHead.padEnd(38)) + formatPosition(row, col);
    }
    if (position) {
        head = head.substring(0, 38) + formatPosition(position.row, position.col);
    }

    let conditionLines = main.conditionLines.map(index => withoutCr(lines[index]));
    let mainKeywords = main.keywords;

    if (before && after) {
        const oldHead = before.lines[before.element.main.index].padEnd(KEYWORD_START);
        const newHead = after.lines[after.element.main.index].padEnd(KEYWORD_START);

        if (before.element.main.condition !== after.element.main.condition) {
            conditionLines = after.element.main.conditionLines.map(index => after.lines[index]);
            head = `${head.substring(0, 6)}${newHead.substring(6, 16)}${head.substring(16)}`;
        }
        if (element.kind === 'field') {
            // Name, reference, length, type, decimals, usage
            [[18, 28], [28, 29], [29, 34], [34, 35], [35, 37], [37, 38]].forEach(([from, to]) => {
                if (rewriteDefinition || oldHead.substring(from, to) !== newHead.substring(from, to)) {
                    head = head.substring(0, from) + newHead.substring(from, to) + head.substring(to);
                }
            });
        }

        const oldText = before.element.main.keywords[0];
        const newText = after.element.main.keywords[0];
        if ((element.kind === 'constant' || element.kind === 'keyword') && oldText && newText && oldText.text !== newText.text) {
            mainKeywords = [{ ...newText }, ...main.keywords.slice(1)];
        }

        const sourceAtoms = readAtoms(element);
        const oldAtoms = readAtoms(before.element);
        const newAtoms = readAtoms(after.element);
        const oldKeys = new Set(oldAtoms.map(atom => atom.key));
        const newKeys = new Set(newAtoms.map(atom => atom.key));
        const dropped = new Set();
        const drop = (matches) => matches.forEach(atom => dropped.add(atom));

        oldAtoms.filter(atom => !newKeys.has(atom.key)).forEach(atom => {
            const exact = sourceAtoms.filter(source => source.key === atom.key);
            const keepsValue = atom.code !== null || atom.name === 'COLOR';
            drop(exact.length > 0 ? exact : sourceAtoms.filter(source => keepsValue
                ? source.value === atom.value
                : source.name === atom.name));
        });
        const addedAtoms = newAtoms.filter(atom => !oldKeys.has(atom.key)
            && !sourceAtoms.some(source => source.key === atom.key && !dropped.has(source)));
        // A keyword that the designer did not read is replaced, not specified twice.
        addedAtoms.filter(atom => atom.code === null).forEach(atom => {
            drop(sourceAtoms.filter(source => source.name === atom.name && source.condition === atom.condition
                && !newKeys.has(source.key)));
        });

        // Codes of the same new keyword stay together.
        const keepsMainKeywords = sourceAtoms.some(atom => atom.statement === main && !dropped.has(atom));
        const inlineKeywords = [];
        const additions = [];
        addedAtoms.forEach(atom => {
            const last = additions[additions.length - 1];
            if (last && last.keyword === atom.keyword) {
                last.codes.push(atom.code);
            } else {
                additions.push({ atom, keyword: atom.keyword, codes: [atom.code] });
            }
        });
        additions.forEach(({ atom, codes }) => {
            const text = atom.code === null ? atom.keyword.text : `${atom.name}(${codes.join(' ')})`;
            const isUnconditionedInline = atom.statement === after.element.main;
            const inlineText = [...inlineKeywords, { text }].map(keyword => keyword.text).join(' ');
            if (isUnconditionedInline && element.kind === 'field' && !keepsMainKeywords
                && inlineText.length <= LINE_END - KEYWORD_START) {
                inlineKeywords.push({ name: atom.name, text });
                return;
            }

            let newLines;
            const statement = atom.statement;
            if (isUnconditionedInline) {
                newLines = layOut('     A'.padEnd(KEYWORD_START), text);
            } else {
                const conditions = statement.conditionLines.map(index => after.lines[index]);
                const isWhole = statement.keywords.length === 1 && text === atom.keyword.text && statement.keywordStart === KEYWORD_START;
                newLines = [
                    ...conditions,
                    ...(isWhole
                        ? statement.lineIndexes.map(index => after.lines[index])
                        : layOut(after.lines[statement.index].substring(0, 16).padEnd(KEYWORD_START), text))
                ];
            }

            // Keep the order of keywords with the same name, it decides which COLOR wins.
            const isKept = (source) => !dropped.has(source);
            const index = newAtoms.indexOf(atom);
            const following = newAtoms.slice(index + 1)
                .filter(other => other.name === atom.name)
                .map(other => sourceAtoms.find(source => source.key === other.key && isKept(source)))
                .find(source => source && source.statement !== main);
            const replaced = sourceAtoms.find(source => source.name === atom.name && !isKept(source));
            const previous = sourceAtoms.filter(source => source.name === atom.name && isKept(source)).pop();
            if (following) {
                insertionsFor(following.statement).before.push(...newLines);
            } else if (replaced) {
                insertionsFor(replaced.statement).after.push(...newLines);
            } else {
                insertionsFor(previous ? previous.statement : element.statements[element.statements.length - 1]).after.push(...newLines);
            }
        });

        if (inlineKeywords.length > 0) {
            mainKeywords = [...mainKeywords, ...inlineKeywords];
        }

        // Statements that lost keywords
        element.statements.forEach(statement => {
            const own = [...dropped].filter(atom => atom.statement === statement);
            if (own.length === 0) {
                return;
            }
            const keepKeywords = (statement === main ? mainKeywords : statement.keywords).map(keyword => {
                const gone = own.filter(atom => atom.keyword === keyword);
                if (gone.length === 0) {
                    return keyword;
                }
                const codes = sourceAtoms.filter(atom => atom.keyword === keyword && !dropped.has(atom)).map(atom => atom.code);
                return codes.length > 0 ? { ...keyword, text: `${keyword.name}(${codes.join(' ')})` } : null;
            }).filter(Boolean);
            if (statement === main) {
                mainKeywords = keepKeywords;
            } else if (keepKeywords.length === 0) {
                statementLines.set(statement, []);
            } else {
                statementLines.set(statement, [
                    ...statement.conditionLines.map(index => withoutCr(lines[index])),
                    ...layOut(withoutCr(lines[statement.index]).substring(0, 16).padEnd(KEYWORD_START),
                        keepKeywords.map(keyword => keyword.text).join(' '))
                ]);
            }
        });
    }

    let mainLines;
    if (mainKeywords === main.keywords) {
        // Text and continuation lines exactly as they were
        mainLines = [
            head + mainLine.substring(main.keywordStart),
            ...main.lineIndexes.slice(1).map(index => withoutCr(lines[index]))
        ];
    } else {
        mainLines = layOut(head, mainKeywords.map(keyword => keyword.text).join(' '));
    }
    statementLines.set(main, [...conditionLines, ...mainLines]);

    // Put it together. Comments between the statements stay where they are.
    const owner = new Map();
    element.statements.forEach(statement => {
        [...statement.conditionLines, ...statement.lineIndexes].forEach(index => owner.set(index, statement));
    });
    const result = [];
    const add = (newLines) => newLines.forEach(line => result.push(line + cr));
    const written = new Set();
    for (let i = element.start; i <= element.end; i++) {
        const statement = owner.get(i);
        if (!statement) {
            result.push(lines[i]);
            continue;
        }
        const insertions = inserted.get(statement);
        if (!written.has(statement)) {
            written.add(statement);
            if (insertions) {
                add(insertions.before);
            }
            if (statementLines.has(statement)) {
                add(statementLines.get(statement));
            }
        }
        if (!statementLines.has(statement)) {
            result.push(lines[i]);
        }
        if (insertions && i === statement.lineIndexes[statement.lineIndexes.length - 1]) {
            add(insertions.after);
        }
    }
    return result;
}
