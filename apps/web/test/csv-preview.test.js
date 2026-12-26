import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { csvRowForLine, parseCsv } from '../src/utils/csvPreview.js';

describe('CSV table preview', () => {
  it('reads quoted fields with embedded delimiters, newlines and literal quotes', () => {
    assert.deepEqual(parseCsv('\ufeff"city,name",notes,quote\r\n"杭州, 上海","a\r\nb\nc","say ""hi"""\r\n'), {
      header: ['city,name', 'notes', 'quote'],
      rows: [['杭州, 上海', 'a\r\nb\nc', 'say "hi"']],
    });
  });

  it('preserves leading zeros, spaces, formulas, markup and trailing fields as plain strings', () => {
    assert.deepEqual(parseCsv('id,text,value,tag,\n001,  hi  ,=1+1,<img src=x>,').rows,
      [['001', '  hi  ', '=1+1', '<img src=x>', '']]);
  });

  it('keeps duplicate and missing labels and includes columns beyond the header', () => {
    assert.deepEqual(parseCsv('a,a,\r1\r\r,,"",4\r'), {
      header: ['a', 'a', '', ''],
      rows: [['1'], [''], ['', '', '', '4']],
    });
  });

  it('distinguishes empty input, header-only files and records of empty fields', () => {
    for (const input of ['', '\ufeff']) assert.deepEqual(parseCsv(input), { header: [], rows: [] });
    assert.deepEqual(parseCsv('x,y\n'), { header: ['x', 'y'], rows: [] });
    assert.deepEqual(parseCsv(',\n,\n'), { header: ['', ''], rows: [['', '']] });
  });

  it('locates source lines in the table across multiline headers, fields and blank rows', () => {
    const table = parseCsv('"a\r\nb",c\r\n"x\ny","1\r2"\r\n\r\n3,4\r\n');
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(line => csvRowForLine(table, line)),
      [-1, -1, 0, 0, 0, 1, 2, 2]);
    assert.equal(csvRowForLine(table, null), null);
    assert.equal(csvRowForLine(parseCsv(''), 1), null);
    assert.equal(csvRowForLine(null, 1), null);
    assert.equal(csvRowForLine(parseCsv('header'), 1), -1);
  });

  it('declines malformed quoting or excessive columns instead of returning partial data', () => {
    assert.equal(parseCsv('a,b\n1,2\n"unfinished,3'), null);
    assert.equal(parseCsv('a,b\n"closed"garbage,b'), null);
    assert.equal(parseCsv('a,b\n' + ','.repeat(512)), null);
  });
});
