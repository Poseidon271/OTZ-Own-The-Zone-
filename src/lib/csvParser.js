const MAX_NUMERIC_12_2 = 9999999999.99;
const DECIMAL_PRICE_REGEX = /^\d+(?:\.\d{1,2})?$/;

const REQUIRED_CSV_COLUMNS = [
  "title",
  "media_type",
  "parent_network",
  "geography",
  "visibility_metric",
  "reach_source",
  "price_band",
  "raw_price",
  "formats",
];

const HEADER_ALIASES = {
  location: "geography",
  niche: "niche_tags",
  reach: "visibility_metric",
  price_day: "raw_price",
};

const KNOWN_CSV_COLUMNS = new Set([
  "id",
  "title",
  "media_type",
  "parent_network",
  "geography",
  "niche_tags",
  "language",
  "visibility_metric",
  "reach_source",
  "reach_date",
  "price_band",
  "raw_price",
  "formats",
  "specs",
  "image_url",
  "group_id",
  "event_date",
  "sponsorship_tiers",
  "is_otz_original",
  "owner_company",
]);

export class CsvParseError extends Error {
  constructor(message, row = 1) {
    super(message);
    this.name = "CsvParseError";
    this.row = row;
  }
}

/**
 * RFC-4180 compliant CSV parser supporting quoted commas, escaped quotes (""),
 * embedded newlines inside quotes, and CRLF/LF/CR line endings.
 */
export function parseCsvRows(csvText) {
  if (typeof csvText !== "string" || !csvText.trim()) {
    throw new CsvParseError("CSV data is empty.", 1);
  }

  const rows = [];
  let currentRow = [];
  let currentCell = "";
  let inQuotes = false;
  let fieldStart = true;
  let lineNumber = 1;
  let rowStartLine = 1;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\r") {
          if (csvText[i + 1] === "\n") i++;
          currentCell += "\n";
          lineNumber++;
        } else if (ch === "\n") {
          currentCell += "\n";
          lineNumber++;
        } else {
          currentCell += ch;
        }
      }
      continue;
    }

    if (fieldStart && ch === '"') {
      inQuotes = true;
      fieldStart = false;
      continue;
    }

    if (ch === ",") {
      currentRow.push(currentCell);
      currentCell = "";
      fieldStart = true;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && csvText[i + 1] === "\n") {
        i++;
      }
      currentRow.push(currentCell);
      if (currentRow.some((cell) => cell.trim() !== "")) {
        rows.push({ rowNumber: rowStartLine, cells: currentRow });
      }
      currentRow = [];
      currentCell = "";
      fieldStart = true;
      lineNumber++;
      rowStartLine = lineNumber;
      continue;
    }

    if (ch === '"' && !fieldStart) {
      throw new CsvParseError(`Unexpected quote character at line ${lineNumber}.`, lineNumber);
    }

    currentCell += ch;
    fieldStart = false;
  }

  if (inQuotes) {
    throw new CsvParseError(`Unclosed quoted field starting at line ${rowStartLine}.`, rowStartLine);
  }

  if (currentCell !== "" || currentRow.length > 0) {
    currentRow.push(currentCell);
    if (currentRow.some((cell) => cell.trim() !== "")) {
      rows.push({ rowNumber: rowStartLine, cells: currentRow });
    }
  }

  return rows;
}

function splitSemicolonList(value) {
  if (typeof value !== "string") return [];
  return value
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseStrictCsvPrice(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw || !DECIMAL_PRICE_REGEX.test(raw)) {
    return null;
  }
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > MAX_NUMERIC_12_2) {
    return null;
  }
  return numeric;
}

function parseOptionalBoolean(value) {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!raw) return { valid: true, value: false };
  if (raw === "true") return { valid: true, value: true };
  if (raw === "false") return { valid: true, value: false };
  return { valid: false, value: false };
}

/**
 * Validates and transforms CSV text for bulk operational listing import.
 * Never defaults invalid numbers or permits duplicate batch IDs.
 */
export function parseListingsCsv(csvText) {
  let parsedRows;
  try {
    parsedRows = parseCsvRows(csvText);
  } catch (err) {
    return {
      valid: false,
      error: err.message || "Invalid CSV syntax.",
      rows: [],
      rowsParsed: 0,
      errorRows: [{ row: err.row || 1, error: err.message || "Invalid CSV syntax." }],
    };
  }

  if (parsedRows.length === 0) {
    return {
      valid: false,
      error: "CSV data is empty.",
      rows: [],
      rowsParsed: 0,
      errorRows: [{ row: 1, error: "CSV data is empty." }],
    };
  }

  const headerRow = parsedRows[0];
  const seenHeaders = new Set();
  const normalizedHeaders = [];

  for (let i = 0; i < headerRow.cells.length; i++) {
    const rawHeader = headerRow.cells[i].trim().toLowerCase().replace(/\s+/g, "_");
    const canonical = HEADER_ALIASES[rawHeader] || rawHeader;
    if (!canonical) {
      return {
        valid: false,
        error: `Empty column header at column ${i + 1}.`,
        rows: [],
        rowsParsed: 0,
        errorRows: [{ row: headerRow.rowNumber, error: `Empty column header at column ${i + 1}.` }],
      };
    }
    if (!KNOWN_CSV_COLUMNS.has(canonical)) {
      return {
        valid: false,
        error: `Unknown CSV column header: "${rawHeader}".`,
        rows: [],
        rowsParsed: 0,
        errorRows: [
          { row: headerRow.rowNumber, error: `Unknown CSV column header: "${rawHeader}".` },
        ],
      };
    }
    if (seenHeaders.has(canonical)) {
      return {
        valid: false,
        error: `Duplicate CSV column header: "${canonical}".`,
        rows: [],
        rowsParsed: 0,
        errorRows: [
          { row: headerRow.rowNumber, error: `Duplicate CSV column header: "${canonical}".` },
        ],
      };
    }
    seenHeaders.add(canonical);
    normalizedHeaders.push(canonical);
  }

  const missingHeaders = REQUIRED_CSV_COLUMNS.filter((col) => !seenHeaders.has(col));
  if (missingHeaders.length > 0) {
    const msg = `Missing required CSV header column(s): ${missingHeaders.join(", ")}.`;
    return {
      valid: false,
      error: msg,
      rows: [],
      rowsParsed: 0,
      errorRows: [{ row: headerRow.rowNumber, error: msg }],
    };
  }

  const dataRows = parsedRows.slice(1);
  if (dataRows.length === 0) {
    const msg = "CSV contains headers but no listing rows.";
    return {
      valid: false,
      error: msg,
      rows: [],
      rowsParsed: 0,
      errorRows: [{ row: headerRow.rowNumber, error: msg }],
    };
  }

  const defaultReachDate = new Date().toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
  const validatedRows = [];
  const errorRows = [];
  const seenIds = new Set();

  for (const dataRow of dataRows) {
    const rowNum = dataRow.rowNumber;
    if (dataRow.cells.length > normalizedHeaders.length) {
      errorRows.push({
        row: rowNum,
        error: `Row has ${dataRow.cells.length} columns but header defines ${normalizedHeaders.length}.`,
      });
      continue;
    }

    const rawObj = {};
    normalizedHeaders.forEach((header, idx) => {
      rawObj[header] = (dataRow.cells[idx] ?? "").trim();
    });

    const missingText = ["title", "media_type", "parent_network", "visibility_metric", "reach_source", "price_band"]
      .filter((k) => !rawObj[k]);
    if (missingText.length > 0) {
      errorRows.push({
        row: rowNum,
        error: `Missing mandatory field(s): ${missingText.join(", ")}`,
      });
      continue;
    }

    const geography = splitSemicolonList(rawObj.geography);
    if (geography.length === 0) {
      errorRows.push({ row: rowNum, error: "Missing mandatory: geography" });
      continue;
    }

    const formats = splitSemicolonList(rawObj.formats);
    if (formats.length === 0) {
      errorRows.push({ row: rowNum, error: "Missing mandatory: formats" });
      continue;
    }

    const parsedPrice = parseStrictCsvPrice(rawObj.raw_price);
    if (parsedPrice === null) {
      errorRows.push({
        row: rowNum,
        error: `Invalid numeric raw_price "${rawObj.raw_price}" (must be >= 0 and <= ${MAX_NUMERIC_12_2} with up to 2 decimals).`,
      });
      continue;
    }

    const otzFlag = parseOptionalBoolean(rawObj.is_otz_original);
    if (!otzFlag.valid) {
      errorRows.push({
        row: rowNum,
        error: `Invalid is_otz_original boolean "${rawObj.is_otz_original}" (expected true or false).`,
      });
      continue;
    }

    const explicitId = rawObj.id ? rawObj.id.trim() : "";
    if (explicitId) {
      if (seenIds.has(explicitId)) {
        errorRows.push({
          row: rowNum,
          error: `Duplicate listing ID "${explicitId}" within CSV batch.`,
        });
        continue;
      }
      seenIds.add(explicitId);
    }

    const nicheTags = splitSemicolonList(rawObj.niche_tags);
    const languages = splitSemicolonList(rawObj.language);
    const sponsorshipTiers = splitSemicolonList(rawObj.sponsorship_tiers);

    validatedRows.push({
      ...(explicitId ? { id: explicitId } : {}),
      group_id: rawObj.group_id || null,
      owner_company: rawObj.owner_company || null,
      media_type: rawObj.media_type,
      title: rawObj.title,
      parent_network: rawObj.parent_network,
      specs: rawObj.specs || null,
      image_url: rawObj.image_url || null,
      geography,
      niche_tags: nicheTags.length > 0 ? nicheTags : ["FMCG"],
      language: languages.length > 0 ? languages : ["English"],
      formats,
      visibility_metric: rawObj.visibility_metric,
      reach_source: rawObj.reach_source,
      reach_date: rawObj.reach_date || defaultReachDate,
      price_band: rawObj.price_band,
      raw_price: parsedPrice,
      sponsorship_tiers: sponsorshipTiers,
      event_date: rawObj.event_date || null,
      is_otz_original: otzFlag.value,
      metadata: {},
    });
  }

  if (errorRows.length > 0) {
    return {
      valid: false,
      error: `CSV validation failed on ${errorRows.length} row(s). No listings were imported.`,
      rows: [],
      rowsParsed: dataRows.length,
      errorRows,
    };
  }

  return {
    valid: true,
    error: null,
    rows: validatedRows,
    rowsParsed: dataRows.length,
    errorRows: [],
  };
}
