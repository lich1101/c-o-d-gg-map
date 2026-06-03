export function LogPanel({ title, lines = [], heightClass = 'tall-log' }) {
  return (
    <div className="stack-gap">
      {title ? <div className="section-heading">{title}</div> : null}
      <div className={`log-box ${heightClass}`.trim()}>
        {lines.length ? lines.map((line, index) => <div key={`${index}-${line}`}>{line}</div>) : <div>Chưa có nhật ký.</div>}
      </div>
    </div>
  );
}
