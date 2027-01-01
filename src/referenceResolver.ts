/**
 * Resolves DDS field references (REF / REFFLD) to the type and length of the
 * referenced database field, using the Db2 for i catalog.
 *
 * Has no dependency on the vscode module, so it can be tested on its own.
 */

/** The part of a Code for IBM i connection that is needed here. */
export interface CatalogConnection {
	runSQL(statement: string): Promise<Array<Record<string, unknown>>>;
	getConfig(): { currentLibrary?: string; libraryList?: string[] } | undefined;
}

export interface FieldReference {
	/** Identifies the reference in the answer. */
	key: string;
	field: string;
	file: string;
	/** Library name, *LIBL, *CURLIB or empty (same as *LIBL). */
	library: string;
}

export interface FieldDefinition {
	dataType: string;
	length: number;
	decimals: number;
	/** Library and file the definition was found in. */
	source: string;
}

const text = (value: unknown): string => String(value ?? '').trim().toUpperCase();
const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const inList = (values: Iterable<string>): string => [...new Set(values)].map(quote).join(', ');

/** Libraries to search for a reference, in search order. */
export function getSearchLibraries(library: string, config: ReturnType<CatalogConnection['getConfig']>): string[] {
	const name = text(library);
	const currentLibrary = text(config?.currentLibrary);
	if (name === '*CURLIB') {
		return currentLibrary ? [currentLibrary] : [];
	}
	if (name && name !== '*LIBL') {
		return [name];
	}
	const libraries = [currentLibrary, ...(config?.libraryList ?? []).map(text)];
	return [...new Set(libraries.filter(lib => lib && !lib.startsWith('*')))];
}

/** Maps a row of QSYS2.SYSCOLUMNS to a DDS type, length and decimals. */
export function toFieldDefinition(row: Record<string, unknown>, source: string): FieldDefinition {
	const length = Number(row.LENGTH) || 0;
	const decimals = Number(row.NUMERIC_SCALE) || 0;
	const sqlType = text(row.DATA_TYPE);

	switch (sqlType) {
		case 'DECIMAL':
			return { dataType: 'packed', length, decimals, source };
		case 'NUMERIC':
			return { dataType: 'zoned', length, decimals, source };
		// The catalog has the size in bytes; DDS counts the digits of a binary field.
		case 'SMALLINT':
			return { dataType: 'binary', length: 4, decimals, source };
		case 'INTEGER':
			return { dataType: 'binary', length: 9, decimals, source };
		case 'BIGINT':
			return { dataType: 'binary', length: 18, decimals, source };
		case 'FLOAT':
		case 'REAL':
		case 'DOUBLE':
			return { dataType: 'float', length: length === 4 ? 8 : 17, decimals, source };
		case 'DATE':
			return { dataType: 'date', length: 10, decimals: 0, source };
		case 'TIME':
			return { dataType: 'time', length: 8, decimals: 0, source };
		case 'TIMESTMP':
		case 'TIMESTAMP':
			return { dataType: 'timestamp', length: 26, decimals: 0, source };
		case 'GRAPHIC':
		case 'VARG':
		case 'VARGRAPHIC':
			return { dataType: 'double', length, decimals: 0, source };
		default:
			return { dataType: 'character', length, decimals: 0, source };
	}
}

/**
 * Looks up all references with two catalog queries: the first finds the library
 * each file is in, the second reads the fields. A reference that cannot be found
 * is null in the result.
 */
export async function resolveFieldReferences(
	connection: CatalogConnection,
	references: FieldReference[]
): Promise<Record<string, FieldDefinition | null>> {
	const result: Record<string, FieldDefinition | null> = {};
	const config = connection.getConfig();
	const pending = references.map(reference => {
		result[reference.key] = null;
		return {
			key: reference.key,
			field: text(reference.field),
			file: text(reference.file),
			libraries: getSearchLibraries(reference.library, config)
		};
	}).filter(reference => reference.field && reference.file && reference.libraries.length > 0);

	if (pending.length === 0) {
		return result;
	}

	const fileRows = await connection.runSQL(
		`SELECT SYSTEM_TABLE_SCHEMA, SYSTEM_TABLE_NAME FROM QSYS2.SYSTABLES`
		+ ` WHERE SYSTEM_TABLE_SCHEMA IN (${inList(pending.flatMap(reference => reference.libraries))})`
		+ ` AND SYSTEM_TABLE_NAME IN (${inList(pending.map(reference => reference.file))})`
	);
	const existingFiles = new Set(fileRows.map(row => `${text(row.SYSTEM_TABLE_SCHEMA)}/${text(row.SYSTEM_TABLE_NAME)}`));

	// Like the DDS compiler: the first library that has the file wins, even if the field is not in it.
	const located = pending.flatMap(reference => {
		const library = reference.libraries.find(lib => existingFiles.has(`${lib}/${reference.file}`));
		return library ? [{ ...reference, library, source: `${library}/${reference.file}` }] : [];
	});
	if (located.length === 0) {
		return result;
	}

	const files = new Map(located.map(reference => [reference.source, reference]));
	const fileCondition = [...files.values()]
		.map(({ library, file }) => `(SYSTEM_TABLE_SCHEMA = ${quote(library)} AND SYSTEM_TABLE_NAME = ${quote(file)})`)
		.join(' OR ');
	const columnRows = await connection.runSQL(
		`SELECT SYSTEM_TABLE_SCHEMA, SYSTEM_TABLE_NAME, SYSTEM_COLUMN_NAME, DATA_TYPE, LENGTH, NUMERIC_SCALE`
		+ ` FROM QSYS2.SYSCOLUMNS WHERE (${fileCondition})`
		+ ` AND SYSTEM_COLUMN_NAME IN (${inList(located.map(reference => reference.field))})`
	);
	const columns = new Map(columnRows.map(row => [
		`${text(row.SYSTEM_TABLE_SCHEMA)}/${text(row.SYSTEM_TABLE_NAME)}/${text(row.SYSTEM_COLUMN_NAME)}`,
		row
	]));

	for (const reference of located) {
		const row = columns.get(`${reference.source}/${reference.field}`);
		if (row) {
			result[reference.key] = toFieldDefinition(row, reference.source);
		}
	}
	return result;
}
