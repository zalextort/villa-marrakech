-- Frais engagés pour la villa (linge, produits d'accueil, entretien…).
-- Payés par la SCI ou avancés par une autre partie (en général LAM, qui les déduit de son récap) :
-- un frais avancé par une partie autre que la SCI est dû à cette partie par la SCI (page Comptes).
-- Consultables par tous les membres ; saisis par les administrateurs et les gestionnaires.

create table expenses (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  label text not null,
  category text not null default 'Autre',
  amount_ttc numeric(12, 2) not null check (amount_ttc > 0),
  vat_rate numeric(5, 2) not null default 0,
  paid_by uuid not null references parties (id),
  recap_month date,
  invoice_ref text,
  comment text,
  created_by uuid default auth.uid() references profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table expenses enable row level security;

create policy expenses_select on expenses for select to authenticated using (is_member());
create policy expenses_write on expenses for all to authenticated
  using (can_manage_rentals()) with check (can_manage_rentals());

create trigger expenses_touch before update on expenses
  for each row execute function touch_updated_at();
