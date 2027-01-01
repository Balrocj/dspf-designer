/** Reads the field definitions from the DDS source of a physical or logical file. */

export interface DdsFileName {
	library: string;
	file: string;
}

export interface DdsField {
	name: string;
	isReference: boolean;
	/** Columns 30-34, 35 and 36-37 as they are in the source. */
	length: string;
	type: string;
	decimals: string;
	keywords: string;
}

export interface DdsFormat {
	/** The files of PFILE or JFILE; empty for a physical file. */
	basedOn: DdsFileName[];
	fields: Map<string, DdsField>;
}

export interface DdsFile {
	/** The file of the REF keyword. */
	ref: DdsFileName | undefined;
	formats: DdsFormat[];
}

/** Returns the value of a keyword, or undefined if the keyword is not there. */
export function getKeyword(keywords: string, name: string): string | undefined {
	// Text in quotes may look like a keyword.
	const match = keywords.replace(/'(?:[^']|'')*'/g, "''").match(new RegExp(`(?:^|[\\s)])${name}\\(([^)]*)\\)`, 'i'));
	return match?.[1].trim();
}

export function parseFileName(value: string): DdsFileName {
	const parts = value.trim().toUpperCase().split('/');
	return parts.length > 1 ? { library: parts[0].trim(), file: parts[1].trim() } : { library: '', file: parts[0] };
}

export function parseDdsFile(source: string): DdsFile {
	const result: DdsFile = { ref: undefined, formats: [] };
	let fileKeywords = '';
	let format: (DdsFormat & { keywords: string }) | undefined;
	let field: DdsField | undefined;
	let fieldsEnded = false;
	let continuation = '';

	const addKeywords = (area: string) => {
		const text = continuation === '-' ? area : area.trimStart();
		const separator = continuation ? '' : ' ';
		continuation = /[+-]$/.exec(area.trimEnd())?.[0] ?? '';
		const value = separator + (continuation ? text.trimEnd().slice(0, -1) : text.trimEnd());
		if (field) {
			field.keywords += value;
		} else if (format) {
			// The keywords of keys and select/omit fields are not needed.
			format.keywords += fieldsEnded ? '' : value;
		} else {
			fileKeywords += value;
		}
	};

	for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
		if (line[6] === '*' || !line.substring(6).trim()) {
			continue;
		}
		const nameType = (line[16] ?? ' ').toUpperCase();
		const name = line.substring(18, 28).trim().toUpperCase();

		if (nameType === 'R') {
			format = { basedOn: [], fields: new Map(), keywords: '' };
			result.formats.push(format);
			field = undefined;
			fieldsEnded = false;
			continuation = '';
		} else if (nameType === 'K' || nameType === 'S' || nameType === 'O') {
			// Names without a type after a select/omit field are further conditions, not fields.
			field = undefined;
			fieldsEnded = true;
			continuation = '';
		} else if (nameType === 'J') {
			field = undefined;
			continuation = '';
		} else if (name && format && !fieldsEnded) {
			field = {
				name,
				isReference: line[28]?.toUpperCase() === 'R',
				length: line.substring(29, 34).trim(),
				type: line.substring(34, 35).trim().toUpperCase(),
				decimals: line.substring(35, 37).trim(),
				keywords: ''
			};
			format.fields.set(name, field);
			continuation = '';
		}
		addKeywords(line.substring(44, 80));
	}

	for (const parsed of result.formats as Array<DdsFormat & { keywords: string }>) {
		const files = getKeyword(parsed.keywords, 'PFILE') ?? getKeyword(parsed.keywords, 'JFILE') ?? '';
		parsed.basedOn = files.split(/\s+/).filter(Boolean).map(parseFileName);
	}
	const ref = getKeyword(fileKeywords, 'REF');
	result.ref = ref ? parseFileName(ref.split(/\s+/)[0]) : undefined;
	return result;
}
