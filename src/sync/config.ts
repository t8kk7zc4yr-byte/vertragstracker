/**
 * Adresse und öffentlicher Schlüssel des eigenen Supabase-Projekts. Beide dürfen öffentlich sein:
 * Den Zugriff regeln Anmeldung und Datenbankregeln. Ohne Angabe läuft die App rein lokal.
 */
export interface Server {
  url: string;
  key: string;
}

const url = import.meta.env.VITE_SERVER_URL as string | undefined;
const key = import.meta.env.VITE_SERVER_KEY as string | undefined;
export const SERVER: Server | null = url && key ? { url, key } : null;
