// Afbeeldingen voor in mails (bv. het positieverloop in de Winterstop-mail).
//
// Een mail kan geen afbeelding "inlijnen" via de Resend Batch API (die ondersteunt geen
// bijlagen), dus de app uploadt de JPG hier en de mail verwijst met een gewone <img>-URL
// naar deze functie. Beelden zijn immutable (willekeurig id, nooit overschreven), dus lang
// cachen is veilig; de laatste 20 blijven bewaard, oudere worden opgeruimd.
//
// GET  ?id=<24 hex>                 -> de JPG (publiek: mailprogramma's moeten 'm kunnen laden)
// POST { afbeelding: <base64 JPG> } -> { ok, id }   (alleen admin, x-wachtwoord)
import { getStore } from "@netlify/blobs";
import { randomBytes } from "node:crypto";

const MAX_BYTES = 3 * 1024 * 1024;
const BEWAAR = 20;
const ID_PATROON = /^[a-f0-9]{24}$/;

export default async (req) => {
  const store = getStore("eth-scorito-bbq");

  if (req.method === "GET") {
    const id = new URL(req.url).searchParams.get("id") || "";
    if (!ID_PATROON.test(id)) return new Response("Niet gevonden", { status: 404 });
    const buf = await store.get(`mailbeeld-${id}`, { type: "arrayBuffer" });
    if (!buf) return new Response("Niet gevonden", { status: 404 });
    return new Response(buf, {
      headers: {
        "content-type": "image/jpeg",
        "cache-control": "public, max-age=31536000, immutable"
      }
    });
  }

  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const isAdmin = !!process.env.ADMIN_WACHTWOORD &&
    (req.headers.get("x-wachtwoord") || "") === process.env.ADMIN_WACHTWOORD;
  if (!isAdmin) return Response.json({ fout: "Geen toegang — log in als admin." }, { status: 401 });

  let body;
  try { body = await req.json(); } catch { body = null; }
  const ruw = String((body && body.afbeelding) || "").replace(/^data:image\/jpeg;base64,/, "");
  if (!ruw) return Response.json({ fout: "Geen afbeelding ontvangen." }, { status: 400 });

  const bytes = Buffer.from(ruw, "base64");
  if (!bytes.length || bytes.length > MAX_BYTES) {
    return Response.json({ fout: "De afbeelding is leeg of groter dan 3 MB." }, { status: 400 });
  }
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) {
    return Response.json({ fout: "Alleen JPG-afbeeldingen zijn toegestaan." }, { status: 400 });
  }

  const id = randomBytes(12).toString("hex");
  await store.set(`mailbeeld-${id}`, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

  const index = (await store.get("mailbeelden-index", { type: "json" })) || [];
  index.push(id);
  while (index.length > BEWAAR) {
    const oud = index.shift();
    try { await store.delete(`mailbeeld-${oud}`); } catch { /* opruimen is bijzaak */ }
  }
  await store.setJSON("mailbeelden-index", index);

  return Response.json({ ok: true, id });
};
