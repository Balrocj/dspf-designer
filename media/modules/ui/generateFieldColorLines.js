// Generate COLOR lines for a field
export function generateFieldColorLinesUI({
    field,
    applyIndicatorChangesToField,
    generateDdsLineWithIndicators,
    Logger
}) {
    // Apply any pending indicator changes from the Map before generating DDS
    applyIndicatorChangesToField(field);

    const lines = [];

    if (field.colors && field.colors.length > 1) {
        // Multiple colors - each on separate line with indicators
        field.colors.forEach(color => {
            const indicatorData = field.colorIndicators && field.colorIndicators[color] ? field.colorIndicators[color] : [];

            // May be multiple lines if OR groups exist
            lines.push(generateDdsLineWithIndicators(`COLOR(${color})`, indicatorData));
        });
    } else if (field.color) {
        // Single color - check if it has indicators
        const indicatorData = field.colorIndicators && field.colorIndicators[field.color] ? field.colorIndicators[field.color] : [];

        // Check if indicatorData has any groups with indicators
        const hasIndicators = Array.isArray(indicatorData) ? indicatorData.length > 0 :
                             (indicatorData.groups && indicatorData.groups.length > 0);

        if (hasIndicators) {
            // Has indicators - must be on separate line
            lines.push(generateDdsLineWithIndicators(`COLOR(${field.color})`, indicatorData));
        }
        // If no indicators, return empty array (will be added inline)
    }

    return lines;
}
