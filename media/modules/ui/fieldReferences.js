// Type and length of fields that are defined by reference (R in position 29).
//
// The DDS source only names the database field; the extension host finds its definition in
// the sources of the project or on the IBM i. Definitions are kept here and never on the field objects,
// because field objects are written back to the DDS source.
import { parseDdsTypeSpecification } from './parseDdsTypeSpecification.js';

const TYPE_LABELS = {
    character: 'Character',
    packed: 'Packed',
    zoned: 'Zoned',
    binary: 'Binary',
    float: 'Float',
    double: 'Double byte',
    date: 'Date',
    time: 'Time',
    timestamp: 'Timestamp'
};

// Joins the lines of a continued keyword value. The last character of a continued line
// is the continuation sign (+ or -), which is not part of the value.
export function joinContinuationLines(rawLines) {
    const parts = rawLines.filter(line => line !== ')');
    return parts
        .map((line, index) => index < parts.length - 1 ? line.replace(/[+-]$/, '') : line)
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
}

// Reads what is specified next to the R in the fixed DDS columns:
// 30-34 length, 35 data type, 36-37 decimals. Returns null if nothing is.
export function parseReferenceOverride(line) {
    if ((line[28] || '').toUpperCase() !== 'R') {
        return null;
    }
    const length = line.substring(29, 34).trim();
    const typeChar = line.substring(34, 35).trim().toUpperCase();
    const decimals = line.substring(35, 37).trim();
    return length || typeChar || decimals ? { length, typeChar, decimals } : null;
}

function splitQualifiedName(token) {
    const slash = token.indexOf('/');
    return slash < 0 ? ['', token] : [token.substring(0, slash), token.substring(slash + 1)];
}

// Returns { key, field, file, library } or null if the reference is not to a database file.
export function getFieldReference(field, fileRef) {
    let name = field.name;
    let file = '';
    let library = '';

    if (field.reffld) {
        if (field.reffld.fieldName !== undefined) {
            name = field.reffld.fieldName;
            file = field.reffld.file || '';
            library = field.reffld.library || '';
        } else {
            const [fieldToken = '', fileToken = ''] = (field.reffld.raw || '').trim().split(/\s+/);
            name = splitQualifiedName(fieldToken)[1];
            [library, file] = splitQualifiedName(fileToken);
        }
    }
    if (!file && fileRef && fileRef.raw) {
        [library, file] = splitQualifiedName(fileRef.raw.trim().split(/\s+/)[0]);
    }

    name = (name || '').toUpperCase();
    file = file.toUpperCase();
    library = library.toUpperCase();
    if (!name || !file || file === '*SRC') {
        return null;
    }
    return { key: `${library}/${file}/${name}`, field: name, file, library };
}

function applyLengthOverride(length, override) {
    if (!/^[+-]?\d+$/.test(override || '')) {
        return length;
    }
    return /^[+-]/.test(override) ? length + parseInt(override, 10) : parseInt(override, 10);
}

export function createFieldReferences({ postMessage, getFileRef }) {
    const definitions = new Map(); // key -> definition
    const missing = new Map(); // key -> why there is no definition
    const requested = new Set();

    function getDefinition(field) {
        const reference = getFieldReference(field, getFileRef());
        const base = reference ? definitions.get(reference.key) : null;
        const override = field.referenceOverride || {};
        const length = applyLengthOverride(base ? base.length : 0, override.length);
        if (!(length > 0)) {
            return null;
        }

        let decimals = base ? base.decimals : 0;
        if (override.decimals) {
            decimals = applyLengthOverride(decimals, override.decimals);
        }
        let dataType = base ? base.dataType : (override.decimals ? 'zoned' : 'character');
        if (override.typeChar) {
            const type = parseDdsTypeSpecification({
                typeSpec: `${length}${override.typeChar}`,
                hasDecimals: Boolean(override.decimals)
            });
            dataType = type ? type.dataType : dataType;
        }
        return { dataType, length, decimals, source: base ? base.source : '' };
    }

    return {
        // The field as it has to be drawn. Only for display: never write the result to the source.
        getDisplayField(field) {
            if (!field || field.dataType !== 'reference') {
                return field;
            }
            const definition = getDefinition(field);
            return definition
                ? { ...field, dataType: definition.dataType, length: definition.length, decimals: definition.decimals }
                : field;
        },

        // Length, decimals and a description for the properties panel.
        describe(field) {
            if (!field || field.dataType !== 'reference') {
                return null;
            }
            const reference = getFieldReference(field, getFileRef());
            const definition = getDefinition(field);
            const found = reference && definitions.get(reference.key);
            const notes = [];

            if (definition && (found || (field.referenceOverride && field.referenceOverride.typeChar))) {
                const isNumeric = ['packed', 'zoned', 'binary', 'float'].includes(definition.dataType);
                const size = isNumeric ? `${definition.length},${definition.decimals}` : `${definition.length}`;
                notes.push(`${TYPE_LABELS[definition.dataType] || definition.dataType} ${size}`);
            }
            if (found) {
                notes.push(`from ${found.source}`);
            } else if (!reference) {
                notes.push('The referenced field is not in a database file.');
            } else {
                notes.push(missing.get(reference.key) || 'Looking for the type and length...');
            }
            return {
                length: definition ? definition.length : null,
                decimals: definition ? definition.decimals : 0,
                text: notes.join(' '),
                chooseLocation: reference
                    ? () => postMessage({ type: 'chooseReferenceLocation', reference })
                    : null
            };
        },

        // Asks the extension host for the definitions that are not known yet.
        request(fields) {
            const references = [];
            for (const field of fields) {
                const reference = field.dataType === 'reference' ? getFieldReference(field, getFileRef()) : null;
                if (reference && !definitions.has(reference.key) && !missing.has(reference.key) && !requested.has(reference.key)) {
                    requested.add(reference.key);
                    references.push(reference);
                }
            }
            if (references.length > 0) {
                postMessage({ type: 'resolveReferences', references });
            }
        },

        receive(message) {
            requested.clear();
            Object.entries(message.definitions).forEach(([key, definition]) => definitions.set(key, definition));
            Object.entries(message.missing).forEach(([key, reason]) => missing.set(key, reason));
        },

        // A connection was made or a location was chosen: look everything up again.
        reset() {
            definitions.clear();
            missing.clear();
            requested.clear();
        }
    };
}
