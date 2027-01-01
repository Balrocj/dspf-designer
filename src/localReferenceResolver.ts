/**
 * Resolves DDS field references from the sources of physical and logical files in a
 * local project, for example one that is built with OBI (Object Builder for i).
 */
import { promises as fs } from 'fs';
import * as path from 'path';
import { DdsField, DdsFile, DdsFileName, getKeyword, parseDdsFile, parseFileName } from './ddsFile';
import { FieldDefinition, FieldReference } from './referenceResolver';

/** Why a reference could not be resolved, and the file whose location would help. */
export interface MissingReference {
	text: string;
	file: DdsFileName;
}

export type LocalResult = { definition: FieldDefinition } | { missing: MissingReference };

/** Returns the source that the user has chosen for a file, if any. */
export type ChosenSource = (file: DdsFileName) => string | undefined;

type Definition = Omit<FieldDefinition, 'source'>;

const SOURCE_NAME = /^([^.]+)\.+(?:pf|lf)(?:\.file)?$/i;
const MAX_DEPTH = 10;

class Unresolved extends Error {
	constructor(message: string, readonly file: DdsFileName) {
		super(message);
	}
}

async function exists(file: string): Promise<boolean> {
	return fs.access(file).then(() => true, () => false);
}

async function readSource(file: string): Promise<string> {
	const content = await fs.readFile(file);
	const text = content.toString('utf8');
	// Not UTF-8: every byte is one character, which keeps the columns.
	return text.includes('\uFFFD') ? content.toString('latin1') : text;
}

/** The project a display file belongs to. */
export class LocalProject {
	private dependencies: Promise<Record<string, string[]>> | undefined;
	private index: Promise<Map<string, string[]>> | undefined;
	private readonly parsed = new Map<string, Promise<DdsFile>>();

	private constructor(
		/** Folder with the sources. */
		readonly sourceRoot: string,
		private readonly dependencyList: string | undefined
	) { }

	/** Finds the OBI project around a source; without one, all sources in the fallback folder are used. */
	static async find(document: string, fallbackRoot: string): Promise<LocalProject> {
		for (let folder = path.dirname(document); ; folder = path.dirname(folder)) {
			const config = path.join(folder, '.obi', 'etc', 'app-config.toml');
			if (await exists(config)) {
				const text = await fs.readFile(config, 'utf8');
				const setting = (name: string, value: string) =>
					path.resolve(folder, text.match(new RegExp(`^\\s*${name}\\s*=\\s*["']([^"']+)["']`, 'm'))?.[1] ?? value);
				return new LocalProject(setting('source-dir', 'src'), setting('dependency-list', '.obi/etc/dependency.json'));
			}
			if (folder === path.dirname(folder)) {
				return new LocalProject(fallbackRoot, undefined);
			}
		}
	}

	/** Path for display, relative to the source folder. */
	displayPath(source: string): string {
		const relative = path.relative(this.sourceRoot, source);
		return relative.startsWith('..') ? source : relative.split(path.sep).join('/');
	}

	/** All sources with the name of the file. */
	async getCandidates(file: string): Promise<string[]> {
		this.index ??= this.buildIndex();
		return (await this.index).get(file.toUpperCase()) ?? [];
	}

	/** The sources that OBI has recorded as dependencies of a source. */
	async getDependencies(source: string, file: string): Promise<string[]> {
		this.dependencies ??= this.dependencyList
			? fs.readFile(this.dependencyList, 'utf8').then(text => JSON.parse(text)).catch(() => ({}))
			: Promise.resolve({});
		const entries = (await this.dependencies)[this.displayPath(source)];
		const matches = (Array.isArray(entries) ? entries : [])
			.filter(entry => path.posix.basename(entry).match(SOURCE_NAME)?.[1].toUpperCase() === file)
			.map(entry => path.join(this.sourceRoot, entry));
		const found = await Promise.all(matches.map(exists));
		return matches.filter((_, index) => found[index]);
	}

	parse(source: string): Promise<DdsFile> {
		let file = this.parsed.get(source);
		if (!file) {
			file = readSource(source).then(parseDdsFile);
			this.parsed.set(source, file);
		}
		return file;
	}

	private async buildIndex(): Promise<Map<string, string[]>> {
		const index = new Map<string, string[]>();
		const visit = async (folder: string): Promise<void> => {
			const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
			await Promise.all(entries.map(async entry => {
				const full = path.join(folder, entry.name);
				if (entry.isDirectory()) {
					if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
						await visit(full);
					}
					return;
				}
				const name = entry.name.match(SOURCE_NAME)?.[1].toUpperCase();
				if (name) {
					index.set(name, [...(index.get(name) ?? []), full]);
				}
			}));
		};
		await visit(this.sourceRoot);
		index.forEach(sources => sources.sort());
		return index;
	}
}

/** Looks up fields for one display file. */
export class LocalReferenceResolver {
	constructor(
		private readonly project: LocalProject,
		private readonly document: string,
		private readonly chosenSource: ChosenSource
	) { }

	async resolve(reference: FieldReference): Promise<LocalResult> {
		const file = { library: reference.library, file: reference.file };
		try {
			const { definition, source } = await this.findField(file, reference.field, this.document, 0);
			return { definition: { ...definition, source: this.project.displayPath(source) } };
		} catch (error) {
			if (error instanceof Unresolved) {
				return { missing: { text: error.message, file: error.file } };
			}
			throw error;
		}
	}

	/** The definition of a field in one particular source, or undefined. */
	async describe(source: string, field: string): Promise<Definition | undefined> {
		return this.readField(source, field, 0).catch(error => {
			if (error instanceof Unresolved) {
				return undefined;
			}
			throw error;
		});
	}

	private async findField(file: DdsFileName, field: string, from: string, depth: number): Promise<{ definition: Definition; source: string }> {
		if (depth > MAX_DEPTH) {
			throw new Unresolved(`The references of ${field} are nested too deeply.`, file);
		}
		const chosen = this.chosenSource(file);
		if (chosen && await exists(chosen)) {
			return { definition: await this.readField(chosen, field, depth), source: chosen };
		}

		// The most specific information first.
		const sources = await this.project.getDependencies(from, file.file);
		if (sources.length === 0 && from !== this.document) {
			sources.push(...await this.project.getDependencies(this.document, file.file));
		}
		if (sources.length === 0) {
			const candidates = await this.project.getCandidates(file.file);
			const sameFolder = candidates.filter(candidate => path.dirname(candidate) === path.dirname(from));
			sources.push(...(sameFolder.length > 0 ? sameFolder : candidates));
		}
		if (sources.length === 0) {
			throw new Unresolved(`No source of ${file.file} was found in the project.`, file);
		}
		if (sources.length === 1) {
			return { definition: await this.readField(sources[0], field, depth), source: sources[0] };
		}

		// Several sources are fine as long as they agree.
		const definitions = await Promise.all(sources.map(source => this.readField(source, field, depth).catch(error => {
			if (error instanceof Unresolved) {
				return undefined;
			}
			throw error;
		})));
		const [first] = definitions;
		if (first && definitions.every(other => JSON.stringify(other) === JSON.stringify(first))) {
			return { definition: first, source: sources[0] };
		}
		throw new Unresolved(`${file.file} has ${sources.length} sources that define ${field} differently.`, file);
	}

	private async readField(source: string, name: string, depth: number): Promise<Definition> {
		const dds = await this.project.parse(source);
		const self = { library: '', file: path.basename(source).split('.')[0].toUpperCase() };
		let nested: Unresolved | undefined;

		for (const format of dds.formats) {
			const field = format.fields.get(name);
			if (format.basedOn.length === 0) {
				if (field) {
					return this.readPhysicalField(source, dds, field, depth);
				}
				continue;
			}
			// A format without fields has all fields of the physical file.
			if (!field && format.fields.size > 0) {
				continue;
			}
			try {
				return await this.readLogicalField(source, format.basedOn, field, name, depth);
			} catch (error) {
				if (!(error instanceof Unresolved)) {
					throw error;
				}
				nested ??= error;
			}
		}
		throw nested ?? new Unresolved(`${name} is not in ${this.project.displayPath(source)}.`, self);
	}

	private async readPhysicalField(source: string, dds: DdsFile, field: DdsField, depth: number): Promise<Definition> {
		if (!field.isReference) {
			return toDefinition(field);
		}
		const [fieldToken = field.name, fileToken] = (getKeyword(field.keywords, 'REFFLD') ?? '').toUpperCase().split(/\s+/).filter(Boolean);
		const target = fieldToken.split('/').pop() as string;
		const file = fileToken ? parseFileName(fileToken) : dds.ref;
		if (depth > MAX_DEPTH) {
			throw new Unresolved(`The references of ${field.name} are nested too deeply.`, { library: '', file: field.name });
		}
		const base = !file || file.file === '*SRC'
			? await this.readField(source, target, depth + 1)
			: (await this.findField(file, target, source, depth + 1)).definition;
		return toDefinition(field, base);
	}

	private async readLogicalField(source: string, files: DdsFileName[], field: DdsField | undefined, name: string, depth: number): Promise<Definition> {
		const lookUp = async (target: string): Promise<Definition> => {
			let failure: unknown;
			for (const file of files) {
				try {
					return (await this.findField(file, target, source, depth + 1)).definition;
				} catch (error) {
					failure ??= error;
				}
			}
			throw failure;
		};
		if (!field) {
			return lookUp(name);
		}

		const concatenated = getKeyword(field.keywords, 'CONCAT');
		if (concatenated) {
			const parts = await Promise.all(concatenated.toUpperCase().split(/\s+/).map(lookUp));
			const length = parts.reduce((sum, part) => sum + part.length, 0);
			return toDefinition(field, { dataType: parts[0].dataType, length, decimals: 0 });
		}
		const substring = getKeyword(field.keywords, 'SST');
		if (substring) {
			const [target, start, length] = substring.toUpperCase().split(/\s+/);
			const size = Number(length) || (await lookUp(target)).length - Number(start) + 1;
			return toDefinition(field, { dataType: 'character', length: size, decimals: 0 });
		}
		return toDefinition(field, await lookUp((getKeyword(field.keywords, 'RENAME') ?? name).toUpperCase()));
	}
}

/** Applies what a field specifies itself to the definition it is based on, if any. */
function toDefinition(field: DdsField, base?: Definition): Definition {
	const override = (value: string, inherited: number): number =>
		/^[+-]\d+$/.test(value) ? inherited + Number(value) : (/^\d+$/.test(value) ? Number(value) : inherited);

	const length = override(field.length, base?.length ?? 0);
	const decimals = override(field.decimals, base?.decimals ?? 0);
	switch (field.type) {
		case '':
			if (base) {
				return { dataType: base.dataType, length, decimals };
			}
			// Without a type, decimals make a field of a physical file packed.
			return { dataType: field.decimals ? 'packed' : 'character', length, decimals };
		case 'P': return { dataType: 'packed', length, decimals };
		case 'S': return { dataType: 'zoned', length, decimals };
		case 'B': return { dataType: 'binary', length, decimals };
		case 'F': return { dataType: 'float', length, decimals };
		case 'L': return { dataType: 'date', length: 10, decimals: 0 };
		case 'T': return { dataType: 'time', length: 8, decimals: 0 };
		case 'Z': return { dataType: 'timestamp', length: 26, decimals: 0 };
		case 'J': case 'E': case 'O': case 'G': return { dataType: 'double', length, decimals: 0 };
		default: return { dataType: 'character', length, decimals: 0 };
	}
}
