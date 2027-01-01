import * as path from 'path';
import * as vscode from 'vscode';
import { DdsFileName } from './ddsFile';
import { LocalProject, LocalReferenceResolver, MissingReference } from './localReferenceResolver';
import { CatalogConnection, FieldDefinition, FieldReference, resolveFieldReferences } from './referenceResolver';

/** Where the user has said that a file is: a source in the project or a library on the IBM i. */
interface ChosenLocation {
	source?: string;
	library?: string;
}

interface LocationItem extends vscode.QuickPickItem {
	/** The file the location is for. */
	file: string;
	run: () => Promise<ChosenLocation | 'forget' | undefined>;
}

export interface LookupResult {
	definitions: Record<string, FieldDefinition>;
	/** Why there is no definition, by the key of the reference. */
	missing: Record<string, string>;
}

const STATE_KEY = 'dspfDesigner.referenceLocations';

/** What is known about the references of one open designer. */
export class ReferenceSession {
	readonly missing = new Map<string, { reference: FieldReference; file: DdsFileName }>();
	/** Files the user was already asked for. */
	readonly asked = new Set<string>();

	constructor(readonly document: vscode.Uri) { }

	/** The same file name can mean different files for display files in different folders. */
	choiceKey(file: string): string {
		return `${path.posix.dirname(this.document.path)}|${file}`;
	}
}

/**
 * Finds the definitions of referenced fields: in a location the user has chosen, in the
 * sources of the local project, or on the connected IBM i. Asks for files it cannot find.
 */
export class ReferenceLookup {
	constructor(
		private readonly state: vscode.Memento,
		private readonly getConnection: () => Promise<CatalogConnection | undefined>,
		private readonly onLocationChanged: () => void
	) { }

	async resolve(session: ReferenceSession, references: FieldReference[]): Promise<LookupResult> {
		const definitions: Record<string, FieldDefinition> = {};
		const missing = new Map<string, MissingReference>();

		if (session.document.scheme === 'file') {
			const resolver = await this.createLocalResolver(session);
			await Promise.all(references.map(async reference => {
				if (this.getChoice(session, reference.file)?.library) {
					return;
				}
				try {
					const result = await resolver.resolve(reference);
					if ('definition' in result) {
						definitions[reference.key] = result.definition;
					} else {
						missing.set(reference.key, result.missing);
					}
				} catch (error) {
					console.error('Could not read the source of a referenced field:', error);
					missing.set(reference.key, { text: `The source of ${reference.file} could not be read.`, file: reference });
				}
			}));
		}

		const remaining = references.filter(reference => !definitions[reference.key]);
		if (remaining.length > 0) {
			const remoteProblem = await this.resolveOnIbmi(session, remaining, definitions);
			for (const reference of remaining.filter(({ key }) => !definitions[key])) {
				const local = missing.get(reference.key);
				missing.set(reference.key, {
					text: [local?.text, remoteProblem ?? `${reference.field} was not found in ${reference.file} on the IBM i.`].filter(Boolean).join(' '),
					file: local?.file ?? reference
				});
			}
		}

		const result: LookupResult = { definitions, missing: {} };
		for (const reference of references) {
			const reason = definitions[reference.key] ? undefined : missing.get(reference.key);
			if (reason) {
				session.missing.set(reference.key, { reference, file: reason.file });
				result.missing[reference.key] = reason.text;
			} else {
				session.missing.delete(reference.key);
			}
		}
		return result;
	}

	/** Offers to choose the location of the files that were not found, once per file. */
	async askForMissing(session: ReferenceSession): Promise<void> {
		const files = new Map<string, FieldReference>();
		for (const { reference, file } of session.missing.values()) {
			if (!session.asked.has(file.file) && !files.has(file.file)) {
				files.set(file.file, reference);
			}
		}
		if (files.size === 0) {
			return;
		}
		files.forEach((_, file) => session.asked.add(file));

		const choose = 'Choose Location...';
		const answer = await vscode.window.showWarningMessage(
			`The type and length of some fields are unknown, because their definition was not found in: ${[...files.keys()].join(', ')}.`,
			choose
		);
		if (answer !== choose) {
			return;
		}
		let changed = false;
		for (const [file, reference] of files) {
			if (!await this.chooseLocation(session, file, reference)) {
				break;
			}
			changed = true;
		}
		if (changed) {
			this.onLocationChanged();
		}
	}

	/** Lets the user change where the definition of a field is read from. */
	async chooseForField(session: ReferenceSession, reference: FieldReference): Promise<void> {
		const file = session.missing.get(reference.key)?.file.file ?? reference.file;
		if (await this.chooseLocation(session, file, reference)) {
			this.onLocationChanged();
		}
	}

	/** The file is the one that was not found: the referenced file or one that it is based on. */
	private async chooseLocation(session: ReferenceSession, file: string, reference: FieldReference): Promise<boolean> {
		const { field } = reference;
		const items: LocationItem[] = [];

		if (session.document.scheme === 'file') {
			const project = await this.findProject(session);
			const resolver = new LocalReferenceResolver(project, session.document.fsPath, () => undefined);
			for (const source of await project.getCandidates(file)) {
				const definition = await resolver.describe(source, field).catch(() => undefined);
				items.push({
					file,
					label: `$(file) ${project.displayPath(source)}`,
					description: definition ? `${field}: ${definition.dataType} ${definition.length},${definition.decimals}` : `${field} not found`,
					run: async () => ({ source })
				});
			}
			items.push({
				file,
				label: '$(folder-opened) Browse for the source...',
				run: async () => {
					const selected = await vscode.window.showOpenDialog({
						title: `Source of ${file}`,
						openLabel: 'Use as Source',
						defaultUri: vscode.Uri.file(project.sourceRoot)
					});
					return selected?.[0] ? { source: selected[0].fsPath } : undefined;
				}
			});
		}
		if (await this.getConnection().catch(() => undefined)) {
			// The catalog of the IBM i has the fields of the referenced file itself.
			items.push({
				file: reference.file,
				label: '$(server) Use the object on the IBM i (*LIBL or a library)...',
				run: async () => {
					const library = await vscode.window.showInputBox({
						title: `Library of ${reference.file}`,
						prompt: 'Name of a library, *LIBL or *CURLIB',
						value: this.getChoice(session, reference.file)?.library ?? '*LIBL',
						validateInput: value => /^(?:\*LIBL|\*CURLIB|[^\s'"/*()]{1,10})$/i.test(value.trim())
							? undefined
							: 'Enter the name of a library, *LIBL or *CURLIB.'
					});
					return library ? { library: library.trim().toUpperCase() } : undefined;
				}
			});
		}
		for (const name of new Set([file, reference.file])) {
			const current = this.getChoice(session, name);
			if (current) {
				items.push({
					file: name,
					label: `$(discard) Search for ${name} automatically`,
					description: `now ${current.library ?? current.source}`,
					run: async () => 'forget'
				});
			}
		}
		if (items.length === 0) {
			vscode.window.showInformationMessage('Connect to an IBM i with "Code for IBM i" to choose a library.');
			return false;
		}

		const item = await vscode.window.showQuickPick(items, { title: `Where is ${file} defined?`, matchOnDescription: true });
		const location = await item?.run();
		if (!item || !location) {
			return false;
		}
		const choices = { ...this.state.get<Record<string, ChosenLocation>>(STATE_KEY, {}) };
		if (location === 'forget') {
			delete choices[session.choiceKey(item.file)];
		} else {
			choices[session.choiceKey(item.file)] = location;
		}
		await this.state.update(STATE_KEY, choices);
		return true;
	}

	/** Adds the definitions that are found; returns why the IBM i could not be asked, if so. */
	private async resolveOnIbmi(session: ReferenceSession, references: FieldReference[], definitions: Record<string, FieldDefinition>): Promise<string | undefined> {
		try {
			const connection = await this.getConnection();
			if (!connection) {
				return 'There is no connection to an IBM i.';
			}
			const found = await resolveFieldReferences(connection, references.map(reference => ({
				...reference,
				library: this.getChoice(session, reference.file)?.library ?? reference.library
			})));
			for (const [key, definition] of Object.entries(found)) {
				if (definition) {
					definitions[key] = definition;
				}
			}
			return undefined;
		} catch (error) {
			console.error('Could not resolve referenced fields on the IBM i:', error);
			return 'The IBM i could not be asked for it.';
		}
	}

	private getChoice(session: ReferenceSession, file: string): ChosenLocation | undefined {
		return this.state.get<Record<string, ChosenLocation>>(STATE_KEY, {})[session.choiceKey(file)];
	}

	private findProject(session: ReferenceSession): Promise<LocalProject> {
		const document = session.document.fsPath;
		const folder = vscode.workspace.getWorkspaceFolder(session.document)?.uri.fsPath ?? path.dirname(document);
		return LocalProject.find(document, folder);
	}

	private async createLocalResolver(session: ReferenceSession): Promise<LocalReferenceResolver> {
		return new LocalReferenceResolver(
			await this.findProject(session),
			session.document.fsPath,
			file => this.getChoice(session, file.file)?.source
		);
	}
}
