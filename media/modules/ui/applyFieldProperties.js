export function applyFieldProperties({
    field,
    Logger,
    getSelectedField,
    setSelectedField,
    getFields,
    getCurrentRecord,
    getCurrentDocument,
    setCurrentDocument,
    applyColorChanges,
    getAttributeCheckboxMap,
    transferIndicators,
    KEYWORD_ATTRIBUTE_ALLOW_LIST,
    updateFieldInDds,
    parseDspfFields,
    updateSourceViewUI,
    vscode,
    showFieldProperties,
    selectField
}) {
    try {
        const selectedField = getSelectedField ? getSelectedField() : null;
        const fields = getFields ? getFields() : [];
        const currentRecord = getCurrentRecord ? getCurrentRecord() : null;

        if (selectedField && selectedField.id === field.id) {
            if (selectedField.indicators) {
                field.indicators = selectedField.indicators;
            }
            if (selectedField.fieldIndicatorsModified) {
                field.fieldIndicatorsModified = selectedField.fieldIndicatorsModified;
            }
            if (selectedField.colorIndicatorsModified) {
                field.colorIndicatorsModified = selectedField.colorIndicatorsModified;
            }
            if (selectedField.attributeIndicatorsModified) {
                field.attributeIndicatorsModified = selectedField.attributeIndicatorsModified;
            }
            if (selectedField.dftvalIndicatorsModified) {
                field.dftvalIndicatorsModified = selectedField.dftvalIndicatorsModified;
            }
            if (selectedField.errmsgIndicatorsModified) {
                field.errmsgIndicatorsModified = selectedField.errmsgIndicatorsModified;
            }
            if (selectedField.errmsgIndicators) {
                field.errmsgIndicators = JSON.parse(JSON.stringify(selectedField.errmsgIndicators));
            }
        }

        const oldField = {
            ...field,
            attributes: field.attributes ? { ...field.attributes } : undefined,
            colorIndicators: field.colorIndicators ? JSON.parse(JSON.stringify(field.colorIndicators)) : undefined,
            attributeIndicators: field.attributeIndicators ? JSON.parse(JSON.stringify(field.attributeIndicators)) : undefined,
            checkOptions: field.checkOptions ? { ...field.checkOptions } : undefined,
            checkIndicators: field.checkIndicators ? JSON.parse(JSON.stringify(field.checkIndicators)) : undefined,
            keywordIndicators: field.keywordIndicators ? JSON.parse(JSON.stringify(field.keywordIndicators)) : undefined,
            edtcde: field.edtcde ? { ...field.edtcde } : undefined,
            edtwrd: field.edtwrd ? { ...field.edtwrd } : undefined,
            edtmsk: field.edtmsk ? { ...field.edtmsk } : undefined,
            text: field.text ? JSON.parse(JSON.stringify(field.text)) : undefined,
            dft: field.dft ? { ...field.dft } : undefined,
                values: field.values,
            dftval: field.dftval ? { ...field.dftval } : undefined,
                dftvalIndicators: field.dftvalIndicators ? JSON.parse(JSON.stringify(field.dftvalIndicators)) : undefined,
                reffld: field.reffld ? { ...field.reffld } : undefined,
                errmsg: field.errmsg ? JSON.parse(JSON.stringify(field.errmsg)) : undefined,
                errmsgIndicators: field.errmsgIndicators ? JSON.parse(JSON.stringify(field.errmsgIndicators)) : undefined
        };

        Logger.debug('Applying properties to field:', oldField.name);

        if (field.type === 'keyword' || field.isKeyword) {
            field.row = parseInt(document.getElementById('prop-row').value);
            field.col = parseInt(document.getElementById('prop-col').value);

            applyColorChanges(field);

            const attributeMap = getAttributeCheckboxMap(KEYWORD_ATTRIBUTE_ALLOW_LIST);

            if (!field.attributes) {
                field.attributes = {};
            }

            const selectedKeywordAttrs = [];
            for (const [attrName, checkboxId] of Object.entries(attributeMap)) {
                const checkbox = document.getElementById(checkboxId);
                if (checkbox && checkbox.checked) {
                    field.attributes[attrName] = true;
                    selectedKeywordAttrs.push(attrName);
                } else {
                    delete field.attributes[attrName];
                    Logger.debug(`Attribute ${attrName} removed from keyword ${field.name}`);
                }
            }

            transferIndicators({
                kind: 'attr',
                keys: selectedKeywordAttrs,
                field: field,
                fieldType: 'keyword',
                attrFormat: 'individual'
            });

            if (Object.keys(field.attributes).length === 0) {
                delete field.attributes;
            }

            transferIndicators({
                kind: 'keyword',
                keys: [field.name],
                field: field,
                fieldType: 'keyword'
            });

            Logger.debug('Old keyword:', oldField);
            Logger.debug('New keyword:', field);

            updateFieldInDds(field, oldField);

            const latestDocument = getCurrentDocument ? getCurrentDocument() : '';
            parseDspfFields(latestDocument);

            const updatedField = fields.find(f => f.name === field.name && f.record === currentRecord);
            if (updatedField) {
                if (setSelectedField) {
                    setSelectedField(updatedField);
                }
                selectField(updatedField);
                showFieldProperties(updatedField);
                Logger.debug('Re-selected keyword after re-parse:', updatedField.name);
            }

            updateSourceViewUI({
                Logger,
                vscode,
                getCurrentDocument,
                setCurrentDocument,
                getCurrentRecord,
                parseDspfFields
            });
            Logger.debug('Source view synchronized after keyword update');

            vscode.postMessage({
                type: 'applyChangesSuccess',
                message: `Keyword "${field.name}" updated successfully`
            });

            showFieldProperties(field);

            Logger.success('Keyword properties applied and DDS updated');
            return;
        }

        if (field.type !== 'constant') {
            const nameInput = document.getElementById('prop-name');
            if (nameInput) {
                const newName = nameInput.value.trim().toUpperCase();

                Logger.debug('Name validation - Field ID:', field.id, 'Old name:', oldField.name, 'New name:', newName, 'Current record:', currentRecord);

                if (!newName) {
                    alert('Field name cannot be empty.');
                    return;
                }

                if (newName !== oldField.name) {
                    Logger.debug('Name changed, checking for duplicates...');
                    Logger.debug('Current record:', currentRecord);
                    Logger.debug('All fields:', fields.map(f => `${f.name} (record: ${f.record || 'undefined'})`));

                    const fieldsInCurrentRecord = fields.filter(f => {
                        return f.record === currentRecord || (!f.record && currentRecord);
                    });

                    const duplicateField = fieldsInCurrentRecord.find(f =>
                        f.id !== field.id &&
                        f.name === newName
                    );

                    Logger.debug('Duplicate field found:', duplicateField);

                    if (duplicateField) {
                        vscode.postMessage({
                            type: 'error',
                            message: `A field with the name "${newName}" already exists in record "${currentRecord}".`
                        });

                        nameInput.value = oldField.name;
                        return;
                    }
                }

                field.name = newName;
            }
        }

        field.row = parseInt(document.getElementById('prop-row').value);
        field.col = parseInt(document.getElementById('prop-col').value);
        field.length = parseInt(document.getElementById('prop-length').value) || null;

        if (field.type !== 'constant') {
            const decimalsInput = document.getElementById('prop-decimals');
            if (decimalsInput) {
                field.decimals = (field.dataType === 'double') ? 0 : (parseInt(decimalsInput.value) || 0);
            }
        }

        if (field.type !== 'constant') {
            const usageSelect = document.getElementById('prop-usage');
            if (usageSelect) {
                field.usage = usageSelect.value;
                Logger.debug('Usage updated to:', field.usage);
            }

            const typeSelect = document.getElementById('prop-type');
            if (typeSelect) {
                field.dataType = typeSelect.value;
                Logger.debug('Data type updated to:', field.dataType);
                if (field.dataType === 'date') {
                    field.length = 10;
                    field.decimals = 0;
                    delete field.shift;
                    delete field.precision;
                } else if (field.dataType === 'time') {
                    field.length = 8;
                    field.decimals = 0;
                    delete field.shift;
                    delete field.precision;
                } else if (field.dataType === 'timestamp') {
                    field.length = 26;
                    field.decimals = 0;
                    delete field.shift;
                    delete field.precision;
                }
            }

            if (field.dataType === 'reference') {
                // The panel shows the length and decimals of the referenced field; they are not in the source.
                const wasReference = oldField.dataType === 'reference';
                field.length = wasReference ? oldField.length : 0;
                field.decimals = wasReference ? oldField.decimals : 0;
            } else {
                delete field.referenceOverride;
            }

            const shiftSelect = document.getElementById('prop-shift');
            const isShiftReadOnlyForZonedOutputOnly = field.dataType === 'zoned' && field.usage === 'O';

            if (shiftSelect) {
                if (field.dataType === 'float') {
                    field.precision = shiftSelect.value;
                    Logger.debug('Precision updated to:', field.precision);
                } else if (field.dataType === 'zoned' || field.dataType === 'double') {
                    if (isShiftReadOnlyForZonedOutputOnly) {
                        Logger.debug('Shift not updated from UI because it is controlled by EDTCDE for zoned Output fields');
                    } else {
                        const selectedShift = shiftSelect.value ? shiftSelect.value.trim() : '';
                        if (selectedShift) {
                            field.shift = selectedShift;
                        } else {
                            delete field.shift;
                        }
                        Logger.debug('Shift updated to:', field.shift || '(none)');
                    }
                }
            }
        }

        if (field.type === 'constant') {
            field.value = document.getElementById('prop-value').value;
        }

        applyColorChanges(field);

        if (field.type === 'constant' || field.type !== 'keyword') {
            const attributeMap = getAttributeCheckboxMap();

            if (!field.attributes) {
                field.attributes = {};
            }

            const selectedAttrs = [];
            for (const [attrName, checkboxId] of Object.entries(attributeMap)) {
                const checkbox = document.getElementById(checkboxId);
                if (checkbox && checkbox.checked) {
                    field.attributes[attrName] = true;
                    selectedAttrs.push(attrName);
                } else {
                    delete field.attributes[attrName];
                    Logger.debug(`Attribute ${attrName} removed from field ${field.name}`);
                }
            }

            const hasSingleGroupedDspatr = field.hasGroupedDspatr &&
                Array.isArray(field.dspatrGroups) &&
                field.dspatrGroups.length === 1 &&
                field.dspatrGroups[0].attributes.length > 1;
            const attrIndicatorsModified = transferIndicators({
                kind: 'attr',
                keys: selectedAttrs,
                field: field,
                fieldType: 'field',
                attrFormat: 'individual'
            });

            if (Object.keys(field.attributes).length === 0) {
                delete field.attributes;
            }

            if (hasSingleGroupedDspatr && !attrIndicatorsModified) {
                const oldAttrSet = new Set(Object.keys(oldField.attributes || {}).filter(k => oldField.attributes[k]));
                const newAttrSet = new Set(Object.keys(field.attributes || {}).filter(k => field.attributes[k]));

                const setsAreDifferent = oldAttrSet.size !== newAttrSet.size ||
                    [...oldAttrSet].some(attr => !newAttrSet.has(attr));

                if (setsAreDifferent) {
                    field.attributeIndicatorsModified = true;
                    Logger.debug('Grouped DSPATR format detected attribute changes, will regenerate line');
                }
            }
        }

        const isCharCheck = ['character', 'double', 'date', 'time', 'timestamp'].includes(field.dataType);
        const isNumericCheck = ['packed', 'zoned', 'float'].includes(field.dataType);
        if (field.type !== 'constant' && field.usage !== 'O' && (isCharCheck || isNumericCheck)) {
            const newCheckOptions = {};
            const applyCheckValue = (id, code) => {
                const el = document.getElementById(id);
                if (el && el.checked) {newCheckOptions[code] = true;}
            };
            if (isCharCheck) {
                applyCheckValue('check-me', 'ME');
                applyCheckValue('check-er', 'ER');
                applyCheckValue('check-mf', 'MF');
                applyCheckValue('check-fe', 'FE');
                applyCheckValue('check-rb', 'RB');
                applyCheckValue('check-rz', 'RZ');
                applyCheckValue('check-rl', 'RL');
                applyCheckValue('check-lc', 'LC');
            }
            if (isNumericCheck) {
                applyCheckValue('check-num-me', 'ME');
                applyCheckValue('check-num-er', 'ER');
                applyCheckValue('check-num-mf', 'MF');
                applyCheckValue('check-num-fe', 'FE');
                applyCheckValue('check-num-rb', 'RB');
                applyCheckValue('check-num-rz', 'RZ');
                applyCheckValue('check-num-rl', 'RL');
            }

            if (Object.keys(newCheckOptions).length > 0) {
                field.checkOptions = newCheckOptions;
            } else {
                delete field.checkOptions;
            }

            const allowedIndicatorCodes = ['ME', 'ER'];
            let checkIndicatorsModified = false;
            if (!field.checkIndicators) {field.checkIndicators = {};}
            allowedIndicatorCodes.forEach(code => {
                if (selectedField && selectedField.checkIndicators && selectedField.checkIndicators[code]) {
                    field.checkIndicators[code] = selectedField.checkIndicators[code];
                    checkIndicatorsModified = true;
                    Logger.debug(`Transferred CHECK(${code}) indicators from selectedField:`, field.checkIndicators[code]);
                } else if (field.checkIndicators[code] && !(newCheckOptions && newCheckOptions[code])) {
                    delete field.checkIndicators[code];
                    checkIndicatorsModified = true;
                }
            });
            Object.keys(field.checkIndicators).forEach(code => {
                if (!newCheckOptions[code]) {delete field.checkIndicators[code];}
            });
            if (Object.keys(field.checkIndicators).length === 0) {
                delete field.checkIndicators;
            }
            if (checkIndicatorsModified) {
                field.checkIndicatorsModified = true;
            }
        } else if (oldField.dataType !== field.dataType || oldField.usage !== field.usage) {
            delete field.checkOptions;
            delete field.checkIndicators;
        }

        const valuesEnabledCheckbox = document.getElementById('prop-values-enabled');
        const valuesListInput = document.getElementById('prop-values-list');
        const valuesIsCharType = ['character', 'double'].includes(field.dataType);
        const valuesIsNumericType = ['numeric', 'zoned', 'packed', 'float', 'binary'].includes(field.dataType);
        // What the panel does not offer for this kind of field is not changed.
        const isSameKind = oldField.dataType === field.dataType && oldField.usage === field.usage;
        const oldValues = oldField.values || '';
        const shownValues = (oldValues.match(/'(?:''|[^'])*'/g) || []).map(token => token.slice(1, -1).replace(/''/g, "'"));
        const valuesAreUnchanged = Boolean(valuesEnabledCheckbox && valuesListInput && valuesEnabledCheckbox.checked)
            && oldValues !== ''
            && valuesListInput.value === (shownValues.length > 0 ? shownValues.join('\n') : oldValues);
        const canUseValues = field.type !== 'constant'
            && field.type !== 'keyword'
            && !field.isKeyword
            && (field.usage === 'I' || field.usage === 'B')
            && (valuesIsCharType || valuesIsNumericType);

        if (canUseValues ? valuesAreUnchanged : isSameKind) {
            field.values = oldField.values;
        } else if (canUseValues && valuesEnabledCheckbox && valuesEnabledCheckbox.checked && valuesListInput) {
            const rawInput = valuesListInput.value;
            if (rawInput) {
                const hasQuotedTokens = /'(?:''|[^'])*'/.test(rawInput);
                if (hasQuotedTokens) {
                    const quotedTokens = rawInput.match(/'(?:''|[^'])*'/g) || [];
                    field.values = quotedTokens.join(' ');
                } else if (valuesIsNumericType && /^[\s\d+.,-]+$/.test(rawInput)) {
                    field.values = rawInput.trim().split(/\s+/).join(' ');
                } else {
                    const lines = rawInput
                        .split(/\r?\n/)
                        .filter(value => value.length > 0)
                        .map(value => value.trim() || value) // a blank can be an allowed value
                        .map(value => `'${value.replace(/'/g, "''")}'`);

                    if (lines.length > 0) {
                        field.values = lines.join(' ');
                    } else {
                        delete field.values;
                    }
                }
            } else {
                delete field.values;
            }
        } else {
            delete field.values;
        }

        if (field.type !== 'constant') {
            const dftCheckbox = document.getElementById('prop-dft-enabled');
            const dftValueInput = document.getElementById('prop-dft-value');

            if (dftCheckbox && dftCheckbox.checked && dftValueInput) {
                const dftValue = dftValueInput.value.trim();
                if (dftValue) {
                    field.dft = { value: dftValue };
                    Logger.debug(`DFT set to '${dftValue}' for field ${field.name}`);
                } else {
                    delete field.dft;
                }
            } else {
                delete field.dft;
            }
        } else {
            delete field.dft;
        }

        const cntfldCheckbox = document.getElementById('prop-cntfld-enabled');
        const cntfldValueInput = document.getElementById('prop-cntfld-value');
        const canUseCntfld = field.type !== 'constant'
            && field.type !== 'keyword'
            && !field.isKeyword
            && field.dataType === 'character'
            && (field.usage === 'I' || field.usage === 'B');

        if (canUseCntfld && cntfldCheckbox && cntfldCheckbox.checked && cntfldValueInput) {
            const rawValue = cntfldValueInput.value.trim();
            if (/^\d{1,3}$/.test(rawValue)) {
                field.cntfld = { value: rawValue.padStart(3, '0') };
                Logger.debug(`CNTFLD set to '${field.cntfld.value}' for field ${field.name}`);
            } else {
                Logger.warn(`Invalid CNTFLD value for field ${field.name}: "${rawValue}"`);
                vscode.postMessage({
                    type: 'applyChangesError',
                    message: 'CNTFLD debe tener exactamente 3 digitos (001-999).'
                });
                return;
            }
        } else {
            delete field.cntfld;
        }

        if (field.type !== 'constant' && (field.usage === 'O' || field.usage === 'B')) {
            const dftvalCheckbox = document.getElementById('prop-dftval-enabled');
            const dftvalValueInput = document.getElementById('prop-dftval-value');

            if (dftvalCheckbox && dftvalCheckbox.checked && dftvalValueInput) {
                const dftvalValue = dftvalValueInput.value.trim();
                if (dftvalValue) {
                    field.dftval = { value: dftvalValue };
                    Logger.debug(`DFTVAL set to '${dftvalValue}' for field ${field.name}`);

                    if (selectedField && selectedField.dftvalIndicators) {
                        field.dftvalIndicators = selectedField.dftvalIndicators;
                        Logger.debug('Transferred DFTVAL indicators from selectedField:', field.dftvalIndicators);
                    }
                } else {
                    delete field.dftval;
                    delete field.dftvalIndicators;
                }
            } else {
                delete field.dftval;
                delete field.dftvalIndicators;
            }
        } else {
            delete field.dftval;
            delete field.dftvalIndicators;
        }

        const edtcdeEnabledCheckbox = document.getElementById('prop-edtcde-enabled');
        const edtcdeValueSelect = document.getElementById('prop-edtcde-value');
        const edtcdeReplaceSelect = document.getElementById('prop-edtcde-replace-leading-zeros-with');
        const isNumericType = ['numeric', 'zoned', 'packed', 'float', 'binary'].includes(field.dataType);
        const canUseEdtcde = field.type !== 'constant' && (field.usage === 'O' || field.usage === 'B') && isNumericType;

        if (canUseEdtcde && edtcdeEnabledCheckbox && edtcdeEnabledCheckbox.checked && edtcdeValueSelect) {
            const selectedEdtcde = edtcdeValueSelect.value.trim().toUpperCase();
            if (selectedEdtcde) {
                const replacement = edtcdeReplaceSelect ? edtcdeReplaceSelect.value.trim() : '';
                field.edtcde = { value: selectedEdtcde };
                if ((replacement === '*' || replacement === '$') && selectedEdtcde !== 'Z') {
                    field.edtcde.replaceLeadingZerosWith = replacement;
                } else {
                    delete field.edtcde.replaceLeadingZerosWith;
                }
            } else {
                delete field.edtcde;
            }
        } else if (field.dataType !== 'reference') {
            delete field.edtcde;
        }

        const edtwrdEnabledCheckbox = document.getElementById('prop-edtwrd-enabled');
        const edtwrdValueInput = document.getElementById('prop-edtwrd-value');
        const edtmskEnabledCheckbox = document.getElementById('prop-edtmsk-enabled');
        const edtmskValueInput = document.getElementById('prop-edtmsk-value');

        const canUseEditKeywords = field.type !== 'constant' && (field.usage === 'O' || field.usage === 'B') && isNumericType;

        if (canUseEditKeywords && edtwrdEnabledCheckbox && edtwrdEnabledCheckbox.checked && edtwrdValueInput) {
            const edtwrdValue = edtwrdValueInput.value;
            if (edtwrdValue.length > 0) {
                field.edtwrd = { value: edtwrdValue };
            } else {
                delete field.edtwrd;
            }
        } else if (field.dataType !== 'reference') {
            delete field.edtwrd;
        }

        if (canUseEditKeywords && edtmskEnabledCheckbox && edtmskEnabledCheckbox.checked && edtmskValueInput) {
            const edtmskValue = edtmskValueInput.value;
            if (edtmskValue.length > 0) {
                field.edtmsk = { value: edtmskValue };
            } else {
                delete field.edtmsk;
            }
        } else if (field.dataType !== 'reference') {
            delete field.edtmsk;
        }

        const msgidEnabledCheckbox = document.getElementById('prop-msgid-enabled');
        const msgidPrefixInput = document.getElementById('prop-msgid-prefix');
        const msgidIdentifierInput = document.getElementById('prop-msgid-identifier');
        const msgidFileInput = document.getElementById('prop-msgid-file');
        const msgidLibraryInput = document.getElementById('prop-msgid-library');
        const previousMsgid = oldField.msgid || null;
        const isTextType = ['character', 'double'].includes(field.dataType);
        const isNumericMsgidType = ['numeric', 'zoned', 'packed', 'float', 'binary'].includes(field.dataType);
        const isReferenceMsgidType = field.dataType === 'reference';
        const canUseMsgid = field.type !== 'constant'
            && field.type !== 'keyword'
            && !field.isKeyword
            && (field.usage === 'O' || field.usage === 'B')
            && (isTextType || isNumericMsgidType || isReferenceMsgidType);
        const getLimitedMsgidValue = (input, maxLength) => input
            ? input.value.trim().toUpperCase().slice(0, maxLength)
            : '';

        if (canUseMsgid && msgidEnabledCheckbox && msgidEnabledCheckbox.checked) {
            const prefix = getLimitedMsgidValue(msgidPrefixInput, 3);
            const messageId = getLimitedMsgidValue(msgidIdentifierInput, 4);
            const file = getLimitedMsgidValue(msgidFileInput, 10);
            const library = getLimitedMsgidValue(msgidLibraryInput, 10);

            if (prefix && messageId) {
                const nextMsgid = {
                    prefix,
                    messageId,
                    file,
                    library
                };

                // Preserve multiline/raw formatting when MSGID semantic values are unchanged.
                const sameAsPrevious = previousMsgid
                    && previousMsgid.prefix === prefix
                    && previousMsgid.messageId === messageId
                    && (previousMsgid.file || '') === file
                    && (previousMsgid.library || '') === library;

                if (sameAsPrevious) {
                    if (typeof previousMsgid.raw === 'string' && previousMsgid.raw.trim().length > 0) {
                        nextMsgid.raw = previousMsgid.raw;
                    }
                    if (Array.isArray(previousMsgid.rawLines) && previousMsgid.rawLines.length > 0) {
                        nextMsgid.rawLines = previousMsgid.rawLines.slice();
                    }
                }

                field.msgid = nextMsgid;
            } else {
                delete field.msgid;
            }
        } else {
            delete field.msgid;
        }

        const errmsgEnabledCheckbox = document.getElementById('prop-errmsg-enabled');
        const errmsgValueInput = document.getElementById('prop-errmsg-value');
        const errmsgEnabled = Boolean(errmsgEnabledCheckbox && errmsgEnabledCheckbox.checked);
        const previousErrmsg = oldField.errmsg || null;
        const canUseErrmsg = field.type !== 'constant'
            && field.type !== 'keyword'
            && !field.isKeyword
            && ['I', 'O', 'B'].includes(field.usage || '');

        if (canUseErrmsg && errmsgEnabled && errmsgValueInput) {
            const normalizedValue = String(errmsgValueInput.value || '').replace(/\r/g, '');
            const semanticValue = normalizedValue.replace(/\n/g, '');

            if (semanticValue.length > 0) {
                const nextErrmsg = { value: normalizedValue };
                const previousValue = previousErrmsg && typeof previousErrmsg.value === 'string'
                    ? previousErrmsg.value
                    : '';

                const sameAsPrevious = previousErrmsg
                    && previousValue.replace(/\n/g, '') === semanticValue;

                if (sameAsPrevious) {
                    if (typeof previousErrmsg.raw === 'string' && previousErrmsg.raw.trim().length > 0) {
                        nextErrmsg.raw = previousErrmsg.raw;
                    }
                    if (Array.isArray(previousErrmsg.rawLines) && previousErrmsg.rawLines.length > 0) {
                        nextErrmsg.rawLines = previousErrmsg.rawLines.slice();
                    }
                }

                field.errmsg = nextErrmsg;
            } else {
                delete field.errmsg;
                delete field.errmsgIndicators;
                field.errmsgIndicatorsModified = true;
            }
        } else {
            delete field.errmsg;
            delete field.errmsgIndicators;
            field.errmsgIndicatorsModified = true;
        }

        const reffldEnabledCheckbox = document.getElementById('prop-reffld-enabled');
        const reffldFormatInput = document.getElementById('prop-reffld-format');
        const reffldFieldNameInput = document.getElementById('prop-reffld-fieldname');
        const reffldFileInput = document.getElementById('prop-reffld-file');
        const reffldLibraryInput = document.getElementById('prop-reffld-library');
        const previousReffld = oldField.reffld || null;
        const isTextTypeReffld = ['character', 'double'].includes(field.dataType);
        const isNumericTypeReffld = ['numeric', 'zoned', 'packed', 'float', 'binary'].includes(field.dataType);
        const isReferenceTypeReffld = field.dataType === 'reference';
        const canUseReffld = field.type !== 'constant'
            && field.type !== 'keyword'
            && !field.isKeyword
            && (isTextTypeReffld || isNumericTypeReffld || isReferenceTypeReffld);

        // Helper: extract format/field/file/library from a raw REFFLD string.
        const parseReffldRaw = (raw) => {
            const tokens = (raw || '')
                .trim()
                .split(/\s+/)
                .map(token => token.trim())
                .filter(token => token.length > 0 && token !== '+' && token !== '-');
            const firstToken = tokens[0] || '';
            let formatName = '';
            let fieldName = firstToken;
            if (firstToken.includes('/')) {
                const splitFirst = firstToken.split('/');
                formatName = splitFirst[0] || '';
                fieldName = splitFirst[1] || '';
            }
            let file = '', library = '';
            const sourceToken = tokens.find((token, index) => index > 0 && token.includes('/')) || tokens[1] || '';
            if (sourceToken) {
                const slashIdx = sourceToken.indexOf('/');
                if (slashIdx >= 0) {
                    library = sourceToken.substring(0, slashIdx);
                    file = sourceToken.substring(slashIdx + 1);
                } else {
                    file = sourceToken;
                }
            }
            return { formatName, fieldName, file, library };
        };

        if (canUseReffld && reffldEnabledCheckbox && reffldEnabledCheckbox.checked) {
            const formatName = reffldFormatInput ? reffldFormatInput.value.trim().toUpperCase().slice(0, 10) : '';
            const fieldName = reffldFieldNameInput ? reffldFieldNameInput.value.trim().toUpperCase().slice(0, 10) : '';
            const refFile = reffldFileInput ? reffldFileInput.value.trim().toUpperCase().slice(0, 10) : '';
            const refLibrary = reffldLibraryInput ? reffldLibraryInput.value.trim().toUpperCase().slice(0, 10) : '';

            if (fieldName) {
                // Determine previous parsed values for preservation check
                let prevParsed = { formatName: '', fieldName: '', file: '', library: '' };
                if (previousReffld) {
                    if (previousReffld.fieldName !== undefined) {
                        const prevFieldName = previousReffld.fieldName || '';
                        if (previousReffld.formatName !== undefined) {
                            prevParsed = {
                                formatName: previousReffld.formatName || '',
                                fieldName: prevFieldName,
                                file: previousReffld.file || '',
                                library: previousReffld.library || ''
                            };
                        } else if (prevFieldName.includes('/')) {
                            const splitFirst = prevFieldName.split('/');
                            prevParsed = {
                                formatName: splitFirst[0] || '',
                                fieldName: splitFirst[1] || '',
                                file: previousReffld.file || '',
                                library: previousReffld.library || ''
                            };
                        } else {
                            prevParsed = {
                                formatName: '',
                                fieldName: prevFieldName,
                                file: previousReffld.file || '',
                                library: previousReffld.library || ''
                            };
                        }
                    } else {
                        prevParsed = parseReffldRaw(previousReffld.raw || '');
                    }
                }

                const sameAsPrevious = previousReffld
                    && prevParsed.formatName === formatName
                    && prevParsed.fieldName === fieldName
                    && prevParsed.file === refFile
                    && prevParsed.library === refLibrary;

                const nextReffld = { formatName, fieldName, file: refFile, library: refLibrary };

                if (sameAsPrevious) {
                    if (typeof previousReffld.raw === 'string') { nextReffld.raw = previousReffld.raw; }
                    if (Array.isArray(previousReffld.rawLines)) { nextReffld.rawLines = previousReffld.rawLines.slice(); }
                }

                field.reffld = nextReffld;
                const reffldFirstToken = formatName ? `${formatName}/${fieldName}` : fieldName;
                Logger.debug(`REFFLD set to ${reffldFirstToken}${refFile ? ' ' + (refLibrary ? refLibrary + '/' : '') + refFile : ''} for field ${field.name}`);
            } else {
                delete field.reffld;
            }
        } else {
            delete field.reffld;
        }

        const textEnabledCheckbox = document.getElementById('prop-text-enabled');
        const textValueInput = document.getElementById('prop-text-value');
        const previousText = oldField.text || null;
        const canUseText = field.type !== 'keyword' && !field.isKeyword;

        const limitTextTo50 = (value) => {
            const source = String(value || '').replace(/\r/g, '');
            let limited = '';
            let count = 0;
            for (const ch of source) {
                if (ch === '\n') {
                    limited += ch;
                    continue;
                }
                if (count >= 50) {
                    break;
                }
                limited += ch;
                count += 1;
            }
            return limited;
        };

        if (canUseText && textEnabledCheckbox && textEnabledCheckbox.checked && textValueInput) {
            const limitedValue = limitTextTo50(textValueInput.value);
            const semanticValue = limitedValue.replace(/\n/g, '');

            if (semanticValue.length > 0) {
                const nextText = { value: limitedValue };
                const previousValue = previousText && typeof previousText.value === 'string'
                    ? previousText.value
                    : '';

                // Preserve exact raw multiline layout when semantic content is unchanged.
                const sameAsPrevious = previousText
                    && previousValue.replace(/\n/g, '') === semanticValue;

                if (sameAsPrevious) {
                    if (typeof previousText.raw === 'string' && previousText.raw.trim().length > 0) {
                        nextText.raw = previousText.raw;
                    }
                    if (Array.isArray(previousText.rawLines) && previousText.rawLines.length > 0) {
                        nextText.rawLines = previousText.rawLines.slice();
                    }
                }

                field.text = nextText;
            } else {
                delete field.text;
            }
        } else {
            delete field.text;
        }

        const edtcdeForShift = field.edtcde && field.edtcde.value
            ? String(field.edtcde.value).trim().toUpperCase()
            : '';
        const edtcdeCodesThatForceYShift = ['1', '2', '3', 'A', 'B', 'C', 'D', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q'];
        const editKeywordOf = ({ edtcde, edtwrd }) => (edtcde && edtcde.value) || (edtwrd && edtwrd.value) || '';
        const affectsShift = oldField.dataType !== field.dataType
            || oldField.usage !== field.usage
            || editKeywordOf(oldField) !== editKeywordOf(field);
        const appliesAutoShiftRule = affectsShift
            && field.type !== 'constant'
            && field.dataType === 'zoned'
            && (field.usage === 'O' || field.usage === 'B');

        if (appliesAutoShiftRule) {
            if (field.usage === 'B' && editKeywordOf(field)) {
                field.shift = 'Y';
                Logger.debug('Shift forced to Y: a zoned Both field can only be edited with it');
            } else if (edtcdeForShift === 'Z') {
                delete field.shift;
                Logger.debug('Shift cleared for EDTCDE(Z) on zoned Output/Both field');
            } else if (edtcdeCodesThatForceYShift.includes(edtcdeForShift)) {
                field.shift = 'Y';
                Logger.debug(`Shift forced to Y for EDTCDE(${edtcdeForShift}) on zoned Output/Both field`);
            } else if (field.usage === 'B' && !field.shift) {
                field.shift = 'S';
                Logger.debug('Shift defaulted to S for zoned Both field without EDTCDE override');
            } else if (field.usage === 'O') {
                delete field.shift;
                Logger.debug('Shift cleared by default for zoned Output field without EDTCDE override');
            }
        }

        Logger.debug('Old field:', oldField);
        Logger.debug('New field:', field);

        const positionChanged = oldField.row !== field.row || oldField.col !== field.col;
        const nameChanged = oldField.name !== field.name;
        const indicatorsModified = Boolean(
            field.colorIndicatorsModified ||
            field.attributeIndicatorsModified ||
            field.keywordIndicatorsModified ||
            field.fieldIndicatorsModified ||
            field.dftvalIndicatorsModified ||
            field.errmsgIndicatorsModified
        );

        const oldColors = JSON.stringify(oldField.colors || [oldField.color].filter(Boolean));
        const newColors = JSON.stringify(field.colors || [field.color].filter(Boolean));
        const colorChanged = oldColors !== newColors;

        const oldAttrs = JSON.stringify(oldField.attributes || {});
        const newAttrs = JSON.stringify(field.attributes || {});
        const attributesChanged = oldAttrs !== newAttrs;

        const usageChanged = oldField.usage !== field.usage;

        const dataTypeChanged = oldField.dataType !== field.dataType;
        const lengthChanged = oldField.length !== field.length;
        const decimalsChanged = oldField.decimals !== field.decimals;
        const shiftChanged = (field.dataType === 'zoned' || field.dataType === 'double') && oldField.shift !== field.shift;
        const precisionChanged = field.dataType === 'float' && oldField.precision !== field.precision;
        const checkOptionsChanged = JSON.stringify(oldField.checkOptions || {}) !== JSON.stringify(field.checkOptions || {});
        const checkIndicatorsModified = Boolean(field.checkIndicatorsModified);
        const dftChanged = JSON.stringify(oldField.dft || null) !== JSON.stringify(field.dft || null);
        const cntfldChanged = JSON.stringify(oldField.cntfld || null) !== JSON.stringify(field.cntfld || null);
        const valuesChanged = JSON.stringify(oldField.values || null) !== JSON.stringify(field.values || null);
        const dftvalChanged = JSON.stringify(oldField.dftval || null) !== JSON.stringify(field.dftval || null);
        const dftvalIndicatorsChanged = JSON.stringify(oldField.dftvalIndicators || null) !== JSON.stringify(field.dftvalIndicators || null);
        const edtcdeChanged = JSON.stringify(oldField.edtcde || null) !== JSON.stringify(field.edtcde || null);
        const edtwrdChanged = JSON.stringify(oldField.edtwrd || null) !== JSON.stringify(field.edtwrd || null);
        const edtmskChanged = JSON.stringify(oldField.edtmsk || null) !== JSON.stringify(field.edtmsk || null);
        const textChanged = JSON.stringify(oldField.text || null) !== JSON.stringify(field.text || null);
        const errmsgChanged = JSON.stringify(oldField.errmsg || null) !== JSON.stringify(field.errmsg || null);
        const msgidChanged = JSON.stringify(oldField.msgid || null) !== JSON.stringify(field.msgid || null);
        const errmsgIndicatorsChanged = JSON.stringify(oldField.errmsgIndicators || null) !== JSON.stringify(field.errmsgIndicators || null);
        // Compare REFFLD by semantic content (formatName/fieldName/file/library)
        const extractReffldKey = (r) => {
            if (!r) { return ''; }
            if (r.fieldName !== undefined) {
                if (r.formatName !== undefined) {
                    return `${r.formatName || ''}|${r.fieldName || ''}|${r.file || ''}|${r.library || ''}`;
                }
                const directFieldName = r.fieldName || '';
                if (directFieldName.includes('/')) {
                    const splitFirst = directFieldName.split('/');
                    return `${splitFirst[0] || ''}|${splitFirst[1] || ''}|${r.file || ''}|${r.library || ''}`;
                }
                return `|${directFieldName}|${r.file || ''}|${r.library || ''}`;
            }
            const tokens = (r.raw || '')
                .trim()
                .split(/\s+/)
                .map(token => token.trim())
                .filter(token => token.length > 0 && token !== '+' && token !== '-');
            const firstToken = tokens[0] || '';
            let formatName = '';
            let fieldName = firstToken;
            if (firstToken.includes('/')) {
                const splitFirst = firstToken.split('/');
                formatName = splitFirst[0] || '';
                fieldName = splitFirst[1] || '';
            }
            let f = '', lib = '';
            const sourceToken = tokens.find((token, index) => index > 0 && token.includes('/')) || tokens[1] || '';
            if (sourceToken) {
                const si = sourceToken.indexOf('/');
                if (si >= 0) { lib = sourceToken.substring(0, si); f = sourceToken.substring(si + 1); }
                else { f = sourceToken; }
            }
            return `${formatName}|${fieldName}|${f}|${lib}`;
        };
        const reffldChanged = extractReffldKey(oldField.reffld) !== extractReffldKey(field.reffld);

        const valueChanged = field.type === 'constant' && oldField.value !== field.value;

        const shouldUpdateDds = Boolean(
            indicatorsModified ||
            positionChanged ||
            nameChanged ||
            colorChanged ||
            attributesChanged ||
            usageChanged ||
            dataTypeChanged ||
            lengthChanged ||
            decimalsChanged ||
            shiftChanged ||
            precisionChanged ||
            valueChanged ||
            checkOptionsChanged ||
            checkIndicatorsModified ||
            dftChanged ||
            cntfldChanged ||
            valuesChanged ||
            dftvalChanged ||
            dftvalIndicatorsChanged ||
            edtcdeChanged ||
            edtwrdChanged ||
            edtmskChanged ||
            textChanged ||
            errmsgChanged ||
            msgidChanged ||
            reffldChanged ||
            errmsgIndicatorsChanged
        );

        if (shouldUpdateDds) {
            Logger.dds(`Updating DDS (colorIndicators: ${field.colorIndicatorsModified}, attributeIndicators: ${field.attributeIndicatorsModified}, checkIndicators: ${checkIndicatorsModified}, dft: ${dftChanged}, cntfld: ${cntfldChanged}, values: ${valuesChanged}, dftval: ${dftvalChanged}, dftvalIndicators: ${dftvalIndicatorsChanged}, edtcde: ${edtcdeChanged}, edtwrd: ${edtwrdChanged}, edtmsk: ${edtmskChanged}, text: ${textChanged}, errmsg: ${errmsgChanged}, errmsgIndicators: ${errmsgIndicatorsChanged}, msgid: ${msgidChanged}, reffld: ${reffldChanged}, position: ${positionChanged}, name: ${nameChanged}, color: ${colorChanged}, attributes: ${attributesChanged}, checks: ${checkOptionsChanged}, usage: ${usageChanged}, dataType: ${dataTypeChanged}, length: ${lengthChanged}, decimals: ${decimalsChanged}, shift: ${shiftChanged}, precision: ${precisionChanged}, value: ${valueChanged})`);
            updateFieldInDds(field, oldField);
            delete field.colorIndicatorsModified;
            delete field.attributeIndicatorsModified;
            delete field.checkIndicatorsModified;
            delete field.keywordIndicatorsModified;
            delete field.dftvalIndicatorsModified;
            delete field.errmsgIndicatorsModified;

            const latestDocument = getCurrentDocument ? getCurrentDocument() : '';
            parseDspfFields(latestDocument);

            const updatedField = fields.find(f => f.name === field.name && f.record === currentRecord);
            if (updatedField) {
                if (setSelectedField) {
                    setSelectedField(updatedField);
                }
                selectField(updatedField);
                showFieldProperties(updatedField);
                Logger.debug('Re-selected field after re-parse:', updatedField.name);
            }

            updateSourceViewUI({
                Logger,
                vscode,
                getCurrentDocument,
                setCurrentDocument,
                getCurrentRecord,
                parseDspfFields
            });
            Logger.debug('Source view synchronized after field update');

            vscode.postMessage({
                type: 'applyChangesSuccess',
                message: `Changes applied to field "${field.name}"`
            });
        } else {
            Logger.debug('Skipping DDS update - no relevant changes detected');

            vscode.postMessage({
                type: 'applyChangesSuccess',
                message: `No changes detected for field "${field.name}"`
            });
        }

        showFieldProperties(field);

        Logger.success('Field properties applied');
    } catch (error) {
        Logger.error('Error applying field properties:', error);
        vscode.postMessage({
            type: 'applyChangesError',
            message: `Error applying changes: ${error.message}`
        });
    }
}

