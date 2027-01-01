// Definitions of referenced fields from the sources of a local project, and the question
// for their location when they are not found.
const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

// Compiles the TypeScript sources on the fly, with a stub of the vscode module.
const vscode = { window: {}, workspace: { getWorkspaceFolder: () => undefined }, Uri: { file: (fsPath) => ({ fsPath }) } };
const loadModule = Module._load;
Module._load = (request, ...args) => request === 'vscode' ? vscode : loadModule(request, ...args);
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file);
const { ReferenceLookup, ReferenceSession } = require(path.join(root, 'src', 'referenceLookup.ts'));

const line = (type, name, spec = '', keywords = '', formType = 'A') =>
    `     ${formType}          ${type} ${name.padEnd(10)}${spec.padEnd(16)}${keywords}`;
const field = (name, spec, keywords) => line(' ', name, spec, keywords);

const FILES = {
    '.obi/etc/app-config.toml': '[general]\nsource-dir = "src"\ndependency-list = ".obi/etc/dependency.json"\n',
    '.obi/etc/dependency.json': JSON.stringify({
        'obja/qddssrc/screen.dspf.file': ['shared/hoesrc/orderl.lf.file', 'shared/hoesrc/orderp.pf.file']
    }),
    'src/obja/qddssrc/screen.dspf.file': '',
    'src/shared/hoesrc/orderl.lf.file': [
        '      * A comment',
        line('R', 'ORDFMT', '', 'PFILE(*LIBL/ORDERP)'),
        line('K', 'ORDNO')
    ].join('\r\n'),
    'src/shared/hoesrc/orderp.pf.file': [
        line(' ', '', '', 'REF(FIELDS)'),
        line('R', 'ORDFMT', '', '', ' '),
        line(' ', 'ORDNO', '     5  0', "TEXT('RENAME(X)')", ' '),
        field('NAME', '    20'),
        field('STATE', '     1S 0'),
        field('CREATED', '      L'),
        field('AMOUNT', 'R'),
        field('LONGAMT', 'R   +2', 'REFFLD(AMOUNT)'),
        field('AMOUNT2', 'R', 'REFFLD(AMOUNT *SRC)'),
        line('K', 'ORDNO')
    ].join('\r\n'),
    // Not the one that OBI has recorded.
    'src/other/qddssrc/orderl.lf.file': line('R', 'ORDFMT', '', 'PFILE(NOWHERE)'),
    'src/shared/hoesrc/fields.pf.file': [line('R', 'FLDFMT'), field('AMOUNT', '     9P 2')].join('\n'),
    'src/shared/hoesrc/view.lf': [
        line('R', 'VIEWFMT', '', 'PFILE(ORDERP)'),
        field('NEWNAME', '', 'RENAME(NAME)'),
        field('BOTH', '', 'CONCAT(NAME +'),
        field('', '', '     STATE)'),
        field('PART', '', 'SST(NAME 3 4)'),
        line('K', 'NEWNAME'),
        line('S', 'STATE', '', 'COMP(EQ 1)'),
        field('ORDNO', '', 'COMP(NE 0)')
    ].join('\n'),
    'src/a/same.pf.file': [line('R', 'F'), field('CODE', '     3')].join('\n'),
    'src/b/same.pf.file': [line('R', 'F'), field('CODE', '     3'), field('MORE', '     1')].join('\n'),
    'src/a/differs.pf.file': [line('R', 'F'), field('CODE', '     3')].join('\n'),
    'src/b/differs.pf.file': [line('R', 'F'), field('CODE', '     4')].join('\n'),
    'src/a/broken.lf.file': line('R', 'F', '', 'PFILE(GONE)'),
    'src/a/half.lf.file': line('R', 'F', '', 'PFILE(LOST)'),
    'src/a/loop.lf.file': line('R', 'F', '', 'PFILE(LOOP)'),
    'elsewhere/gone_v2.txt': [line('R', 'F'), field('CODE', '     7')].join('\n')
};

async function run(folder) {
    for (const [name, content] of Object.entries(FILES)) {
        fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
        fs.writeFileSync(path.join(folder, name), content);
    }

    const document = path.join(folder, 'src/obja/qddssrc/screen.dspf.file');
    const state = new Map();
    let connection;
    let changes = 0;
    const lookup = new ReferenceLookup(
        { get: (key, fallback) => state.get(key) ?? fallback, update: async (key, value) => { state.set(key, value); } },
        async () => connection,
        () => changes++
    );
    const open = () => new ReferenceSession({ scheme: 'file', path: document, fsPath: document });
    const reference = (file, name) => ({ key: `${file}/${name}`, field: name, file, library: '*LIBL' });
    let session = open();
    const resolve = async (file, name) => {
        const { definitions, missing } = await lookup.resolve(session, [reference(file, name)]);
        const definition = definitions[`${file}/${name}`];
        return definition
            ? `${definition.dataType} ${definition.length},${definition.decimals} ${definition.source}`
            : missing[`${file}/${name}`];
    };

    // Through the logical file to the physical file, as recorded by OBI.
    const ORDERL = 'shared/hoesrc/orderl.lf.file';
    assert.strictEqual(await resolve('ORDERL', 'ORDNO'), `packed 5,0 ${ORDERL}`);
    assert.strictEqual(await resolve('ORDERL', 'NAME'), `character 20,0 ${ORDERL}`);
    assert.strictEqual(await resolve('ORDERL', 'STATE'), `zoned 1,0 ${ORDERL}`);
    assert.strictEqual(await resolve('ORDERL', 'CREATED'), `date 10,0 ${ORDERL}`);
    // The physical file has references itself.
    assert.strictEqual(await resolve('ORDERP', 'AMOUNT'), 'packed 9,2 shared/hoesrc/orderp.pf.file');
    assert.strictEqual(await resolve('ORDERP', 'LONGAMT'), 'packed 11,2 shared/hoesrc/orderp.pf.file');
    assert.strictEqual(await resolve('ORDERP', 'AMOUNT2'), 'packed 9,2 shared/hoesrc/orderp.pf.file');
    // A logical file with its own fields.
    assert.strictEqual(await resolve('VIEW', 'NEWNAME'), 'character 20,0 shared/hoesrc/view.lf');
    assert.strictEqual(await resolve('VIEW', 'BOTH'), 'character 21,0 shared/hoesrc/view.lf');
    assert.strictEqual(await resolve('VIEW', 'PART'), 'character 4,0 shared/hoesrc/view.lf');
    assert.match(await resolve('VIEW', 'ORDNO'), /^ORDNO is not in shared\/hoesrc\/view\.lf\./, 'a select condition is not a field');

    // Several sources with the same name.
    assert.strictEqual(await resolve('SAME', 'CODE'), 'character 3,0 a/same.pf.file');
    assert.match(await resolve('DIFFERS', 'CODE'), /^DIFFERS has 2 sources that define CODE differently\. There is no connection/);
    assert.match(await resolve('LOOP', 'CODE'), /nested too deeply/);
    assert.match(await resolve('UNKNOWN', 'CODE'), /^No source of UNKNOWN was found in the project\./);

    // One question for all files that were not found, and only once.
    session = open();
    const questions = [];
    let picks = [];
    let offered = [];
    vscode.window.showWarningMessage = async (message, choose) => { questions.push(message); return choose; };
    vscode.window.showQuickPick = async (items) => { offered = items; return items.find(item => picks[0] && item.label.includes(picks[0]) && picks.shift()); };
    vscode.window.showOpenDialog = async () => [{ fsPath: path.join(folder, 'elsewhere/gone_v2.txt') }];
    await lookup.resolve(session, [reference('DIFFERS', 'CODE'), reference('BROKEN', 'CODE'), reference('SAME', 'CODE')]);
    picks = ['b/differs', 'Browse'];
    await lookup.askForMissing(session);
    await lookup.askForMissing(session);
    assert.strictEqual(questions.length, 1);
    assert.match(questions[0], /not found in: DIFFERS, GONE\.$/, 'asks for the file that is really missing');
    assert.strictEqual(changes, 1);
    assert.strictEqual(await resolve('DIFFERS', 'CODE'), 'character 4,0 b/differs.pf.file');
    assert.strictEqual(await resolve('BROKEN', 'CODE'), 'character 7,0 a/broken.lf.file');

    // The answer is remembered, and can be taken back.
    session = open();
    assert.strictEqual(await resolve('DIFFERS', 'CODE'), 'character 4,0 b/differs.pf.file');
    picks = ['automatically'];
    await lookup.chooseForField(session, reference('DIFFERS', 'CODE'));
    assert.ok(offered.some(item => item.description === 'CODE: character 3,0'));
    assert.ok(!offered.some(item => item.label.includes('library')), 'no library without a connection');
    assert.match(await resolve('DIFFERS', 'CODE'), /differently/);
    picks = [];
    await lookup.chooseForField(session, reference('DIFFERS', 'CODE'));
    assert.strictEqual(changes, 2, 'nothing changes when the question is cancelled');

    // A library on the IBM i.
    const statements = [];
    connection = {
        getConfig: () => ({ currentLibrary: 'CURLIB', libraryList: ['LIBA'] }),
        runSQL: async (sql) => {
            statements.push(sql);
            return sql.includes("'RIGHTLIB'")
                ? [{ SYSTEM_TABLE_SCHEMA: 'RIGHTLIB', SYSTEM_TABLE_NAME: 'UNKNOWN', SYSTEM_COLUMN_NAME: 'CODE', DATA_TYPE: 'CHAR', LENGTH: 8 }]
                : [];
        }
    };
    assert.match(await resolve('UNKNOWN', 'CODE'), /CODE was not found in UNKNOWN on the IBM i\.$/);
    vscode.window.showInputBox = async () => 'rightlib';
    picks = ['library'];
    await lookup.chooseForField(session, reference('UNKNOWN', 'CODE'));
    assert.strictEqual(await resolve('UNKNOWN', 'CODE'), 'character 8,0 RIGHTLIB/UNKNOWN');
    // *LIBL uses the object that is found in the library list, although there is a source.
    let input;
    vscode.window.showInputBox = async (options) => { input = options; return options.value; };
    connection.runSQL = async (sql) => {
        statements.push(sql);
        return [{ SYSTEM_TABLE_SCHEMA: 'LIBA', SYSTEM_TABLE_NAME: 'SAME', SYSTEM_COLUMN_NAME: 'CODE', DATA_TYPE: 'CHAR', LENGTH: 6 }];
    };
    assert.strictEqual(await resolve('SAME', 'CODE'), 'character 3,0 a/same.pf.file');
    statements.length = 0;
    picks = ['*LIBL'];
    await lookup.chooseForField(session, reference('SAME', 'CODE'));
    assert.strictEqual(input.value, '*LIBL', '*LIBL is suggested');
    assert.strictEqual(await resolve('SAME', 'CODE'), 'character 6,0 LIBA/SAME');
    assert.ok(statements[0].includes("IN ('CURLIB', 'LIBA')"), 'the library list is searched in its order');
    for (const valid of ['*LIBL', '*libl', '*CURLIB', 'MYLIB', '#MYLIB']) {
        assert.strictEqual(input.validateInput(valid), undefined, valid);
    }
    for (const invalid of ['', '*ALL', 'A/B', "A'B", 'ELEVENCHARS']) {
        assert.ok(input.validateInput(invalid), invalid);
    }
    picks = ['automatically'];
    await lookup.chooseForField(session, reference('SAME', 'CODE'));
    vscode.window.showInputBox = async () => 'rightlib';

    // The library is the one of the referenced file, also if a file behind it is missing.
    await resolve('HALF', 'CODE');
    picks = ['library'];
    await lookup.chooseForField(session, reference('HALF', 'CODE'));
    statements.length = 0;
    await resolve('HALF', 'CODE');
    assert.ok(statements[0].includes("IN ('RIGHTLIB') AND SYSTEM_TABLE_NAME IN ('HALF')"));
    statements.length = 0;
    await resolve('SAME', 'CODE');
    assert.strictEqual(statements.length, 0, 'the IBM i is not asked for what is in the project');

    console.log('PASS: run-local-reference-lookup.js');
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dspf-designer-test-'));
run(folder).catch(error => {
    console.error('FAIL: run-local-reference-lookup.js');
    console.error(error);
    process.exitCode = 1;
}).finally(() => fs.rmSync(folder, { recursive: true, force: true }));
