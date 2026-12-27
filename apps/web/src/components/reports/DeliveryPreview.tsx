import { useState } from 'react';

const PREVIEW_TABLE_ROWS = 10;
const CELL_SEPARATOR = ' | ';

const sectionHeadings = new Set([
  'Audience channels',
  'Data coverage',
  'Payments',
  'Overall situation',
  'Top issue',
  'Top opportunity',
  'Best current performer',
  'What to do next',
  'Interpretation note',
]);

const deliveryChannelLabels = {
  email: 'Email',
  telegram: 'Telegram',
  slack: 'Slack',
} as const;

type DeliveryChannel = keyof typeof deliveryChannelLabels;

type PreviewTable = { headers: string[]; rows: string[][] };

type DeliveryPreviewBlock =
  | { type: 'header'; text: string }
  | { type: 'section'; heading: string; lines: string[]; listItems: string[]; table?: PreviewTable }
  | { type: 'cta'; label: string; url: string }
  | { type: 'paragraph'; lines: string[]; table?: PreviewTable };

/** Splits a block into its sentences and the table that can follow them. */
function splitTable(lines: string[]): { lines: string[]; table?: PreviewTable } {
  const start = lines.findIndex((line) => line.split(CELL_SEPARATOR).length > 2);
  const [headerLine = '', ...rowLines] = start < 0 ? [] : lines.slice(start);
  const headers = headerLine.split(CELL_SEPARATOR);
  if (rowLines.length === 0) return { lines };

  const rows = rowLines.map((line) => {
    const cells = line.split(CELL_SEPARATOR);
    // Only the name in the first column is free text, so extra separators belong to it.
    const extra = Math.max(0, cells.length - headers.length);
    return [cells.slice(0, extra + 1).join(CELL_SEPARATOR), ...cells.slice(extra + 1)];
  });
  return rows.every((row) => row.length === headers.length) ? { lines: lines.slice(0, start), table: { headers, rows } } : { lines };
}

function DeliveryPreviewTable({ label, table: { headers, rows } }: { label: string; table: PreviewTable }) {
  const [showsAll, setShowsAll] = useState(false);
  const visibleRows = showsAll ? rows : rows.slice(0, PREVIEW_TABLE_ROWS);

  return (
    <>
      <div className="delivery-preview__table-shell" role="region" aria-label={`${label} table`} tabIndex={0}>
        <table className="delivery-preview__table">
          <thead><tr>{headers.map((header) => <th key={header} scope="col">{header}</th>)}</tr></thead>
          <tbody>
            {visibleRows.map((row, rowIndex) => (
              <tr key={`${row[0]}-${rowIndex}`}>{row.map((cell, cellIndex) => <td key={headers[cellIndex]}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > PREVIEW_TABLE_ROWS ? (
        <button className="secondary-button compact-button" onClick={() => setShowsAll((current) => !current)} type="button">
          {showsAll ? `Show the first ${PREVIEW_TABLE_ROWS} rows` : `Show all ${rows.length} rows`}
        </button>
      ) : null}
    </>
  );
}

export function parseDeliveryPreviewMessage(message: string): DeliveryPreviewBlock[] {
  return message
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block, index) => {
      const lines = block
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const [firstLine, ...rest] = lines;

      if (!firstLine) {
        return { type: 'paragraph', lines: [] } satisfies DeliveryPreviewBlock;
      }

      if (index === 0 && firstLine.startsWith('AdPulse /')) {
        return { type: 'header', text: firstLine } satisfies DeliveryPreviewBlock;
      }

      const callToAction = /^(Open in AdPulse|Open Insights): (https?:\/\/\S+)$/.exec(firstLine);
      if (callToAction) {
        return { type: 'cta', label: callToAction[1], url: callToAction[2] } satisfies DeliveryPreviewBlock;
      }


      if (sectionHeadings.has(firstLine)) {
        const content = splitTable(rest);
        return {
          type: 'section',
          heading: firstLine,
          lines: content.lines.filter((line) => !/^\d+\.\s+/.test(line)),
          listItems: content.lines
            .filter((line) => /^\d+\.\s+/.test(line))
            .map((line) => line.replace(/^\d+\.\s+/, '')),
          ...(content.table ? { table: content.table } : {}),
        } satisfies DeliveryPreviewBlock;
      }

      return { type: 'paragraph', ...splitTable(lines) } satisfies DeliveryPreviewBlock;
    })
    .filter((block) => {
      if (block.type === 'paragraph') {
        return block.lines.length > 0 || Boolean(block.table);
      }

      return true;
    });
}

function formatDeliveryChannelSummary(channels: DeliveryChannel[]) {
  const guidance = 'Open the other report tabs for detailed results.';
  const labels = channels.map((channel) => deliveryChannelLabels[channel]);
  if (labels.length === 0) return guidance;
  if (labels.length === 1) return `Current configured delivery channel: ${labels[0]}. ${guidance}`;

  const conjunction = labels.length === 2 ? ' and ' : ', and ';
  const channelList = labels.slice(0, -1).join(', ') + conjunction + labels[labels.length - 1];
  return `Current configured delivery channels: ${channelList}. ${guidance}`;
}

export function DeliveryPreview({ message, channels = [] }: { message: string; channels?: DeliveryChannel[] }) {
  const blocks = parseDeliveryPreviewMessage(message);
  const uniqueChannels = Array.from(new Set(channels));

  return (
    <div className="delivery-preview">
      <div className="delivery-preview__meta">
        <div>
          <p className="delivery-preview__eyebrow">Shared delivery summary</p>
          <p className="delivery-preview__intro">{formatDeliveryChannelSummary(uniqueChannels)}</p>
        </div>
        {uniqueChannels.length > 0 ? (
          <div aria-label="Delivery channels" className="delivery-preview__channels">
            {uniqueChannels.map((channel) => (
              <span className="delivery-preview__channel" key={channel}>{deliveryChannelLabels[channel]}</span>
            ))}
          </div>
        ) : null}
      </div>
      <article className="delivery-preview__message">
        {blocks.map((block, index) => {
          if (block.type === 'header') {
            return (
              <div className="delivery-preview__header" key={`${block.type}-${index}`}>
                <span className="delivery-preview__badge">{block.text}</span>
              </div>
            );
          }

          if (block.type === 'cta') {
            return (
              <div className="delivery-preview__cta" key={`${block.type}-${index}`}>
                <a className="delivery-preview__link" href={block.url} rel="noreferrer" target="_blank">{block.label}</a>
              </div>
            );
          }

          if (block.type === 'section') {
            return (
              <section className="delivery-preview__section" key={`${block.heading}-${index}`}>
                <p className="delivery-preview__section-title">{block.heading}</p>
                {block.lines.map((line, lineIndex) => <p className="delivery-preview__line" key={`${line}-${lineIndex}`}>{line}</p>)}
                {block.listItems.length > 0 ? (
                  <ol className="delivery-preview__list">
                    {block.listItems.map((item, itemIndex) => <li key={`${item}-${itemIndex}`}>{item}</li>)}
                  </ol>
                ) : null}
                {block.table ? <DeliveryPreviewTable label={block.heading} table={block.table} /> : null}
              </section>
            );
          }

          return (
            <section className="delivery-preview__section delivery-preview__section--legacy" key={`${block.type}-${index}`}>
              {block.lines.map((line, lineIndex) => <p className="delivery-preview__line" key={`${line}-${lineIndex}`}>{line}</p>)}
              {block.table ? <DeliveryPreviewTable label={block.table.headers[0]} table={block.table} /> : null}
            </section>
          );
        })}
      </article>
    </div>
  );
}
