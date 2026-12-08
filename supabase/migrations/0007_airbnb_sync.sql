-- Import automatique des réservations Airbnb dans le planning.
-- Toutes les heures, la fonction airbnb-calendar lit le calendrier Airbnb (secret AIRBNB_ICAL_URL)
-- et crée, déplace ou supprime les locations correspondantes. Le code de réservation Airbnb (HM…)
-- relie une location à sa réservation, pour la suivre si ses dates changent et ne jamais la créer deux fois.
-- L'appel est authentifié par le même secret que les notifications (vault notify_secret / NOTIFY_SECRET).

alter table bookings add column airbnb_code text unique;
-- Location créée par l'import (et non saisie à la main) : seule celle-ci peut être supprimée
-- automatiquement si la réservation disparaît d'Airbnb (annulation).
alter table bookings add column airbnb_auto boolean not null default false;

select cron.schedule('airbnb-sync', '7 * * * *', $$
  select net.http_post(
    url := 'https://orhjvisototqzcxwhmap.supabase.co/functions/v1/airbnb-calendar',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-notify-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'notify_secret'), '')
    ),
    body := '{}'::jsonb
  )
$$);
