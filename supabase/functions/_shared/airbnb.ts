// Lecture du calendrier Airbnb de la villa (export iCal, secret AIRBNB_ICAL_URL).
export interface AirbnbEvent { start: string; end: string; reserved: boolean; code: string | null; url: string | null }

const isoDate = (v: string) => `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;

export async function fetchAirbnbEvents(): Promise<AirbnbEvent[]> {
  const icalUrl = Deno.env.get('AIRBNB_ICAL_URL');
  if (!icalUrl) throw new Error('Lien du calendrier Airbnb non configuré');
  const res = await fetch(icalUrl);
  if (!res.ok) throw new Error(`Calendrier Airbnb indisponible (${res.status})`);
  const text = await res.text();
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('Calendrier Airbnb illisible');

  // Les lignes longues sont repliées : une ligne qui commence par une espace prolonge la précédente
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const events: AirbnbEvent[] = [];
  let cur: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT' && cur) {
      if (cur.DTSTART && cur.DTEND) {
        // Le numéro de téléphone de la description n'est pas renvoyé
        const url = cur.DESCRIPTION?.match(/https:\/\/\S+?(?=\n|\s|$)/)?.[0] ?? null;
        events.push({
          start: isoDate(cur.DTSTART),
          end: isoDate(cur.DTEND),
          reserved: /reserved/i.test(cur.SUMMARY ?? ''),
          code: url?.match(/HM[A-Z0-9]+/)?.[0] ?? null,
          url,
        });
      }
      cur = null;
    } else if (cur) {
      const i = line.indexOf(':');
      if (i > 0) cur[line.slice(0, i).split(';')[0]] = line.slice(i + 1);
    }
  }
  return events.sort((a, b) => a.start.localeCompare(b.start));
}
