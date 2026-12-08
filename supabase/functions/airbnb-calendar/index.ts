// Lit le calendrier Airbnb de la villa et reporte les réservations dans le planning.
// Appelée toutes les heures par la tâche planifiée airbnb-sync (en-tête x-notify-secret),
// et par la page Airbnb du site (utilisateur connecté).
// Déploiement : supabase functions deploy airbnb-calendar --no-verify-jwt
// Secrets : AIRBNB_ICAL_URL (Airbnb > Annonce > Disponibilités > Exporter le calendrier), NOTIFY_SECRET
import { createClient } from 'npm:@supabase/supabase-js@2';
import { type AirbnbEvent, fetchAirbnbEvents } from '../_shared/airbnb.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface Row { id: string; kind: string; start_date: string; end_date: string; airbnb_code: string | null; airbnb_auto: boolean }
export interface SyncReport { created: string[]; moved: string[]; linked: string[]; removed: string[]; issues: string[] }

const fmt = (d: string) => d.split('-').reverse().join('/');
const label = (code: string, start: string, end: string) => `${code} (${fmt(start)} → ${fmt(end)})`;
const overlaps = (b: Row, start: string, end: string) => b.start_date < end && start < b.end_date;

async function sync(events: AirbnbEvent[]): Promise<SyncReport> {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const today = new Date().toISOString().slice(0, 10);
  const report: SyncReport = { created: [], moved: [], linked: [], removed: [], issues: [] };

  const { data, error } = await db.from('bookings')
    .select('id, kind, start_date, end_date, airbnb_code, airbnb_auto')
    .or(`end_date.gt.${today},airbnb_code.not.is.null`);
  if (error) throw new Error(error.message);
  const rows = data as Row[];

  const reserved = events.filter((e) => e.reserved && e.code && e.end > today);
  for (const e of reserved) {
    const code = e.code!;
    const mine = rows.find((b) => b.airbnb_code === code);
    if (mine) {
      // Réservation déjà reliée : suivre un changement de dates
      if (mine.start_date === e.start && mine.end_date === e.end) continue;
      const { error } = await db.from('bookings').update({ start_date: e.start, end_date: e.end }).eq('id', mine.id);
      if (error) report.issues.push(`${label(code, e.start, e.end)} : dates non reportées dans le planning (${error.message})`);
      else {
        report.moved.push(`${code} : ${fmt(mine.start_date)} → ${fmt(mine.end_date)} devient ${fmt(e.start)} → ${fmt(e.end)}`);
        Object.assign(mine, { start_date: e.start, end_date: e.end });
      }
      continue;
    }

    const over = rows.filter((b) => b.end_date > today && overlaps(b, e.start, e.end));
    if (!over.length) {
      const { data: created, error } = await db.from('bookings').insert({
        kind: 'location', start_date: e.start, end_date: e.end, guest: 'À compléter', platform: 'Airbnb',
        status: 'reserve', airbnb_code: code, airbnb_auto: true, comment: `Importée automatiquement d'Airbnb (${code})`,
      }).select('id, kind, start_date, end_date, airbnb_code, airbnb_auto').single();
      if (error) report.issues.push(`${label(code, e.start, e.end)} : non ajoutée au planning (${error.message})`);
      else { rows.push(created as Row); report.created.push(label(code, e.start, e.end)); }
    } else if (over.length === 1 && over[0].kind === 'location' && !over[0].airbnb_code
      && over[0].start_date === e.start && over[0].end_date === e.end) {
      // Location déjà saisie à la main aux mêmes dates : on la relie à la réservation Airbnb
      const { error } = await db.from('bookings').update({ airbnb_code: code, platform: 'Airbnb' }).eq('id', over[0].id);
      if (error) report.issues.push(`${label(code, e.start, e.end)} : ${error.message}`);
      else { over[0].airbnb_code = code; report.linked.push(label(code, e.start, e.end)); }
    } else {
      report.issues.push(`${label(code, e.start, e.end)} : chevauche le planning, à régler à la main`);
    }
  }

  // Annulations : une location importée, pas encore commencée et sans ligne financière,
  // est supprimée quand sa réservation disparaît du calendrier. Par prudence, rien n'est supprimé
  // si le calendrier ne contient plus aucune réservation (lien cassé ou réponse vide).
  const codes = new Set(events.map((e) => e.code).filter(Boolean));
  if (reserved.length) {
    for (const b of rows.filter((b) => b.airbnb_code && !codes.has(b.airbnb_code) && b.start_date > today)) {
      if (!b.airbnb_auto) continue;
      const { count } = await db.from('rental_lines').select('id', { count: 'exact', head: true }).eq('booking_id', b.id);
      if (count) continue;
      const { error } = await db.from('bookings').delete().eq('id', b.id);
      if (error) report.issues.push(`${label(b.airbnb_code!, b.start_date, b.end_date)} : annulée sur Airbnb, non supprimée (${error.message})`);
      else report.removed.push(label(b.airbnb_code!, b.start_date, b.end_date));
    }
  }
  return report;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

  const secret = Deno.env.get('NOTIFY_SECRET');
  const scheduled = !!secret && req.headers.get('x-notify-secret') === secret;
  if (!scheduled) {
    const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: isMember, error: memberErr } = await caller.rpc('is_member');
    if (memberErr || !isMember) return json({ error: 'Accès refusé' }, 403);
  }

  let events: AirbnbEvent[];
  try {
    events = await fetchAirbnbEvents();
  } catch (e) {
    return json({ error: (e as Error).message }, 502);
  }
  try {
    const report = await sync(events);
    return json({ events, report });
  } catch (e) {
    // Le calendrier reste affiché sur la page même si l'import échoue
    return json({ events, syncError: `Import dans le planning impossible : ${(e as Error).message}` });
  }
});
