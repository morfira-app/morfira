import { Text, View } from '@react-pdf/renderer';

import {
  aggregateColumn,
  formatCell,
  hasSummary,
  selectRows,
  tableColumns,
} from '../report-util.js';
import type { BlockOf, BlockViewProps } from './shared.js';
import PdfText from './PdfText.js';

/** `table` — data table with header row, optional zebra pattern and totals row. */
export default function TableBlock({
  block,
  data,
  locale,
  palette,
  formats,
}: BlockViewProps<BlockOf<'table'>>) {
  const rows = selectRows(data, block);
  const columns = tableColumns(block, rows);
  if (columns.length === 0) return <View />;
  const showSummary = hasSummary(block);
  const cellStyle = (width: number | undefined) =>
    width ? { width } : { flexGrow: 1, flexBasis: 0 };
  return (
    <View style={{ marginBottom: 8 }}>
      <View style={{ flexDirection: 'row', backgroundColor: palette.headerFill }}>
        {columns.map((c) => (
          <Text
            key={c.field}
            style={{
              ...cellStyle(c.width),
              fontSize: block.fontSize,
              color: palette.headerText,
              fontWeight: 'bold',
              textAlign: c.align,
              padding: 4,
            }}
          >
            {c.header || c.field}
          </Text>
        ))}
      </View>
      {rows.map((row, ri) => (
        <View
          key={ri}
          style={{
            flexDirection: 'row',
            backgroundColor:
              block.striped && ri % 2 === 1 ? (palette.zebra ?? '#ffffff') : '#ffffff',
          }}
        >
          {columns.map((c) => (
            <PdfText
              key={c.field}
              style={{
                ...cellStyle(c.width),
                fontSize: block.fontSize,
                color: palette.text,
                textAlign: c.align,
                padding: 4,
              }}
            >
              {formatCell(row[c.field], c.format, formats?.locale ?? locale, formats?.currency)}
            </PdfText>
          ))}
        </View>
      ))}
      {showSummary && (
        <View style={{ flexDirection: 'row', backgroundColor: palette.footerFill }}>
          {columns.map((c) => {
            const agg = aggregateColumn(rows, c.field, c.summary);
            return (
              <Text
                key={c.field}
                style={{
                  ...cellStyle(c.width),
                  fontSize: block.fontSize,
                  color: palette.text,
                  fontWeight: 'bold',
                  textAlign: c.align,
                  padding: 4,
                }}
              >
                {agg === null
                  ? ''
                  : formatCell(
                      agg,
                      c.format === 'date' ? 'number' : c.format,
                      formats?.locale ?? locale,
                      formats?.currency
                    )}
              </Text>
            );
          })}
        </View>
      )}
    </View>
  );
}
