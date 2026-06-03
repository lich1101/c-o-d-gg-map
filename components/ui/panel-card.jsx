export function PanelCard({ title, children, className = '', subtitle = null, actions = null }) {
  return (
    <div className={`panel-card stack-gap ${className}`.trim()}>
      {title || subtitle || actions ? (
        <div className="panel-head">
          <div>
            {title ? <div className="section-heading">{title}</div> : null}
            {subtitle ? <div className="table-help">{subtitle}</div> : null}
          </div>
          {actions}
        </div>
      ) : null}
      {children}
    </div>
  );
}
