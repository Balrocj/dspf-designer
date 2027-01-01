// Fields defined by reference (R in position 29): their type and length come from the
// IBM i, are shown in the designer, and must never be written to the DDS source.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

const SOURCE = [
    '     A          R PANEL1',
    '     A            CUST#     R        O  4 22REFFLD(ORDERF/CUST# *LIBL/ORDERFL3)',
    '     A            SHPNAM    R        O 18 22REFFLD(ORDERF2/SHPNAM *LIBL/ORDERFP-',
    '     A                                      2)',
    '     A            PRICEX    R        O 20 22REFFLD(ORDERF2/PRICEX *LIBL/ORDERFP-',
    '     A                                      2)',
    '     A                                      EDTCDE(2)',
    '     A            DEALER2   R    5   O  8 22REFFLD(ORDERF/DEALER *LIBL/ORDERFL3)',
    '     A            MATCH     R        B  8 28REFFLD(CUSTMR/MATCH *LIBL/CUSTMRP)',
    '     A                                      COLOR(WHT)'
].join('\n');

function loadResolver() {
    const source = fs.readFileSync(path.join(root, 'src', 'referenceResolver.ts'), 'utf8');
    const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    });
    const loaded = { exports: {} };
    new Function('module', 'exports', outputText)(loaded, loaded.exports);
    return loaded.exports;
}

function loadDesigner(messages) {
    const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
    const sandbox = {
        module: { exports: {} },
        console: quiet,
        window: { addEventListener() {} },
        document: {
            addEventListener() {},
            head: { appendChild() {} },
            createElement: () => ({ style: {} }),
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => []
        },
        acquireVsCodeApi: () => ({ postMessage: (message) => messages.push(message) }),
        setTimeout: () => 0,
        clearTimeout() {},
        requestAnimationFrame() {}
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, 'media', 'dspfDesigner.bundle.js'), 'utf8'), sandbox);
    return sandbox.window.__TESTS;
}

const row = (lib, file, column, type, length, scale) => ({
    SYSTEM_TABLE_SCHEMA: lib.padEnd(10), SYSTEM_TABLE_NAME: file, SYSTEM_COLUMN_NAME: column,
    DATA_TYPE: type, LENGTH: length, NUMERIC_SCALE: scale
});

async function testResolver(references) {
    const { resolveFieldReferences, getSearchLibraries } = loadResolver();
    const config = { currentLibrary: 'CURLIB', libraryList: ['TESTLIB', 'PRODLIB'] };
    const catalog = [
        row('TESTLIB', 'ORDERFL3', 'CUST#', 'DECIMAL', 7, 0),
        row('PRODLIB', 'ORDERFL3', 'CUST#', 'CHAR', 99, null),
        row('PRODLIB', 'ORDERFL3', 'DEALER', 'CHAR', 10, null),
        row('PRODLIB', 'ORDERFP2', 'SHPNAM', 'CHAR', 25, null),
        row('PRODLIB', 'ORDERFP2', 'PRICEX', 'NUMERIC', 9, 2)
    ];
    const statements = [];
    const connection = {
        getConfig: () => config,
        runSQL: async (sql) => { statements.push(sql); return catalog; }
    };

    const definitions = await resolveFieldReferences(connection, references);
    const byField = Object.fromEntries(Object.entries(definitions).map(([key, value]) => [key.split('/')[2], value]));
    assert.strictEqual(statements.length, 2);
    assert.deepStrictEqual(byField['CUST#'], { dataType: 'packed', length: 7, decimals: 0, source: 'TESTLIB/ORDERFL3' });
    assert.deepStrictEqual(byField.PRICEX, { dataType: 'zoned', length: 9, decimals: 2, source: 'PRODLIB/ORDERFP2' });
    assert.strictEqual(byField.DEALER, null, 'the first library with the file wins, even without the field');
    assert.strictEqual(byField.MATCH, null, 'a file that does not exist is not found');

    assert.deepStrictEqual(getSearchLibraries('', config), ['CURLIB', 'TESTLIB', 'PRODLIB']);
    assert.deepStrictEqual(getSearchLibraries('*CURLIB', config), ['CURLIB']);
    assert.deepStrictEqual(getSearchLibraries('mylib', config), ['MYLIB']);

    statements.length = 0;
    await resolveFieldReferences(connection, [{ key: 'k', field: "X'Y", file: "F'", library: 'L' }]);
    assert.ok(statements[0].includes("'F'''"), 'names must be quoted');
    return definitions;
}

async function run() {
    const messages = [];
    const designer = loadDesigner(messages);
    const { fieldReferences } = designer;
    const load = (source) => {
        designer.setCurrentRecord('PANEL1');
        designer.setCurrentDocument(source);
        designer.parseFileMetadata(source);
        designer.parseDspfFields(source);
    };
    const field = (name) => designer.getFields().find(f => f.name === name);
    const shown = (name) => {
        const { dataType, length, decimals } = fieldReferences.getDisplayField(field(name));
        return `${dataType} ${length},${decimals}`;
    };

    load(SOURCE);
    const requests = messages.filter(m => m.type === 'resolveReferences');
    assert.strictEqual(requests.length, 1);
    assert.deepStrictEqual(Array.from(requests[0].references, r => r.key), [
        '*LIBL/ORDERFL3/CUST#',
        '*LIBL/ORDERFP2/SHPNAM', // continued with - in the middle of the name
        '*LIBL/ORDERFP2/PRICEX',
        '*LIBL/ORDERFL3/DEALER',
        '*LIBL/CUSTMRP/MATCH'
    ]);

    // The length in the source is used without a connection.
    assert.strictEqual(shown('DEALER2'), 'character 5,0');
    assert.strictEqual(shown('CUST#'), 'reference 0,0');

    fieldReferences.receive({ definitions: {}, missing: Object.fromEntries(requests[0].references.map(r => [r.key, 'Not found.'])) });
    load(SOURCE);
    assert.strictEqual(messages.filter(m => m.type === 'resolveReferences').length, 1, 'missing fields are not requested over and over');
    assert.strictEqual(fieldReferences.describe(field('CUST#')).text, 'Not found.');
    fieldReferences.describe(field('CUST#')).chooseLocation();
    assert.strictEqual(messages.at(-1).type, 'chooseReferenceLocation');
    assert.strictEqual(messages.at(-1).reference.file, 'ORDERFL3');

    fieldReferences.reset();
    const resolved = await testResolver(Array.from(requests[0].references));
    fieldReferences.receive({
        definitions: Object.fromEntries(Object.entries(resolved).filter(([, definition]) => definition)),
        missing: Object.fromEntries(Object.keys(resolved).filter(key => !resolved[key]).map(key => [key, `${key.split('/')[2]} was not found.`]))
    });
    load(SOURCE);
    assert.strictEqual(messages.filter(m => m.type === 'resolveReferences').length, 1, 'known fields are not requested again');
    assert.strictEqual(shown('CUST#'), 'packed 7,0');
    assert.strictEqual(shown('SHPNAM'), 'character 25,0');
    assert.strictEqual(shown('DEALER2'), 'character 5,0');
    assert.strictEqual(fieldReferences.describe(field('CUST#')).text, 'Packed 7,0 from TESTLIB/ORDERFL3');
    assert.strictEqual(fieldReferences.describe(field('MATCH')).text, 'MATCH was not found.');
    assert.ok(designer.generateFieldHtml(field('CUST#')).includes('>6666666<'));
    assert.ok(designer.generateFieldHtml(field('SHPNAM')).includes(`>${'O'.repeat(25)}<`));

    // Moving a field changes its position only.
    const move = (source, name) => {
        load(source);
        const moved = field(name);
        designer.updateFieldInDds({ ...moved, col: 25 }, moved);
        return designer.getCurrentDocument().split('\n').find(line => line.substring(18, 28).trim() === name).substring(0, 44);
    };
    assert.strictEqual(move(SOURCE, 'CUST#'), '     A            CUST#     R        O  4 25');
    assert.strictEqual(move(SOURCE, 'DEALER2'), '     A            DEALER2   R    5   O  8 25');
    assert.strictEqual(move(SOURCE, 'MATCH'), '     A            MATCH     R        B  8 25');
    move(SOURCE, 'PRICEX');
    assert.ok(designer.getCurrentDocument().includes('REFFLD(ORDERF2/PRICEX *LIBL/ORDERFP-\n     A                                      2)'));

    // Keywords belong to the field they follow, and a move leaves the other fields alone.
    load(SOURCE);
    assert.strictEqual(field('SHPNAM').edtcde, undefined);
    assert.strictEqual(field('PRICEX').edtcde.value, '2');
    assert.strictEqual(field('DEALER2').color, undefined);
    assert.strictEqual(field('MATCH').color, 'WHT');
    for (const { name } of Array.from(designer.getFields())) {
        move(SOURCE, name);
        const moved = designer.getCurrentDocument();
        load(moved);
        assert.deepStrictEqual(
            Array.from(designer.getFields(), f => [f.name, f.name === name ? null : f.col, f.color, f.edtcde && f.edtcde.value]),
            [['CUST#', 22, undefined, undefined], ['SHPNAM', 22, undefined, undefined], ['PRICEX', 22, undefined, '2'],
                ['DEALER2', 22, undefined, undefined], ['MATCH', 28, 'WHT', undefined]]
                .map(expected => expected[0] === name ? [name, null, ...expected.slice(2)] : expected),
            `moving ${name} changed another field:\n${moved}`
        );
    }

    // A name of 10 characters touches the R.
    const longName = '     A          R PANEL1\n     A            TENCHARSXXR        O  4 22REFFLD(A B)';
    assert.strictEqual(move(longName, 'TENCHARSXX'), '     A            TENCHARSXXR        O  4 25');

    // Lines that were misaligned by an earlier version are repaired when they are edited.
    const misaligned = (type) => `     A          R PANEL1\n     A            DEALER2    ${type}  8 22REFFLD(DEALER ORDERFL3)`;
    assert.strictEqual(move(misaligned('    R 5 O'), 'DEALER2'), '     A            DEALER2   R    5   O  8 25');
    assert.strictEqual(move(misaligned('    R 0 O'), 'DEALER2'), '     A            DEALER2   R        O  8 25');

    // Without REFFLD, the field has the same name in the file of the REF keyword.
    messages.length = 0;
    load('     A                                      REF(MYLIB/CUSTPF)\n     A          R PANEL1\n     A            CUSTNO    R        O  4 22');
    assert.strictEqual(messages[0].references[0].key, 'MYLIB/CUSTPF/CUSTNO');

    console.log('PASS: run-field-reference-resolution.js');
}

run().catch(error => {
    console.error('FAIL: run-field-reference-resolution.js');
    console.error(error);
    process.exit(1);
});
