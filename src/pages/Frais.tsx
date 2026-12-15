import { useState, type FormEvent } from 'react';
import { useData } from '../data';
import Modal from '../components/Modal';
import PeriodFilter from '../components/PeriodFilter';
import { formatDate, MONTHS, today } from '../lib/dates';
import { formatAmount, ht, round2 } from '../lib/format';
import { inPeriod, periodRange, type Period } from '../lib/report';
import { errorMessage, supabase } from '../lib/supabase';
import type { Expense } from '../lib/types';

// Catégories proposées ; on peut en saisir d'autres
const CATEGORIES = ['Linge', 'Produits d’accueil', 'Entretien et nettoyage', 'Piscine', 'Réparations', 'Équipement', 'Personnel', 'Autre'];

const recapLabel = (d: string | null) => {
  if (!d) return '';
  const [y, m] = d.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
};

export default function Frais() {
  const { expenses, bookings, partyById, canManageRentals } = useData();
  const [period, setPeriod] = useState<Period>({ year: new Date().getFullYear(), month: 'all' });
  const [open, setOpen] = useState<Expense | 'new' | null>(null);

  const range = periodRange(period, bookings);
  const rows = expenses.filter((e) => inPeriod(e.date, range));
  const total = round2(rows.reduce((s, e) => s + Number(e.amount_ttc), 0));
  const totalHt = round2(rows.reduce((s, e) => s + ht(Number(e.amount_ttc), Number(e.vat_rate)), 0));
  const categories = [...new Set([...CATEGORIES, ...expenses.map((e) => e.category)])];

  return (
    <div className="page">
      <div className="page-head">
        <h1>Frais engagés</h1>
        <div className="actions">
          {canManageRentals && <button className="primary" onClick={() => setOpen('new')}>Nouveau frais</button>}
        </div>
      </div>
      <div className="toolbar">
        <PeriodFilter value={period} onChange={setPeriod} />
      </div>

      <div className="card table-wrap">
        {rows.length === 0 ? (
          <p className="muted">Aucun frais sur cette période.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Libellé</th>
                <th>Catégorie</th>
                <th className="num">Montant TTC</th>
                <th className="num">Montant HT</th>
                <th>Payé par</th>
                <th>Récap LAM</th>
                <th>Facture</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className={canManageRentals ? 'clickable' : ''} onClick={() => canManageRentals && setOpen(e)}>
                  <td>{formatDate(e.date)}</td>
                  <td>
                    {e.label}
                    {e.comment && <div className="muted small">{e.comment}</div>}
                  </td>
                  <td>{e.category}</td>
                  <td className="num">{formatAmount(Number(e.amount_ttc))}</td>
                  <td className="num">{formatAmount(ht(Number(e.amount_ttc), Number(e.vat_rate)))}</td>
                  <td>{partyById(e.paid_by)?.short_name ?? '—'}</td>
                  <td>{recapLabel(e.recap_month)}</td>
                  <td>{e.invoice_ref ?? ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>Total ({rows.length})</td>
                <td className="num">{formatAmount(total)}</td>
                <td className="num">{formatAmount(totalHt)}</td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        )}
        <p className="muted small">
          Un frais avancé par une autre partie que la SCI (par exemple déduit par LAM de son récap) est dû par la SCI
          à cette partie : il apparaît dans la page Comptes.
        </p>
      </div>

      {open && <ExpenseModal expense={open === 'new' ? undefined : open} categories={categories} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ExpenseModal({ expense, categories, onClose }: { expense?: Expense; categories: string[]; onClose: () => void }) {
  const { parties, settings, reload } = useData();
  const lam = parties.find((p) => p.kind === 'administratrice');
  const [form, setForm] = useState({
    date: expense?.date ?? today(),
    label: expense?.label ?? '',
    category: expense?.category ?? '',
    amount_ttc: expense ? String(expense.amount_ttc) : '',
    vat_rate: String(expense?.vat_rate ?? settings.default_vat_rate),
    paid_by: expense?.paid_by ?? lam?.id ?? '',
    recap_month: expense?.recap_month?.slice(0, 7) ?? '',
    invoice_ref: expense?.invoice_ref ?? '',
    comment: expense?.comment ?? '',
  });
  const [other, setOther] = useState(Boolean(form.category) && !categories.includes(form.category));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const row = {
      date: form.date,
      label: form.label.trim(),
      category: form.category.trim() || 'Autre',
      amount_ttc: Number(form.amount_ttc),
      vat_rate: Number(form.vat_rate),
      paid_by: form.paid_by,
      recap_month: form.recap_month ? `${form.recap_month}-01` : null,
      invoice_ref: form.invoice_ref.trim() || null,
      comment: form.comment.trim() || null,
    };
    const { error } = expense
      ? await supabase.from('expenses').update(row).eq('id', expense.id)
      : await supabase.from('expenses').insert(row);
    setBusy(false);
    if (error) return setError(errorMessage(error));
    await reload();
    onClose();
  }

  async function remove() {
    if (!expense || !confirm(`Supprimer le frais « ${expense.label} » ?`)) return;
    const { error } = await supabase.from('expenses').delete().eq('id', expense.id);
    if (error) return setError(errorMessage(error));
    await reload();
    onClose();
  }

  return (
    <Modal title={expense ? 'Modifier le frais' : 'Nouveau frais'} onClose={onClose}>
      <form onSubmit={save}>
        <div className="row2">
          <label>
            Date
            <input type="date" value={form.date} onChange={set('date')} required />
          </label>
          <label>
            Catégorie
            <select
              value={other ? 'other' : form.category}
              onChange={(e) => {
                const isOther = e.target.value === 'other';
                setOther(isOther);
                setForm({ ...form, category: isOther ? '' : e.target.value });
              }}
              required
            >
              <option value="" disabled>Choisir…</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value="other">Autre…</option>
            </select>
            {other && <input value={form.category} onChange={set('category')} placeholder="Nouvelle catégorie" required autoFocus />}
          </label>
        </div>
        <label>
          Libellé
          <input value={form.label} onChange={set('label')} placeholder="Serviettes de piscine…" required />
        </label>
        <div className="row3">
          <label>
            Montant TTC (MAD)
            <input type="number" step="0.01" min="0.01" value={form.amount_ttc} onChange={set('amount_ttc')} required />
          </label>
          <label>
            TVA
            <select value={form.vat_rate} onChange={set('vat_rate')}>
              <option value="20">20 %</option>
              <option value="10">10 %</option>
              <option value="0">0 %</option>
            </select>
          </label>
          <label>
            Payé par
            <select value={form.paid_by} onChange={set('paid_by')} required>
              <option value="" disabled>Choisir…</option>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        </div>
        <div className="row2">
          <label>
            Déduit du récap LAM de
            <input type="month" value={form.recap_month} onChange={set('recap_month')} />
          </label>
          <label>
            Facture / justificatif
            <input value={form.invoice_ref} onChange={set('invoice_ref')} />
          </label>
        </div>
        <label>
          Commentaire
          <textarea value={form.comment} onChange={set('comment')} rows={2} />
        </label>
        {error && <p className="error-text">{error}</p>}
        <div className="actions">
          <button className="primary" type="submit" disabled={busy}>Enregistrer</button>
          {expense && <button type="button" className="danger" onClick={remove}>Supprimer</button>}
        </div>
      </form>
    </Modal>
  );
}
