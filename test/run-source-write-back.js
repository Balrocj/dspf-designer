// Moving, changing, deleting and inserting must only touch the lines and columns they are about.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

function createHarness() {
    const code = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'dspfDesigner.bundle.js'), 'utf8');
    const sandbox = {
        module: { exports: {} },
        console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
        window: { addEventListener() {} },
        document: {
            addEventListener() {},
            head: { appendChild() {} },
            createElement: () => ({ style: {} }),
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => []
        },
        acquireVsCodeApi: () => ({ postMessage() {} }),
        setTimeout: () => 0,
        clearTimeout() {},
        requestAnimationFrame() {}
    };
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);
    return sandbox.window.__TESTS;
}

const tests = createHarness();

// Builds a line from its columns, so that the samples cannot be misaligned.
function dds({ or = false, cond = '', type = '', name = '', spec = '', usage = '', row = '', col = '', kw = '' }) {
    return ('     A' + (or ? 'O' : ' ') + cond.padEnd(9) + type.padEnd(2) + name.padEnd(10) + spec.padEnd(9) + usage.padEnd(1)
        + String(row).padStart(3) + String(col).padStart(3) + kw).trimEnd();
}
const record = (name, kw = '') => dds({ type: 'R', name, kw });
const text = (row, col, value, more = {}) => dds({ row, col, kw: `'${value}'`, ...more });
const field = (name, length, row, col, more = {}) => dds({ name, spec: ' ' + `${length}A`.padStart(6), usage: 'O', row, col, ...more });

function load(lines, recordName = 'PANEL') {
    const source = lines.join('\n');
    tests.setCurrentRecord(recordName);
    tests.setCurrentDocument(source);
    tests.parseFileMetadata(source);
    tests.parseDspfFields(source);
    return tests.getFields().filter(f => !f.isBackgroundRecord);
}
const at = (fields, row, col) => fields.find(f => f.row === row && f.col === col);
const result = () => tests.getCurrentDocument().split('\n');
const same = (expected) => assert.strictEqual(tests.getCurrentDocument(), expected.join('\n'));
const move = (f, row, col) => tests.updateFieldInDds({ ...f, row, col }, { ...f });
const edit = (f, changes) => tests.updateFieldInDds({ ...f, ...changes }, { ...f, attributes: { ...f.attributes } });

const cases = {
    'DATE stays in its columns and keeps its edit word'() {
        const source = [record('PANEL'), dds({ row: 4, col: 18, kw: 'DATE' }), dds({ kw: "EDTWRD('  .  .  ')" })];
        move(at(load(source), 4, 18), 4, 19);
        same([source[0], dds({ row: 4, col: 19, kw: 'DATE' }), source[2]]);

        edit(at(load(source), 4, 18), { colors: ['RED'], color: 'RED' });
        same([...source, dds({ kw: 'COLOR(RED)' })]);
    },

    'DATE that was written one column too far right is put back'() {
        const source = [record('PANEL'), '     A'.padEnd(40) + ' 4 18DATE'];
        move(at(load(source), 4, 18), 4, 19);
        same([source[0], dds({ row: 4, col: 19, kw: 'DATE' })]);
    },

    'Conditioned record keywords before the first text are kept'() {
        const source = [
            record('PANEL', 'SFLCTL(ROWS)'),
            dds({ cond: '  40', kw: 'SFLDSP' }),
            dds({ cond: ' N41', kw: 'SFLNXTCHG' }),
            text(1, 5, 'Heading')
        ];
        move(at(load(source), 1, 5), 1, 6);
        same([...source.slice(0, 3), text(1, 6, 'Heading')]);
        tests.removeFieldFromDds(at(load(source), 1, 5));
        same(source.slice(0, 3));
    },

    'Condition lines and comments before a field are neither lost nor doubled'() {
        const source = [
            record('PANEL'),
            field('FIRST', 5, 3, 2),
            '     A* SECOND at 4 2 is shown for 10 or 20',
            dds({ cond: '  10' }),
            field('SECOND', 5, 4, 2, { or: true, cond: ' 20' }),
            '     A* a comment about THIRD',
            field('THIRD', 5, 5, 2)
        ];
        move(at(load(source), 4, 2), 4, 9);
        same([...source.slice(0, 4), field('SECOND', 5, 4, 9, { or: true, cond: ' 20' }), ...source.slice(5)]);
        tests.removeFieldFromDds(at(load(source), 4, 2));
        same([...source.slice(0, 3), ...source.slice(5)]);
    },

    'Of two texts at the same position only the chosen one changes'() {
        const source = [
            record('PANEL'),
            `     A*${text(6, 2, 'Second').substring(7)}`,
            text(6, 2, 'First', { cond: '  50' }),
            text(6, 2, 'Second', { cond: ' N50' })
        ];
        const second = () => load(source).find(f => f.value === 'Second');
        move(second(), 7, 2);
        same([...source.slice(0, 3), text(7, 2, 'Second', { cond: ' N50' })]);
        edit(second(), { value: 'Other' });
        same([...source.slice(0, 3), text(6, 2, 'Other', { cond: ' N50' })]);
        tests.removeFieldFromDds(second());
        same(source.slice(0, 3));
    },

    'MSGCON is an element of its own'() {
        const source = [
            record('PANEL'),
            text(3, 2, 'Name'),
            dds({ row: 3, col: 20, kw: 'MSGCON(10 MSG0001 MSGS)' }),
            dds({ kw: 'COLOR(RED)' })
        ];
        const fields = load(source);
        assert.strictEqual(fields.length, 1);
        assert.strictEqual(fields[0].color, null);
        tests.removeFieldFromDds(fields[0]);
        same([source[0], ...source.slice(2)]);
    },

    'OR conditions of attributes and colors keep all groups'() {
        const source = [
            record('PANEL'),
            field('NAME', 5, 3, 2),
            dds({ cond: '  40' }),
            dds({ or: true, cond: ' 41', kw: 'DSPATR(PC RI)' }),
            dds({ cond: '  42' }),
            dds({ or: true, cond: 'N43', kw: 'COLOR(RED)' })
        ];
        const name = at(load(source), 3, 2);
        assert.strictEqual(name.attributeIndicators.cursorPosition.groups.length, 2);
        assert.strictEqual(name.colorIndicators.RED.groups.length, 2);
        edit(name, { attributes: { cursorPosition: true } });
        same([...source.slice(0, 3), dds({ or: true, cond: ' 41', kw: 'DSPATR(PC)' }), ...source.slice(4)]);
    },

    'Keywords the designer does not know stay when a property changes'() {
        const source = [
            record('PANEL'),
            field('NAME', 5, 3, 2, { kw: 'DUP(65)' }),
            dds({ cond: '  60', kw: 'OVRATR' }),
            dds({ kw: 'CHECK(AB ME)' }),
            dds({ kw: 'DSPATR(&FLAG)' }),
            dds({ kw: "HLPTXT('A long text that needs +" }),
            dds({ kw: "more than one line')" })
        ];
        edit(at(load(source), 3, 2), { colors: ['RED'], color: 'RED', usage: 'B', length: 6 });
        same([source[0], field('NAME', 6, 3, 2, { usage: 'B', kw: 'DUP(65)' }), ...source.slice(2), dds({ kw: 'COLOR(RED)' })]);
        edit(at(load(source), 3, 2), { checkOptions: { AB: true } });
        same([...source.slice(0, 3), dds({ kw: 'CHECK(AB)' }), ...source.slice(4)]);
    },

    'A color or attribute on the line of a text is read and can be removed'() {
        const source = [record('PANEL'), text(3, 2, 'Name', { kw: "'Name' COLOR(RED) DSPATR(UL)" })];
        const name = at(load(source), 3, 2);
        assert.strictEqual(name.color, 'RED');
        assert.deepStrictEqual(Object.keys(name.attributes), ['underline']);
        edit(name, { color: null, colors: [] });
        same([source[0], text(3, 2, 'Name', { kw: "'Name' DSPATR(UL)" })]);
    },

    'The color after an inline MSGID is read'() {
        const source = [record('PANEL'), field('NAME', 5, 3, 2, { kw: 'MSGID(ABC 0001 MSGS)' }), dds({ kw: 'COLOR(BLU)' })];
        assert.strictEqual(at(load(source), 3, 2).color, 'BLU');
    },

    'Conditions without blanks are read'() {
        const source = [record('PANEL'), field('NAME', 5, 3, 2, { cond: '  27N29' }), text(4, 2, 'Name', { cond: ' N27N29' })];
        const fields = load(source);
        const read = (f) => f.indicators.groups[0].indicators.map(i => (i.not ? 'N' : '') + i.number).join(' ');
        assert.strictEqual(read(at(fields, 3, 2)), '27 N29');
        assert.strictEqual(read(at(fields, 4, 2)), 'N27 N29');
    },

    'A text over several lines is replaced completely'() {
        const source = [
            record('PANEL'),
            dds({ row: 3, col: 2, kw: "'This is the first part of a text a-" }),
            dds({ kw: "nd this is its end'" }),
            dds({ kw: 'COLOR(BLU)' })
        ];
        edit(at(load(source), 3, 2), { value: 'Short' });
        same([source[0], text(3, 2, 'Short'), source[3]]);
    },

    'A new text does not come between a field and its lines'() {
        const source = [
            record('PANEL', 'OVERLAY'),
            dds({ cond: '  30', kw: 'ALARM' }),
            field('FIRST', 5, 3, 2),
            dds({ kw: 'OVRATR' }),
            dds({ cond: '  10' }),
            field('SECOND', 5, 5, 2, { cond: '  11' })
        ];
        const add = (row) => {
            load(source);
            tests.addFieldToDds({ type: 'constant', name: 'NEW', row, col: 2, value: 'New' });
        };
        add(4);
        same([...source.slice(0, 4), text(4, 2, 'New'), ...source.slice(4)]);
        add(1);
        same([...source.slice(0, 2), text(1, 2, 'New'), ...source.slice(2)]);
        add(9);
        same([...source, text(9, 2, 'New')]);
    },

    'A column from 100 on is written into its columns'() {
        const source = [record('PANEL'), text(3, 2, 'Name'), dds({ row: 4, col: 2, kw: 'TIME' }), field('NAME', 5, 5, 2)];
        [[3, text(3, 101, 'Name')], [4, dds({ row: 4, col: 101, kw: 'TIME' })], [5, field('NAME', 5, 5, 101)]].forEach(([row, line]) => {
            move(at(load(source), row, 2), row, 101);
            assert.strictEqual(result()[row - 2], line);
        });
        load(source);
        tests.addFieldToDds({ type: 'constant', name: 'NEW', row: 9, col: 101, value: 'New' });
        assert.strictEqual(result()[4], text(9, 101, 'New'));
    },

    'Records whose names begin alike are told apart'() {
        const source = [record('PANEL$'), field('NAME', 5, 3, 2), record('PANEL'), field('NAME', 5, 4, 2), record('#PANEL'), text(6, 2, 'Name')];
        const fields = load(source);
        assert.strictEqual(fields.length, 1);
        move(fields[0], 4, 9);
        same([...source.slice(0, 3), field('NAME', 5, 4, 9), ...source.slice(4)]);
        move(load(source, 'PANEL$')[0], 3, 9);
        same([source[0], field('NAME', 5, 3, 9), ...source.slice(2)]);
        assert.strictEqual(load(source, '#PANEL').length, 1);
    },

    'The second line of a text is not taken for a field'() {
        const source = [
            record('PANEL'),
            dds({ row: 3, col: 2, kw: "'This is the first part of a text a-" }),
            dds({ kw: "nd   4 more parts'" }),
            dds({ kw: 'COLOR(BLU)' })
        ];
        assert.strictEqual(at(load(source), 3, 2).color, 'BLU');
    },

    'The properties panel shows everything the source specifies'() {
        const source = [
            record('PANEL'),
            dds({ name: 'NUMBER', spec: '     3Y 0', usage: 'B', row: 3, col: 2, kw: 'EDTCDE(Z)' }),
            dds({ cond: '  31', kw: 'ERRMSGID(ABC0001 MSGS)' }),
            dds({ kw: 'CHECK(ER)' })
        ];
        const shown = tests.readFieldFromSource(at(load(source), 3, 2));
        assert.deepStrictEqual(Object.keys(shown.checkOptions), ['ER']);
        assert.strictEqual(shown.msgid, undefined, 'ERRMSGID is not MSGID');
        assert.strictEqual(shown.shift, 'Y');
    },

    'The length of a numeric field without a type stays in its columns'() {
        const source = [record('PANEL'), dds({ name: 'NUMBER', spec: '     3  0', usage: 'O', row: 3, col: 2 })];
        edit(at(load(source), 3, 2), { length: 12 });
        same([source[0], dds({ name: 'NUMBER', spec: '    12  0', usage: 'O', row: 3, col: 2 })]);
    },

    'Fields of the companion record of a subfile can be changed'() {
        const source = [
            record('ROWS', 'SFL'),
            field('NAME', 5, 5, 2, { kw: 'COLOR(BLU)' }),
            record('PANEL', 'SFLCTL(ROWS)'),
            text(4, 2, 'Name')
        ];
        load(source);
        const name = tests.getFields().find(f => f.isBackgroundRecord);
        edit(name, { attributes: { blink: true } });
        same([...source.slice(0, 2), dds({ kw: 'DSPATR(BL)' }), ...source.slice(2)]);
    },

    'Windows line endings are kept'() {
        const source = [record('PANEL'), field('NAME', 5, 3, 2), field('OTHER', 5, 4, 2)].map(line => line + '\r');
        edit(at(load(source), 3, 2), { attributes: { blink: true } });
        assert.ok(result().every(line => line.endsWith('\r')));
        assert.strictEqual(result().length, 4);
    },

    'A position after an element of unknown length stays relative'() {
        const relative = (name, delta) => field(name, 3, '', `+${delta}`);
        const source = [
            record('PANEL'),
            dds({ name: 'REFERRED', spec: 'R', usage: 'O', row: 3, col: 10, kw: 'REFFLD(CUSNAM CUSTOMER)' }),
            relative('AFTER1', 2),
            field('NAME', 5, 4, 2),
            relative('AFTER2', 3),
            text(5, 2, "It''s"),
            relative('AFTER3', 1)
        ];
        const resolve = () => tests.resolveRelativeCoordinatesInDocument(source.join('\n')).content.split('\n');
        const expected = [...source.slice(0, 4), field('AFTER2', 3, 4, 10), source[5], field('AFTER3', 3, 5, 7)];
        assert.deepStrictEqual([...resolve()], expected);

        // Known once the definition of the referenced field has arrived.
        tests.fieldReferences.receive({
            definitions: { '/CUSTOMER/CUSNAM': { dataType: 'character', length: 20, decimals: 0, source: 'CUSTOMER' } },
            missing: {}
        });
        expected[2] = field('AFTER1', 3, 3, 32);
        assert.deepStrictEqual([...resolve()], expected);

        const after = load(source).find(f => f.name === 'AFTER1');
        assert.deepStrictEqual([after.row, after.col], [3, 32]);
        move(after, 3, 40);
        assert.strictEqual(result()[2], field('AFTER1', 3, 3, 40));
    }
};

let failed = 0;
for (const [name, run] of Object.entries(cases)) {
    try {
        run();
    } catch (error) {
        failed++;
        console.error(`FAIL: ${name}\n${error.message}`);
    }
}
console.log(failed === 0 ? 'PASS: run-source-write-back.js' : `${failed} of ${Object.keys(cases).length} cases failed`);
process.exit(failed === 0 ? 0 : 1);
