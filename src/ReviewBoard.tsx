import { reviewChecks, statuses, type Snapshot } from './model.ts';

export const resultNames = { Pending: 'To do', Passed: 'Works', Failed: 'Needs fixing' };

export function ReviewBoard({ draft, onEdit }: { draft: Snapshot; onEdit: (changes: Partial<Snapshot>) => void }) {
  const checks = reviewChecks(draft);
  return <section className="review-board" aria-label="Review board">
    {statuses.map(status => {
      const column = checks.filter(check => draft[`${check.id}Status`] === status);
      return <section key={status} className={`board-column ${status.toLowerCase()}`} aria-label={resultNames[status]}>
        <header><h2>{resultNames[status]}</h2><span className="pill">{column.length}</span></header>
        {column.length === 0 && <p className="board-empty">No checks here yet.</p>}
        {column.map((check, index) => {
          const move = (direction: number) => {
            const target = column[index + direction];
            if (!target) return;
            const order = checks.map(item => item.id);
            const from = order.indexOf(check.id);
            const to = order.indexOf(target.id);
            [order[from], order[to]] = [order[to], order[from]];
            onEdit({ checkOrder: order.join(',') });
          };
          return <article key={check.id} className="board-card" aria-current={draft.selected === check.id ? 'true' : undefined}>
            <button className="board-title" onClick={() => onEdit({ selected: check.id, layout: 'Guided', viewport: '0' })}>
              {check.name}
            </button>
            {draft[`${check.id}Note`] && <p>{draft[`${check.id}Note`]}</p>}
            <label>Status
              <select aria-label={`Status for ${check.name}`} value={status} onChange={event => onEdit({
                [`${check.id}Status`]: event.currentTarget.value,
              })}>
                {statuses.map(option => <option key={option} value={option}>{resultNames[option]}</option>)}
              </select>
            </label>
            <div className="board-actions">
              <button className="secondary" disabled={index === 0} onClick={() => move(-1)}
                aria-label={`Move ${check.name} earlier`}>↑</button>
              <button className="secondary" disabled={index + 1 === column.length} onClick={() => move(1)}
                aria-label={`Move ${check.name} later`}>↓</button>
            </div>
          </article>;
        })}
      </section>;
    })}
  </section>;
}
