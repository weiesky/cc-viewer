import React, { useMemo } from 'react';
import { TableVirtuoso } from 'react-virtuoso';
import { t } from '../../i18n';
import { csvRowForLine } from '../../utils/csvPreview';
import styles from './CsvPreview.module.css';

// Stable widths keep columns from moving as the virtualized rows change.
function columnLayout({ header, rows }) {
  const sample = rows.slice(0, 100);
  return header.map((name, index) => {
    const values = sample.map(row => row[index]).filter(Boolean);
    const numeric = values.length > 0 && values.every(value => /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?%?$/i.test(value));
    let width = 54;
    for (const text of values) {
      const units = text.slice(0, 48).replace(/[^\x00-\xff]/g, 'xx').length;
      width = Math.max(width, Math.min(360, 20 + units * 7));
    }
    return { name, width, numeric };
  });
}

export default function CsvPreview({ table, filePath, line, scrollerRef, onScroll }) {
  const columns = useMemo(() => table && columnLayout(table), [table]);
  const target = useMemo(() => csvRowForLine(table, line), [table, line]);
  if (!columns?.length) {
    return (
      <div className={styles.notice} role="status">
        {t(table ? 'ui.filePreview.csv.empty' : 'ui.filePreview.csv.unavailable')}
      </div>
    );
  }

  return (
    <TableVirtuoso
      className={styles.scroller}
      aria-label={filePath}
      scrollerRef={scrollerRef}
      onScroll={onScroll}
      data={table.rows}
      initialTopMostItemIndex={target > 0 ? { index: target, align: 'center' } : 0}
      fixedHeaderContent={() => (
        <tr aria-current={target === -1 || undefined}>
          <th scope="col" className={styles.index}>#</th>
          {columns.map(({ name, width, numeric }, i) => (
            <th scope="col" key={i} style={{ minWidth: width }} className={numeric ? styles.number : undefined}>
              <span className={name ? undefined : styles.unnamed}>{name || `#${i + 1}`}</span>
            </th>
          ))}
        </tr>
      )}
      itemContent={(index, row) => (
        <>
          <th scope="row" className={styles.index} aria-current={index === target || undefined}>{index + 1}</th>
          {columns.map(({ numeric }, i) => (
            <td key={i} data-odd={index % 2 || undefined} className={numeric ? styles.number : undefined}>{row[i] ?? ''}</td>
          ))}
        </>
      )}
    />
  );
}
