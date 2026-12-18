// specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — le SAS départ ne défait que ce
// qu'il a encaissé lui-même.
//
// Le bug épinglé ici, constaté en production sur la réservation 22281 et **rejoué à l'identique dans
// le navigateur en dev** le 2026-08-31 : le client règle tout à la porte (« Encaisser en une fois »
// couvre le complément de fin de séjour depuis la v2.10.1), puis l'opérateur déroule le SAS départ.
// Le récap ne savait pas que l'argent était déjà rentré : aucun mode de règlement n'était
// pré-sélectionné, « Valider et terminer » envoyait donc `complementsSettled: false`, et le commit
// effaçait l'encaissement — laissant le groupe promettre une collecte dont une moitié était redevenue
// due, et deux écritures en comptabilité au lieu d'une carte.
//
// Le marqueur `endOfStayComplementPaidAtDeparture` est le miroir exact de `complementPaidAtArrival`
// côté arrivée : « pas maintenant » ne peut défaire qu'un encaissement que CE SAS a fait.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { create: createReservationsModel } = require('../domains/reservations/models/reservationsModel');
const { shimReadViews } = require('./readViewsFixture');
const { testDb, property, reservation } = require('./testDb');

const GROUP = '{"at":"2026-08-30","cash":0,"total":184.95,"buckets":["balance","endOfStayComplement"]}';

function makeDb() {
  const db = testDb();
  property(db, { id: 7, defaultCautionAmount: 500 });
  return db;
}

// The one test below that proves the behaviour on a table WITHOUT the marker column needs a hand-built `reservations`.
function makeDbWithoutMarker() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    -- legacy schema: the test proves the departure SAS still works on a reservations table lacking endOfStayComplementPaidAtDeparture
    CREATE TABLE reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'reservation',
      clientId INTEGER, propertyId INTEGER, startDate TEXT, endDate TEXT, platform TEXT DEFAULT 'direct',
      adults INTEGER NOT NULL DEFAULT 0, teens INTEGER NOT NULL DEFAULT 0, children INTEGER NOT NULL DEFAULT 0, babies INTEGER NOT NULL DEFAULT 0,
      cautionAmount REAL DEFAULT 0, cautionReceived INTEGER DEFAULT 0, cautionWaived INTEGER NOT NULL DEFAULT 0, cautionReceivedDate TEXT,
      cautionReturned INTEGER DEFAULT 0, cautionReturnedDate TEXT,
      complementAmount REAL NOT NULL DEFAULT 0, complementPaid INTEGER NOT NULL DEFAULT 0,
      complementPaidDate TEXT, complementPaidCash INTEGER NOT NULL DEFAULT 0,
      complementDeferredToCheckout INTEGER NOT NULL DEFAULT 0,
      complementAmountOverride REAL, endOfStayComplementAmountOverride REAL,
      endOfStayComplementAmount REAL NOT NULL DEFAULT 0, endOfStayComplementPaid INTEGER NOT NULL DEFAULT 0,
      endOfStayComplementPaidDate TEXT, endOfStayComplementPaidCash INTEGER NOT NULL DEFAULT 0, endOfStayComplementDetail TEXT,
      balanceAmount REAL NOT NULL DEFAULT 0, balancePaid INTEGER NOT NULL DEFAULT 0, balancePaidDate TEXT,
      balancePaidCash INTEGER NOT NULL DEFAULT 0, balancePaidAtArrival INTEGER NOT NULL DEFAULT 0,
      depositAmount REAL NOT NULL DEFAULT 0, depositPaid INTEGER NOT NULL DEFAULT 0, depositPaidDate TEXT,
      depositPaidCash INTEGER NOT NULL DEFAULT 0, depositPaidAtArrival INTEGER NOT NULL DEFAULT 0,
      depositDisabled INTEGER NOT NULL DEFAULT 0, complementPaidAtArrival INTEGER NOT NULL DEFAULT 0,
      arrivalPaymentGroup TEXT, arrivalPaymentReduction REAL, arrivalPaymentTip REAL,
      arrivalExtrasBaseline TEXT, midStaySettledNotes TEXT,
      arrivalSasDoneAt TEXT, departureSasDoneAt TEXT,
      checkInReady INTEGER DEFAULT 0, checkInDone INTEGER DEFAULT 0, checkOutDone INTEGER DEFAULT 0,
      extinguisherSealOkAtArrival INTEGER, extinguisherSealOkAtDeparture INTEGER,
      breakfastTime TEXT,
      breakfastCoffee INTEGER NOT NULL DEFAULT 0, breakfastTea INTEGER NOT NULL DEFAULT 0,
      breakfastChocolate INTEGER NOT NULL DEFAULT 0, breakfastMilk INTEGER NOT NULL DEFAULT 0,
      breakfastPastries INTEGER NOT NULL DEFAULT 0, breakfastCereals INTEGER NOT NULL DEFAULT 0,
      breakfastBread REAL NOT NULL DEFAULT 0, breakfastNotifiedDate TEXT,
      breakfastNote TEXT, departureHandoverNote TEXT,
      updatedAt TEXT
    );
    CREATE TABLE reservation_custom_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL, description TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0, offered INTEGER NOT NULL DEFAULT 0, sortOrder INTEGER NOT NULL DEFAULT 0,
      inComplement INTEGER NOT NULL DEFAULT 0, acompteContribTtc REAL, soldeContribTtc REAL,
      sasArrivalOrigin INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE options (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, autoOptionType TEXT, price REAL DEFAULT 0, priceType TEXT DEFAULT 'per_stay');
    CREATE TABLE reservation_options (
      reservationId INTEGER NOT NULL, optionId INTEGER NOT NULL,
      quantity REAL DEFAULT 1, unitPrice REAL NOT NULL DEFAULT 0, billedUnits REAL NOT NULL DEFAULT 0,
      priceType TEXT NOT NULL DEFAULT 'per_stay', totalPrice REAL DEFAULT 0, offered INTEGER NOT NULL DEFAULT 0,
      inComplement INTEGER NOT NULL DEFAULT 0, acompteContribTtc REAL, soldeContribTtc REAL,
      sasArrivalOrigin INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (reservationId, optionId)
    );
    CREATE TABLE reservation_nights (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL, date TEXT);
    CREATE TABLE property_option_prices (propertyId INTEGER, optionId INTEGER, price REAL, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE linen_priced_items (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, price REAL NOT NULL DEFAULT 0, category TEXT NOT NULL DEFAULT 'bed', sortOrder INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE repair_amounts (id INTEGER PRIMARY KEY AUTOINCREMENT, repairKey TEXT, label TEXT NOT NULL, price REAL NOT NULL DEFAULT 0, sortOrder INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY AUTOINCREMENT, defaultCautionAmount REAL DEFAULT 0);
  `);
  db.prepare('INSERT INTO properties (id, defaultCautionAmount) VALUES (7, 500)').run();
  return db;
}

// La forme exacte de la production : plateforme directe, acompte désactivé, aucun complément
// d'arrivée, 50 € de complément de fin de séjour — le tout encaissé à la porte le 30/08.
function seedPaidAtTheDoor(db) {
  reservation(db, {
    id: 1, propertyId: 7, adults: 2, startDate: '2026-08-30', endDate: '2026-08-31', balanceAmount: 134.95, balancePaid: 1, balancePaidDate: '2026-08-30',
    endOfStayComplementAmount: 50, endOfStayComplementPaid: 1, endOfStayComplementPaidDate: '2026-08-30',
    endOfStayComplementDetail: '[{"label":"Le repas des trappeurs","qty":2,"unitPrice":25,"amount":50,"source":"midStayExtra","key":"opt:16"}]',
    arrivalPaymentGroup: GROUP, arrivalSasDoneAt: '2026-08-30 16:30:00',
  });
  return db;
}

const read = (db) => db.prepare(`SELECT endOfStayComplementPaid AS paid, endOfStayComplementPaidDate AS date,
  endOfStayComplementAmount AS amount, endOfStayComplementPaidAtDeparture AS mine,
  arrivalPaymentGroup AS grp FROM reservations WHERE id = 1`).get();

// Ce que le récap envoie quand aucun mode de règlement n'est sélectionné : le geste EXACT qui a
// détruit le paiement de Testy.
const VALIDATED_WITH_NO_MODE = { complementsSettled: false, extinguisherSealOkAtDeparture: 1 };

test('un complément encaissé À LA PORTE survit à un départ validé sans mode de règlement', () => {
  const db = seedPaidAtTheDoor(makeDb());
  createReservationsModel(db).commitDepartureSas(1, VALIDATED_WITH_NO_MODE);
  const r = read(db);
  assert.equal(r.paid, 1, 'toujours encaissé');
  assert.equal(r.date, '2026-08-30', "et à SA date, pas à celle du départ");
  // Le MONTANT du complément n'est pas assuré ici : le commit reconstruit le détail à partir de ce
  // que le récap renvoie, et la conservation d'une ligne vendue en séjour passe par la machinerie
  // mid-stay (baseline + notes) absente de ce schéma minimal. Vérifié dans le navigateur à la place —
  // les 50 € survivent au départ et se retrouvent dans la carte de la Comptabilité (§7 de la spec).
  assert.equal(r.mine, 0, "le SAS départ n'en est jamais devenu propriétaire");
  assert.equal(r.grp, GROUP, 'le paiement unique reste vrai');
});

test('le SAS départ encaisse : il devient propriétaire, et peut donc se dédire', () => {
  const db = makeDb();
  reservation(db, { id: 1, propertyId: 7, adults: 2, endOfStayComplementAmount: 50, endOfStayComplementPaid: 0 });
  const model = createReservationsModel(db);

  model.commitDepartureSas(1, {
    complementsSettled: true,
    complementsPaidCash: false,
    endOfStayComplementDetail: [{ label: 'Ménage de fin de séjour', amount: 50 }],
  });
  assert.equal(read(db).paid, 1);
  assert.equal(read(db).amount, 50);
  assert.equal(read(db).mine, 1, "c'est bien lui qui a encaissé");

  // Il se ravise en rouvrant le SAS : là, et là seulement, il a le droit de défaire.
  model.commitDepartureSas(1, VALIDATED_WITH_NO_MODE);
  const r = read(db);
  assert.equal(r.paid, 0, 'il défait ce qu’il a fait');
  assert.equal(r.date, null);
  assert.equal(r.mine, 0, 'et il rend la propriété');
});

test('re-valider un départ sur un complément déjà réglé ailleurs n’en fait pas le propriétaire', () => {
  // Sinon le bug reviendrait d’un cran plus loin : le passage SUIVANT se croirait autorisé à
  // dé-payer l’argent de la porte. Trouvé au test de bout en bout, pas par le raisonnement.
  const db = seedPaidAtTheDoor(makeDb());
  const model = createReservationsModel(db);
  model.commitDepartureSas(1, { complementsSettled: true, complementsPaidCash: false });
  assert.equal(read(db).mine, 0, 'aucun encaissement n’a eu lieu ici');
  assert.equal(read(db).date, '2026-08-30', 'la date de la collecte réelle est conservée');

  model.commitDepartureSas(1, VALIDATED_WITH_NO_MODE);
  assert.equal(read(db).paid, 1, 'et le passage suivant ne peut toujours pas l’effacer');
});

test('le montant du complément n’est pas re-daté par un départ qui ne l’encaisse pas', () => {
  const db = seedPaidAtTheDoor(makeDb());
  createReservationsModel(db).commitDepartureSas(1, { complementsSettled: true });
  assert.equal(read(db).date, '2026-08-30');
});

test('sans la colonne marqueur, le comportement d’avant la règle 9bis est conservé', () => {
  // Plusieurs suites construisent un schéma minimal : elles ne connaissent aucun autre encaisseur
  // que le SAS, et doivent continuer de passer.
  const db = makeDbWithoutMarker();
  db.prepare(`INSERT INTO reservations (id, propertyId, adults, endOfStayComplementAmount, endOfStayComplementPaid, endOfStayComplementPaidDate)
              VALUES (1, 7, 2, 50, 1, '2026-08-30')`).run();
  createReservationsModel(db).commitDepartureSas(1, VALIDATED_WITH_NO_MODE);
  const r = db.prepare('SELECT endOfStayComplementPaid AS paid FROM reservations WHERE id = 1').get();
  assert.equal(r.paid, 0);
});

// ── specs/sas/arrival-payment-detail-and-adjustment.md rule 23 ────────────────────
// La réduction meurt avec le groupe, y compris quand c'est le SAS ARRIVÉE rejoué en « Plus tard »
// qui le retire. Laissée derrière, elle minorerait la comptabilité au nom d'une collecte disparue.
test('un SAS arrivée rejoué en « Plus tard » efface aussi la réduction', () => {
  const db = makeDb();
  reservation(db, {
    id: 1, propertyId: 7, adults: 2, balanceAmount: 400, balancePaid: 1, complementAmount: 100, complementPaid: 1,
    arrivalPaymentGroup: '{"at":"2026-08-30","cash":0,"total":450,"buckets":["balance","complement"]}', arrivalPaymentReduction: 50,
  });

  createReservationsModel(db).commitArrivalSas(1, {
    stayPaid: false, complementSettled: false, groupArrivalPayment: false,
  });

  const r = db.prepare(`SELECT arrivalPaymentGroup AS grp, arrivalPaymentReduction AS red
                        FROM reservations WHERE id = 1`).get();
  assert.equal(r.grp, null, 'le groupe est retiré');
  assert.equal(r.red, null, 'et la réduction avec lui');
});
