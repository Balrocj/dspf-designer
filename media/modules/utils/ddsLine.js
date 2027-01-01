// True if the line defines a named field, based on the fixed DDS columns: name in 19-28,
// R in 29 or a length, or one of the types L, T and Z that have no length.
export function isFieldDefinitionLine(line) {
    return line[5] === 'A'
        && line[6] !== '*'
        && line[16] !== 'R'
        && /^[A-Z_@#$][A-Z0-9_@#$]* *$/i.test(line.substring(18, 28))
        && /^\s*(?:\d|[RLTZ](?:\s|\d|$))/i.test(line.substring(28));
}

// A name of 10 characters touches the R in column 29. Separates them for token based parsing.
export function separateReferenceFlag(line) {
    return /^[A-Z_@#$][A-Z0-9_@#$]{9}R(?:\s|$)/i.test(line.substring(18, 30))
        ? `${line.substring(0, 28)} ${line.substring(28)}`
        : line;
}

// True if the line defines exactly this record: FMT1 is neither FMT10 nor FMT1$.
export function isRecordLine(line, recordName) {
    const match = line.match(/^.{0,5}A\s+R\s+([\w@#$]+)/);
    return Boolean(match) && match[1] === recordName;
}
