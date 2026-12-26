import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, type Db, migrate } from "../src/db.js";
import { upcomingEvents, yearlyEvents } from "../src/events.js";
import { checkFollows, follow, isPushService, pushMessages, remindEvents, subscribe } from "../src/follows.js";
import { submitPrice } from "../src/prices/ingest.js";

const url = process.env.TEST_DATABASE_URL ?? "postgres://prix:prix@localhost:5432/prix_test";
let db: Db, user: string, alpha: number, beta: number, n = 0;

const one = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows[0].id;
const product = () => one("INSERT INTO products (name, category_id, quantity, unit) VALUES ($1, 1, 500, 'g') RETURNING id", [`Suivi ${++n}`]) as Promise<number>;
const price = (productId: number, storeId: number, amount: number, source = "staff") => submitPrice(db, { productId, storeId, amount, source, observedAt: new Date() });
const inbox = async () => (await db.query("SELECT kind, title, body, url FROM notifications WHERE user_id = $1 ORDER BY id", [user])).rows;

beforeAll(async () => {
  db = createPool(url);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await migrate(db);
  user = await one("INSERT INTO users (email, display_name, password_hash) VALUES ('suivi@test.pf', 'Suivi', 'x') RETURNING id");
  [alpha, beta] = await Promise.all(["Alpha", "Beta"].map((name) => one("INSERT INTO stores (region_id, name, area) VALUES (1, $1, 'Tahiti') RETURNING id", [name]))) as [number, number];
});
afterAll(() => db.end());

describe("alertes de prix", () => {
  it("prévient une seule fois d'une baisse, même si deux contrôles se croisent", async () => {
    const p = await product();
    await price(p, alpha, 1000);
    await follow(db, user, p, "Tahiti", null);
    expect(await checkFollows(db)).toEqual([]);
    await price(p, beta, 800);
    const sent = (await Promise.all([checkFollows(db), checkFollows(db)])).flat();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ userId: user, title: `Suivi ${n} : 800\u00a0F`, body: "En baisse chez Beta. Le meilleur prix était de 1\u202f000\u00a0F.", url: `/produit/${p}` });
    expect(await checkFollows(db)).toEqual([]);
  });
  it("attend le prix souhaité", async () => {
    const p = await product();
    await price(p, alpha, 1000);
    await follow(db, user, p, "Tahiti", 700);
    await price(p, alpha, 850);
    expect(await checkFollows(db)).toEqual([]);
    await price(p, alpha, 690);
    expect(await checkFollows(db)).toHaveLength(1);
  });
  it("ignore un prix non vérifié et ne prend pas un prix vieilli pour une hausse", async () => {
    const p = await product();
    await price(p, alpha, 500);
    await price(p, beta, 900);
    await follow(db, user, p, "Tahiti", null);
    const before = (await inbox()).length;
    await price(p, beta, 450, "user");
    await db.query("UPDATE current_prices SET last_verified_at = now() - interval '10 days' WHERE product_id = $1 AND store_id = $2", [p, alpha]);
    await price(p, beta, 900);
    expect(await checkFollows(db)).toEqual([]);
    // Le prix d'Alpha est revu, inchangé : rien n'a baissé.
    await price(p, alpha, 500);
    expect(await checkFollows(db)).toEqual([]);
    expect(await inbox()).toHaveLength(before);
  });
  it("note une vraie hausse dans l'application, sans déranger l'appareil", async () => {
    const p = await product();
    await price(p, alpha, 500);
    await follow(db, user, p, "Tahiti", null);
    await price(p, alpha, 600);
    expect(await checkFollows(db)).toEqual([]);
    expect((await inbox()).at(-1)).toMatchObject({ kind: "rise", title: `Suivi ${n} : 600\u00a0F` });
  });
  it("oublie un appareil désinscrit et n'écrit qu'aux services de notification", async () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/x", "https://wns2-par02p.notify.windows.com/w/?t=x"]) expect(isPushService(ok)).toBe(true);
    for (const no of ["http://fcm.googleapis.com/x", "https://exemple.pf/x", "https://fcm.googleapis.com.exemple.pf/x", "https://fcm.googleapis.com:8443/x", "https://a@fcm.googleapis.com/x", "x"]) expect(isPushService(no)).toBe(false);
    await subscribe(db, user, { endpoint: "https://fcm.googleapis.com/a", p256dh: "p", auth: "a" });
    await subscribe(db, user, { endpoint: "https://fcm.googleapis.com/b", p256dh: "p", auth: "a" });
    const seen: string[] = [];
    await pushMessages(db, [{ id: 1, userId: user, title: "T", body: "B", url: "/suivi" }], async (s, payload) => {
      seen.push(payload);
      if (s.endpoint.endsWith("/a")) throw Object.assign(new Error("parti"), { statusCode: 410 });
    });
    expect(JSON.parse(seen[0]!)).toEqual({ title: "T", body: "B", url: "/suivi" });
    expect((await db.query("SELECT endpoint FROM push_subscriptions")).rows).toEqual([{ endpoint: "https://fcm.googleapis.com/b" }]);
  });
});

describe("calendrier", () => {
  it("calcule les dates mobiles", () => {
    const y = (year: number) => Object.fromEntries(yearlyEvents(year));
    expect(y(2027)).toMatchObject({ "Pâques": "2027-03-28", "Fête des mères": "2027-05-30", "Fête des pères": "2027-06-20", "Black Friday": "2027-11-26" });
    // Le dernier dimanche de mai 2026 n'est pas la Pentecôte (24 mai), celui de 2023 l'était (28 mai).
    expect(y(2026)["Fête des mères"]).toBe("2026-05-31");
    expect(y(2023)["Fête des mères"]).toBe("2023-06-04");
  });
  it("couvre l'année à venir, dans l'ordre", async () => {
    const names = (await upcomingEvents(db, "2026-12-26")).map((e) => e.name);
    expect(names).toEqual(["Nouvel An", "Nouvel An chinois", "Saint-Valentin", "Pâques", "Fête des mères", "Fête des pères", "Rentrée scolaire", "Toussaint", "Matari'i i ni'a", "Black Friday", "Noël"]);
  });
  it("rappelle un événement une seule fois, et seulement sur demande", async () => {
    const now = new Date("2027-01-28T20:00:00Z");
    expect(await remindEvents(db, now)).toEqual([]);
    await db.query("UPDATE users SET remind_events = true");
    expect((await remindEvents(db, now)).map((m) => m.title)).toEqual(["Nouvel An chinois, le 6 février"]);
    expect(await remindEvents(db, now)).toEqual([]);
  });
});
