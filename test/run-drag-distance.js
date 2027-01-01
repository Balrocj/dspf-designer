// A dragged field moves by the distance the mouse has moved, wherever it was grabbed.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function load(...file) {
    const source = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'modules', ...file), 'utf8');
    const module = { exports: {} };
    new Function('module', 'exports', ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText)(module, module.exports);
    return module.exports;
}

const { ScreenCoordinates } = load('utils', 'screenCoordinates.js');
const { setupDragAndDrop } = load('ui', 'dragAndDrop.js');
const { moveField } = load('ui', 'moveField.js');
const Logger = new Proxy({}, { get: () => () => {} });

const listeners = {};
const origin = { left: 100, top: 50 };
global.document = {
    querySelectorAll: () => [],
    getElementById: () => ({
        addEventListener: (type, listener) => { listeners[type] = listener; },
        getBoundingClientRect: () => origin
    })
};

let zoom = 1;
let windowDimensions = { hasWindow: false };
let moves = [];
let created = [];
const field = { id: 'f1', row: 5, col: 22, length: 20 };
setupDragAndDrop({
    Logger,
    ScreenCoordinates,
    getCurrentRecord: () => 'REC',
    getCurrentDisplaySize: () => 'DS3',
    getCurrentZoom: () => zoom,
    getWindowDimensions: () => windowDimensions,
    getFields: () => [field],
    moveField: (id, row, col) => moves.push([id, row, col]),
    createField: (type, row, col) => created.push([type, row, col])
});

const canvas = { classList: { add() {}, remove() {} }, getBoundingClientRect: () => origin };
// The middle of a character cell, on a screen without window.
const at = (row, col) => ({
    clientX: origin.left + (col - 0.5) * 8 * zoom,
    clientY: origin.top + (row - 0.5) * 20 * zoom
});
function drop(position, data) {
    listeners.drop.call(canvas, { ...position, preventDefault() {}, dataTransfer: { getData: () => data } });
}
function drag(from, to) {
    moves = [];
    listeners.dragstart(at(...from));
    drop(at(...to), JSON.stringify({ type: 'existing-field', fieldId: 'f1' }));
    return moves[0];
}

for (zoom of [1, 1.5, 0.5]) {
    assert.deepStrictEqual(drag([5, 22], [7, 32]), ['f1', 7, 32], 'grabbed at the left');
    assert.deepStrictEqual(drag([5, 32], [7, 42]), ['f1', 7, 32], 'grabbed in the middle');
    assert.deepStrictEqual(drag([5, 41], [7, 51]), ['f1', 7, 32], 'grabbed at the right');
    assert.deepStrictEqual(drag([5, 32], [5, 32]), ['f1', 5, 22], 'not moved');
}
zoom = 1;
assert.deepStrictEqual(drag([5, 41], [5, 3]), ['f1', 5, 1], 'stays on the screen');

// The position of a field in a window is relative to the window; the distance is the same.
windowDimensions = { hasWindow: true, ds3: { row: 4, col: 10, height: 10, width: 60 } };
assert.deepStrictEqual(drag([8, 43], [9, 40]), ['f1', 6, 19]);
windowDimensions = { hasWindow: false };

// The canvas was scrolled while dragging.
listeners.dragstart(at(5, 32));
const target = at(7, 32);
origin.top -= 40;
moves = [];
drop({ clientX: target.clientX, clientY: target.clientY - 40 }, JSON.stringify({ type: 'existing-field', fieldId: 'f1' }));
assert.deepStrictEqual(moves[0], ['f1', 7, 22]);

// A new field from the toolbox is still created at the mouse pointer.
drop(at(3, 15), 'text');
assert.deepStrictEqual(created, [['text', 3, 15]]);

// A field that is dropped where it was is selected, and the source is left alone.
let selected = null;
moveField({
    fieldId: 'f1', newRow: 5, newCol: 22, Logger, fields: [field],
    selectField: (value) => { selected = value; },
    updateFieldInDds: () => assert.fail('the source must not be changed')
});
assert.strictEqual(selected, field);

console.log('PASS: run-drag-distance.js');
