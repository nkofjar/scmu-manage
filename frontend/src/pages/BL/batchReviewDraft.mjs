// Restore only local corrections; caller retains authoritative session metadata.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, fallback = '') => typeof value === 'string' ? value : typeof fallback === 'string' ? fallback : '';
const scalar = value => typeof value === 'string' || typeof value === 'number' && Number.isFinite(value);
const textFields = ['billNumber', 'vesselName', 'voyageNumber', 'carrierName', 'shipperName', 'consigneeName', 'notifyPartyName', 'portOfLoading', 'portOfDischarge', 'issueDate'];
const containerText = ['number', 'seal', 'containerType', 'sourceType', 'goodsDescription', 'sourceWeightUnit'];
const documentTypes = ['BILL_OF_LADING', 'DELIVERY_ORDER', 'POWER_OF_ATTORNEY', 'SUPPORTING', 'UNKNOWN'];

function containers(value) {
  return (Array.isArray(value) ? value : []).filter(record).slice(0, 100).map(item => {
    const result = structuredClone(item);
    // Null is valid absent seal evidence; '' is an explicit clear, not a display default.
    for (const key of containerText) result[key] = key === 'seal' && item[key] === null ? null : text(item[key]);
    for (const key of ['size', 'sourceWeight']) {
      if (!scalar(item[key])) delete result[key];
    }
    return result;
  });
}

export function sanitizeBatchReviewDraft(saved, current) {
  const source = record(current) ? current : {};
  const local = record(saved) ? saved : {};
  const original = record(source.fields) ? source.fields : {};
  const corrections = record(local.fields) ? local.fields : {};
  // Preserve backend-only parser provenance; never spread untrusted stored fields.
  const fields = structuredClone(original);
  for (const key of textFields) fields[key] = text(corrections[key], original[key]);
  fields.containers = containers(Array.isArray(corrections.containers) ? corrections.containers : original.containers);
  if (typeof corrections.cargoMappingAccepted === 'boolean') fields.cargoMappingAccepted = corrections.cargoMappingAccepted;
  return {
    fields,
    documentType: documentTypes.includes(local.documentType) ? local.documentType : documentTypes.includes(source.documentType) ? source.documentType : 'UNKNOWN',
    category: ['FINAL', 'DRAFT'].includes(local.category) ? local.category : ['FINAL', 'DRAFT'].includes(source.category) ? source.category : 'FINAL',
    references: text(local.references, source.references),
    documentNumber: text(local.documentNumber, source.documentNumber),
    documentDate: text(local.documentDate, source.documentDate),
  };
}
