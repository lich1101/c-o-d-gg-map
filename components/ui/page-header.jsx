export function PageHeader({ kicker, title, description, statusLabel, statusValue, actions, children }) {
  const side = children || actions || statusLabel || statusValue;

  return (
    <section className="hero-card compact-hero">
      <div>
        {kicker ? <div className="hero-kicker">{kicker}</div> : null}
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {side ? (
        <div className="hero-side">
          {children || (
            <>
              {statusLabel || statusValue ? (
                <div className="status-pod">
                  {statusLabel ? <span>{statusLabel}</span> : null}
                  {statusValue ? <strong>{statusValue}</strong> : null}
                </div>
              ) : null}
              {actions || null}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
