export * from './types.js';
export * from './registry.js';
export * from './service.js';
export * from './parse-source.js';
import './parsers/csv.js'; // self-registers the csv parser
import './parsers/json.js'; // self-registers the json parser
import './parsers/xlsx.js'; // self-registers the xlsx parser (ADR 0051)
