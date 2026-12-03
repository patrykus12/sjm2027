// ===== Wydarzenia losowe i decyzje =====
// Każde wydarzenie: id, kategoria, waga, cooldown (w turach), faza (season/summer/any),
// warunek when() zwracający kontekst (lub null), tytuł, treść i decyzje (albo auto – zdarzenie informacyjne).
SJM.EV = (function () {
  const U = SJM.U, W = SJM.W, M = SJM.M;
  const st = () => SJM.state;
  const P = () => st().player;
  const CHANCE = { season: 0.38, summer: 0.12 }; // szansa na wydarzenie w turze (lato: tydzień letni w kalendarzu)
  const MAX_PENDING = 2;

  function data() {
    const s = st();
    if (!s.ev) s.ev = { pending: [], last: {}, queue: [], seasonEnd: [], lastCat: null, count: 0 };
    return s.ev;
  }
  const now = () => M.turn();

  // ---------- Pomocnicze efekty ----------
  const my = () => M.myJumpers();
  const J = (id) => st().jumpers[id];
  const nm = (j) => (j ? W.fullName(j) : '?');
  const pick = (arr) => (arr.length ? U.pick(arr) : null);
  const ovr = (j) => W.overall(j);
  const age = (j) => W.age(j);
  const k = (v) => U.money(v);
  const chance = (p) => Math.random() < p;
  function money(v, label) { M.ledger('events', Math.round(v), label); }
  function board(v) { P().board = U.clamp(P().board + v, 0, 100); }
  function pop(v) { P().popularity = U.clamp(P().popularity + v, 0, 100); }
  function morale(j, v) { if (j) j.morale = U.clamp(j.morale + v, 0, 100); }
  function form(j, v) { if (j) j.form = U.clamp(j.form + v, -10, 10); }
  function fatigue(j, v) { if (j) j.fatigue = U.clamp(j.fatigue + v, 0, 100); }
  function attr(j, key, v) { if (j) j.attrs[key] = U.clamp(j.attrs[key] + v, 5, 99.5); }
  function attrsAll(j, v) { SJM.ATTRS.forEach((a) => attr(j, a.key, v)); }
  function injure(j, w) { if (j) j.injury = Math.max(j.injury, w); }
  function suspend(j, w) { if (j) j.suspended = Math.max(j.suspended || 0, w); }
  function mod(key, value, weeks, label) { M.addMod(key, value, weeks, label); }
  function schedule(id, turns, ctx) { data().queue.push({ id, at: now() + turns, ctx: ctx || {} }); }
  function atSeasonEnd(id, ctx) { data().seasonEnd.push({ id, ctx: ctx || {} }); }
  const group = (g) => my().filter((j) => j.group === g);
  const healthy = (arr) => arr.filter((j) => j.injury <= 0 && !(j.suspended > 0));
  const upcoming = () => st().calendar.weeks[st().week];
  const staff = (r) => P().staff[r];
  const sName = (x) => (x ? x.first + ' ' + x.last : '?');
  // odejście sztabowca w trakcie sezonu: trafia na rynek (nie chce już z nami rozmawiać), obowiązki przejmuje p.o.
  const staffLeaves = (role, toMarket = true) => {
    const x = staff(role);
    P().staff[role] = null;
    if (toMarket) { x.blocked = (x.blocked || []).concat(st().nation); st().staffMarket.push(x); }
    const po = M.interimStaff(role);
    return `Do końca sezonu obowiązki pełni ${sName(po)} (p.o., jakość ${po.quality}). Następcę wybierzesz w oknie kontraktowym po sezonie.`;
  };
  const natName = (c) => W.nationData(c).name;
  const myRank = () => M.ncOrder().indexOf(st().nation) + 1;
  const hasPts = () => Object.keys(st().standings.nc).length > 0;
  const bigHills = () => P().hills.filter((h) => h.K >= 85 && !h.building);
  const anyHill = () => P().hills.filter((h) => !h.building);
  const hill = (id) => P().hills.find((h) => h.id === id);
  const strongerNation = () => pick(SJM.NATIONS.filter((n) => n.code !== st().nation && n.strength >= 80)).code;
  const weakerNation = () => pick(SJM.NATIONS.filter((n) => n.code !== st().nation && n.strength < 55)).code;
  const OTHER_SPORTS = ['gimnastyki sportowej', 'akrobatyki', 'skoków do wody', 'snowboardu', 'narciarstwa alpejskiego', 'lekkoatletyki (skok wzwyż)'];

  // ---------- Szanse powodzenia (jak w CK3) ----------
  // Decyzja: { t, cost?, pay?, hint? + fx? (skutek pewny), odds?: (c) => [[opis, wartość], ...], ok: {hint, fx}, fail: {hint, fx} }
  // Szansa = suma czynników (baza + modyfikatory), przycięta do 5–95%. Wynik losowany w chwili decyzji.
  const B = (v) => ['Szansa bazowa', v];
  const F = (label, v) => [label, v];
  const IF = (cond, label, v) => (cond ? [label, v] : null);
  function S(role, w = 0.3) {
    const x = staff(role), ro = SJM.STAFF_ROLES[role].name;
    return x ? [`${ro}: ${sName(x)} (jakość ${x.quality})`, ((x.quality - 50) / 100) * w] : [`${ro}: brak`, -w / 3];
  }
  const MEN = (j, w = 0.4) => (j ? [`Psychika: ${nm(j)} (${Math.round(j.attrs.mental)})`, ((j.attrs.mental - 70) / 100) * w] : null);
  const MOR = (j, w = 0.3) => (j ? [`Morale: ${nm(j)} (${Math.round(j.morale)})`, ((j.morale - 50) / 100) * w] : null);
  const POP = (w = 0.25) => [`Popularność federacji (${Math.round(P().popularity)})`, ((P().popularity - 50) / 100) * w];
  const BRD = (w = 0.25) => [`Zaufanie zarządu (${Math.round(P().board)})`, ((P().board - 50) / 100) * w];
  const TR = (j, key, v) => (j && (j.known || []).includes(key) ? [`${SJM.TRAITS[key].icon} ${SJM.TRAITS[key].name}`, v] : null);
  const MIN_P = 0.05, MAX_P = 0.95;
  function oddsOf(c, ctx) {
    if (!c.odds) return null;
    const raw = c.odds(ctx).filter(Boolean).filter(([, v], i) => i === 0 || Math.abs(v) >= 0.005);
    const sum = raw.reduce((a, [, v]) => a + v, 0);
    return { p: U.clamp(sum, MIN_P, MAX_P), factors: raw.map(([label, v]) => ({ label, v })) };
  }
  // wykonanie decyzji; forced: true/false wymusza wynik (testy)
  function outcome(c, ctx, forced) {
    const o = oddsOf(c, ctx);
    const cost = c.cost ? c.cost(ctx) : 0;
    if (cost > 0 && c.pay !== false) money(-cost, c.pay || val(c.t, ctx));
    const parts = [];
    if (c.now) parts.push(c.now(ctx));
    let success = null;
    if (o) {
      success = forced !== undefined ? !!forced : Math.random() < o.p;
      const br = success ? c.ok : c.fail;
      if (br && br.fx) parts.push(br.fx(ctx));
    }
    return { text: parts.filter(Boolean).join(' ') || 'Decyzja została podjęta.', p: o ? o.p : null, success };
  }
  const rollLine = (r) => (r.p == null ? '' : `🎲 Szansa ${Math.round(r.p * 100)}% – ${r.success ? '<b class="pos">powodzenie</b>' : '<b class="neg">niepowodzenie</b>'}<br>`);

  // ---------- Szablony wydarzeń ----------
  const T = [
    // ===================== ZAWODNICY =====================
    {
      id: 'star_criticism', cat: 'zawodnicy', w: 6, phase: 'season',
      when: () => { const j = pick(group('A').filter((x) => ovr(x) > 85 && x.morale < 60)); return j && staff('coachA') ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} krytykuje trenera w mediach`,
      text: (c) => `W wywiadzie dla telewizji ${nm(J(c.jid))} stwierdził, że „plan treningowy kadry A nie odpowiada jego potrzebom". Trener ${sName(staff('coachA'))} jest wyraźnie urażony, a dziennikarze dzwonią po komentarz.`,
      choices: [
        { t: 'Publicznie upomnieć zawodnika', hint: 'zarząd +2', fx: () => { board(2); return 'Zarząd docenia stanowczość.'; }, odds: (c) => [B(0.5), MEN(J(c.jid)), S('psych', 0.2)], ok: { hint: 'przyjmuje krytykę (morale −4)', fx: (c) => { morale(J(c.jid), -4); return 'Zawodnik przyjął upomnienie i przeprosił trenera.'; } }, fail: { hint: 'obraża się (morale −14, forma −1)', fx: (c) => { morale(J(c.jid), -14); form(J(c.jid), -1); return 'Zawodnik obraził się i zamknął w sobie.'; } } },
        { t: 'Rozmowa w cztery oczy', odds: (c) => [B(0.5), S('psych'), MOR(J(c.jid))], ok: { hint: 'zgoda w kadrze (morale +10)', fx: (c) => { morale(J(c.jid), 10); return 'Szczera rozmowa oczyściła atmosferę – zawodnik przeprosił trenera.'; } }, fail: { hint: 'napięcie zostaje (trening −3% na 6 tyg., zarząd −2)', fx: () => { mod('train', -0.03, 6, 'Napięcia w kadrze A'); board(-2); return 'Rozmowa niewiele dała – w kadrze wciąż czuć napięcie, a zarząd pyta o brak reakcji.'; } } },
        { t: 'Stanąć po stronie zawodnika', hint: 'morale zawodnika +15, zarząd −2', fx: (c) => { morale(J(c.jid), 15); board(-2); return 'Zawodnik jest zachwycony.'; }, odds: () => [B(0.4), S('coachA', 0.3)], ok: { hint: 'trener przełyka urazę', fx: () => 'Trener główny zachował profesjonalizm.' }, fail: { hint: 'trener obrażony (trening −6% na 8 tyg.)', fx: () => { mod('train', -0.06, 8, 'Obrażony trener główny'); return 'Trener główny traci zapał do pracy.'; } } },
      ],
    },
    {
      id: 'form_crisis', cat: 'zawodnicy', w: 8, phase: 'season',
      when: () => { const j = pick(group('A').filter((x) => x.form < -3 && x.injury <= 0)); return j ? { jid: j.id } : null; },
      title: (c) => `Kryzys formy: ${nm(J(c.jid))}`,
      text: (c) => `${nm(J(c.jid))} od kilku tygodni skacze wyraźnie poniżej oczekiwań. Sztab proponuje kilka rozwiązań.`,
      choices: [
        { t: 'Indywidualny obóz w Planicy', cost: () => 25000, pay: 'Obóz indywidualny', hint: 'zmęczenie +10', fx: (c) => { fatigue(J(c.jid), 10); return ''; }, odds: (c) => [B(0.6), S('coachA'), MOR(J(c.jid), 0.2)], ok: { hint: 'forma +4', fx: (c) => { form(J(c.jid), 4); return 'Kilka spokojnych dni na skoczni przyniosło przełom – skoki znów są długie.'; } }, fail: { hint: 'forma +1', fx: (c) => { form(J(c.jid), 1); return 'Obóz dał niewiele – zawodnik wciąż szuka rytmu.'; } } },
        { t: 'Odpoczynek od startów (1 tydz.)', hint: 'opuści tydzień, zmęczenie −35', fx: (c) => { const j = J(c.jid); suspend(j, 1); fatigue(j, -35); return ''; }, odds: () => [B(0.6), S('physio')], ok: { hint: 'forma +3', fx: (c) => { form(J(c.jid), 3); return 'Świeżość wróciła – zawodnik skacze lżej.'; } }, fail: { hint: 'forma +0,5, morale −5', fx: (c) => { form(J(c.jid), 0.5); morale(J(c.jid), -5); return 'Przerwa niewiele zmieniła, a zawodnik jest zły, że nie startował.'; } } },
        { t: 'Zaufać mu i nic nie zmieniać', hint: 'morale +6', fx: (c) => { morale(J(c.jid), 6); return ''; }, odds: (c) => [B(0.35), MEN(J(c.jid)), MOR(J(c.jid))], ok: { hint: 'forma +3', fx: (c) => { form(J(c.jid), 3); return 'Zaufanie zadziałało – zawodnik złapał rytm.'; } }, fail: { hint: 'forma −1,5, morale −8', fx: (c) => { form(J(c.jid), -1.5); morale(J(c.jid), -8); return 'Niestety, kryzys się pogłębia.'; } } },
      ],
    },
    {
      id: 'junior_quit', cat: 'młodzież', w: 6, phase: 'any',
      when: () => { const j = pick(my().filter((x) => age(x) <= 18 && x.pot >= 75 && (x.group === 'J' || x.group === 'R'))); return j ? { jid: j.id } : null; },
      title: (c) => `Utalentowany junior chce rzucić skoki`,
      text: (c) => `${nm(J(c.jid))} (${age(J(c.jid))} l.) rozważa zakończenie kariery – rodzice wolą, by skupił się na nauce. Trenerzy uważają go za jeden z największych talentów w kraju.`,
      choices: [
        { t: 'Zaproponować stypendium naukowo-sportowe', cost: () => 20000, pay: 'Stypendium juniora', odds: (c) => [B(0.75), MOR(J(c.jid), 0.2)], ok: { hint: 'zostaje (morale +12)', fx: (c) => { morale(J(c.jid), 12); return 'Rodzina przyjęła stypendium – talent zostaje w skokach.'; } }, fail: { hint: 'odchodzi mimo stypendium', fx: (c) => { delete st().jumpers[c.jid]; return 'Rodzice byli nieugięci – pieniądze nie pomogły. Junior kończy ze skokami.'; } } },
        { t: 'Rozmowa z rodzicami', odds: (c) => [B(0.4), S('coachJ'), POP(0.2), MOR(J(c.jid), 0.2)], ok: { hint: 'zostaje (morale +6)', fx: (c) => { morale(J(c.jid), 6); return 'Udało się przekonać rodziców – junior zostaje.'; } }, fail: { hint: 'odchodzi', fx: (c) => { delete st().jumpers[c.jid]; return 'Rodzice byli nieugięci. Junior zakończył przygodę ze skokami.'; } } },
        { t: 'Uszanować decyzję', hint: 'odchodzi, popularność +0,5', fx: (c) => { delete st().jumpers[c.jid]; pop(0.5); return 'Junior odchodzi ze sportu. Media chwalą federację za szacunek dla rodziny.'; } },
      ],
    },
    {
      id: 'nationality_switch', cat: 'zawodnicy', w: 4, phase: 'any', cd: 30,
      when: () => { const j = pick(my().filter((x) => x.group !== 'A' && ovr(x) >= 68 && ovr(x) <= 86 && age(x) >= 19 && age(x) <= 28)); return j ? { jid: j.id, nat: weakerNation() } : null; },
      title: (c) => `${nm(J(c.jid))} może zmienić obywatelstwo`,
      text: (c) => `Federacja (${natName(c.nat)}) zaproponowała ${nm(J(c.jid))} starty w swoich barwach – z gwarancją miejsca w Pucharze Świata. Zawodnik ma poczucie, że u nas nie dostaje szans.`,
      choices: [
        { t: 'Obiecać miejsce w kadrze A', odds: (c) => [B(0.7), IF(group('A').length >= 8, 'Kadra A jest pełna – obietnica bez pokrycia', -0.3), MOR(J(c.jid))], ok: { hint: 'zostaje (do kadry A, jeśli jest miejsce; morale +15)', fx: (c) => { const j = J(c.jid); const err = M.setGroup(j.id, 'A'); morale(j, 15); return err ? 'Zawodnik uwierzył w obietnicę i czeka na miejsce w kadrze A.' : 'Zawodnik dołącza do kadry A i zostaje.'; } }, fail: { hint: 'nie wierzy i zmienia barwy', fx: (c) => { const j = J(c.jid); j.nation = c.nat; j.group = null; return `${nm(j)} nie uwierzył w obietnice – będzie skakał dla kraju: ${natName(c.nat)}.`; } } },
        { t: 'Zaproponować stypendium', cost: () => 40000, pay: 'Stypendium zatrzymujące', odds: (c) => [B(0.8), MOR(J(c.jid), 0.2)], ok: { hint: 'zostaje (morale +10)', fx: (c) => { morale(J(c.jid), 10); return 'Stypendium przekonało zawodnika do pozostania.'; } }, fail: { hint: 'i tak odchodzi', fx: (c) => { const j = J(c.jid); j.nation = c.nat; j.group = null; return `Pieniądze nie wystarczyły – ${nm(j)} wybiera barwy kraju: ${natName(c.nat)}.`; } } },
        { t: 'Pozwolić mu odejść za rekompensatą', hint: 'zawodnik zmienia barwy, +15 tys. €, popularność −1', fx: (c) => { const j = J(c.jid); j.nation = c.nat; j.group = null; pop(-1); money(15000, 'Rekompensata za zmianę barw'); return `${nm(j)} będzie od teraz skakał dla kraju: ${natName(c.nat)}. Tamtejsza federacja wypłaciła rekompensatę za szkolenie.`; } },
      ],
    },
    {
      id: 'party_scandal', cat: 'zawodnicy', w: 4, phase: 'season', cd: 25,
      when: () => { const j = pick(my().filter((x) => age(x) <= 25 && (x.group === 'A' || x.group === 'B'))); return j ? { jid: j.id } : null; },
      title: (c) => `Nocna impreza na zgrupowaniu`,
      text: (c) => `Media opublikowały zdjęcia ${nm(J(c.jid))} z nocnej imprezy w trakcie zgrupowania kadry. Kibice są podzieleni, zarząd czeka na reakcję.`,
      choices: [
        { t: 'Zawieszenie na 2 tygodnie', hint: 'nie wystartuje 2 tyg., zarząd +3', fx: (c) => { suspend(J(c.jid), 2); board(3); return 'Zarząd chwali dyscyplinę.'; }, odds: (c) => [B(0.5), MEN(J(c.jid))], ok: { hint: 'przyjmuje karę (morale −4)', fx: (c) => { morale(J(c.jid), -4); return 'Zawodnik przyjął karę i obiecał poprawę.'; } }, fail: { hint: 'obrażony (morale −12)', fx: (c) => { morale(J(c.jid), -12); return 'Zawodnik uważa karę za przesadną.'; } } },
        { t: 'Kara finansowa i rozmowa', hint: '+5 tys. € (kara), zarząd +1', fx: () => { money(5000, 'Kara regulaminowa'); board(1); return ''; }, odds: (c) => [B(0.55), S('psych', 0.25), MOR(J(c.jid))], ok: { hint: 'sprawa zamknięta (morale −2)', fx: (c) => { morale(J(c.jid), -2); return 'Zawodnik zapłacił karę i przeprosił kolegów.'; } }, fail: { hint: 'media drążą (popularność −1,5, morale −6)', fx: (c) => { pop(-1.5); morale(J(c.jid), -6); return 'Media uznały karę za symboliczną i drążą temat.'; } } },
        { t: 'Przymknąć oko', hint: 'morale zawodnika +4', fx: (c) => { morale(J(c.jid), 4); return ''; }, odds: () => [B(0.4), POP(0.3)], ok: { hint: 'sprawa ucicha', fx: () => 'Sprawa szybko ucichła.' }, fail: { hint: 'popularność −2, zarząd −3, morale kadry A −2', fx: () => { pop(-2); board(-3); group('A').forEach((x) => morale(x, -2)); return 'Reszta kadry odbiera to jako brak konsekwencji, a zarząd jest wściekły.'; } } },
      ],
    },
    {
      id: 'ski_brand', cat: 'zawodnicy', w: 5, phase: 'any',
      when: () => { const j = pick(group('A')); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} chce zmienić narty`,
      text: (c) => `${nm(J(c.jid))} jest przekonany, że nowy model nart innego producenta da mu kilka metrów. Zmiana sprzętu w trakcie sezonu to jednak ryzyko.`,
      choices: [
        { t: 'Kupić nowe narty i testować', cost: () => 30000, pay: 'Nowe narty', hint: 'forma −1 (adaptacja)', fx: (c) => { form(J(c.jid), -1); return ''; }, odds: () => [B(0.5), S('tech', 0.4)], ok: { hint: 'lot +2', fx: (c) => { attr(J(c.jid), 'flight', 2); return 'Nowe narty niosą wyraźnie dalej!'; } }, fail: { hint: 'narty nie pasują (forma −1,5, morale −3)', fx: (c) => { form(J(c.jid), -1.5); morale(J(c.jid), -3); return 'Nowe narty nie pasują do stylu zawodnika – wracamy do starych.'; } } },
        { t: 'Odmówić – zostajemy przy sprawdzonym sprzęcie', odds: (c) => [B(0.5), MEN(J(c.jid))], ok: { hint: 'morale −2', fx: (c) => { morale(J(c.jid), -2); return 'Zawodnik zrozumiał argumenty serwismenów.'; } }, fail: { hint: 'morale −9', fx: (c) => { morale(J(c.jid), -9); return 'Zawodnik jest przekonany, że odebrano mu kilka metrów.'; } } },
      ],
    },
    {
      id: 'personal_sponsor', cat: 'sponsorzy', w: 5, phase: 'any',
      when: () => { const j = pick(group('A').filter((x) => ovr(x) > 84)); return j ? { jid: j.id, amount: U.randInt(3, 8) * 10000 } : null; },
      title: (c) => `Osobisty sponsor dla ${nm(J(c.jid))}`,
      text: (c) => `Firma konkurencyjna wobec naszego sponsora generalnego chce podpisać osobisty kontrakt z ${nm(J(c.jid))}. Zawodnik bardzo na to liczy.`,
      choices: [
        { t: 'Zgodzić się', hint: 'morale +12', fx: (c) => { morale(J(c.jid), 12); return 'Zawodnik podpisał kontrakt.'; }, odds: () => [B(0.45), POP(0.3)], ok: { hint: 'sponsor generalny przełyka to', fx: () => 'Sponsor generalny nie robi problemów.' }, fail: { hint: 'sponsorzy −8% (10 tyg.)', fx: () => { mod('sponsor', -0.08, 10, 'Konflikt sponsorów'); return 'Sponsor generalny nie kryje niezadowolenia i obcina świadczenia.'; } } },
        { t: 'Odmówić – lojalność wobec sponsora', hint: 'morale −10, sponsorzy +4% (10 tyg.)', fx: (c) => { morale(J(c.jid), -10); mod('sponsor', 0.04, 10, 'Lojalność wobec sponsora'); return 'Sponsor generalny docenia lojalność, zawodnik jest rozczarowany.'; } },
        { t: 'Negocjować kompromis', odds: () => [B(0.45), POP(0.25), BRD(0.15)], ok: { hint: 'prowizja dla federacji, morale +8', fx: (c) => { money(c.amount, 'Prowizja od kontraktu sponsorskiego'); morale(J(c.jid), 8); return `Kompromis! Federacja otrzymuje ${k(c.amount)} prowizji.`; } }, fail: { hint: 'morale −4, sponsorzy −4% (8 tyg.)', fx: (c) => { morale(J(c.jid), -4); mod('sponsor', -0.04, 8, 'Nieudane negocjacje sponsorskie'); return 'Negocjacje zakończyły się fiaskiem – obie strony są niezadowolone.'; } } },
      ],
    },
    {
      id: 'veteran_retire', cat: 'zawodnicy', w: 5, phase: 'season', cd: 25,
      when: () => { const j = pick(my().filter((x) => age(x) >= 32 && (x.group === 'A' || x.group === 'B'))); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} myśli o końcu kariery`,
      text: (c) => `Doświadczony ${nm(J(c.jid))} (${age(J(c.jid))} l.) przyznał, że coraz trudniej mu się zmotywować. Rozważa zakończenie kariery jeszcze w tym sezonie.`,
      choices: [
        { t: 'Przekonać go do kontynuacji', odds: (c) => [B(0.55), MOR(J(c.jid)), S('psych', 0.2)], ok: { hint: 'zostaje z nową energią (morale +10)', fx: (c) => { morale(J(c.jid), 10); return 'Weteran zostaje – „jeszcze nie powiedziałem ostatniego słowa".'; } }, fail: { hint: 'zostaje bez serca (forma −2, morale −5)', fx: (c) => { form(J(c.jid), -2); morale(J(c.jid), -5); return 'Weteran został, ale bez przekonania – widać to na skoczni.'; } } },
        { t: 'Zaproponować mu posadę w sztabie po karierze', hint: 'kończy karierę teraz, tani trener na rynku, popularność +0,5', fx: (c) => { const j = J(c.jid); const x = W.genStaff(pick(['coachB', 'coachJ']), U.randInt(55, 72), st().nation); x.first = j.first; x.last = j.last; x.age = age(j); x.salary = Math.round(x.salary * 0.6 / 1000) * 1000; x.greed = 0.6; x.exJumper = true; st().staffMarket.unshift(x); delete st().jumpers[j.id]; pop(0.5); return `${nm(j)} kończy karierę i jest gotów pracować jako trener. Znajdziesz go wśród wolnych agentów i zatrudnisz w oknie kontraktowym po sezonie.`; } },
        { t: 'Uszanować decyzję – pożegnalny skok przed kibicami', hint: 'kończy karierę, popularność +2', fx: (c) => { const j = J(c.jid); delete st().jumpers[j.id]; pop(2); return `${nm(j)} pożegnał się z kibicami. Wzruszający moment.`; } },
      ],
    },
    {
      id: 'surgery_option', cat: 'zawodnicy', w: 6, phase: 'any',
      when: () => { const j = pick(my().filter((x) => x.injury >= 4 && ovr(x) > 75)); return j ? { jid: j.id } : null; },
      title: (c) => `Leczenie kontuzji: ${nm(J(c.jid))}`,
      text: (c) => `Lekarze przedstawili opcje leczenia ${nm(J(c.jid))} (przewidywana przerwa: ${Math.ceil(J(c.jid).injury)} tyg.).`,
      choices: [
        { t: 'Zabieg w klinice za granicą', cost: () => 60000, pay: 'Leczenie za granicą', odds: () => [B(0.75), S('physio', 0.2)], ok: { hint: 'przerwa o połowę krótsza', fx: (c) => { const j = J(c.jid); j.injury = Math.ceil(j.injury / 2); return 'Zabieg się udał – powrót znacznie szybciej.'; } }, fail: { hint: 'przerwa tylko o 20% krótsza', fx: (c) => { const j = J(c.jid); j.injury = Math.ceil(j.injury * 0.8); return 'Zabieg nie przyniósł przełomu.'; } } },
        { t: 'Standardowa rehabilitacja', odds: () => [B(0.3), S('physio', 0.5)], ok: { hint: 'przerwa −1 tydz.', fx: (c) => { const j = J(c.jid); j.injury = Math.max(1, j.injury - 1); return 'Fizjoterapeuci zrobili świetną robotę – powrót tydzień szybciej.'; } }, fail: { hint: 'przerwa bez zmian', fx: () => 'Zawodnik przechodzi rehabilitację zgodnie z planem.' } },
        { t: 'Przyspieszony powrót', hint: 'przerwa −60%', fx: (c) => { const j = J(c.jid); j.injury = Math.ceil(j.injury * 0.4); return 'Zawodnik wraca szybciej niż zakładano…'; }, odds: () => [B(0.6), S('physio', 0.3)], ok: { hint: 'uraz się nie odnawia', fx: () => '' }, fail: { hint: 'nawrót kontuzji za kilka tygodni', fx: (c) => { const j = J(c.jid); schedule('reinjury', j.injury + U.randInt(2, 5), { jid: j.id }); return ''; } } },
      ],
    },
    {
      id: 'reinjury', cat: 'zawodnicy', w: 0, followup: true,
      when: (c) => (J(c.jid) ? c : null),
      title: (c) => `Nawrót kontuzji: ${nm(J(c.jid))}`,
      text: (c) => `Zbyt szybki powrót się zemścił – uraz ${nm(J(c.jid))} odnowił się na treningu.`,
      auto: (c) => { const j = J(c.jid); injure(j, U.randInt(4, 9)); morale(j, -10); return `Przerwa potrwa ok. ${Math.ceil(j.injury)} tygodni.`; },
    },
    {
      id: 'teammates_conflict', cat: 'zawodnicy', w: 5, phase: 'season',
      when: () => { const a = group('A'); if (a.length < 3) return null; const x = U.shuffle(a.slice()); return { a: x[0].id, b: x[1].id }; },
      title: () => 'Konflikt w kadrze A',
      text: (c) => `${nm(J(c.a))} i ${nm(J(c.b))} pokłócili się o kolejność w składzie drużyny. Atmosfera w pokoju hotelowym jest napięta.`,
      choices: [
        { t: 'Rozdzielić ich na zgrupowaniach', cost: () => 5000, pay: 'Dodatkowe pokoje', odds: () => [B(0.7)], ok: { hint: 'napięcie opada', fx: () => 'Napięcie opadło.' }, fail: { hint: 'obaj morale −4', fx: (c) => { morale(J(c.a), -4); morale(J(c.b), -4); return 'Rozdzielenie niewiele dało – konflikt przeniósł się do mediów społecznościowych.'; } } },
        { t: 'Wspólny wyjazd integracyjny', cost: () => 30000, pay: 'Wyjazd integracyjny kadry A', odds: () => [B(0.55), S('psych')], ok: { hint: 'morale kadry A +8, forma +1', fx: () => { group('A').forEach((x) => { morale(x, 8); form(x, 1); }); return 'Wspólny rafting i grill zbliżyły zespół. Atmosfera wyraźnie lepsza.'; } }, fail: { hint: 'miło, ale konflikt wraca (obaj morale −4)', fx: (c) => { morale(J(c.a), -4); morale(J(c.b), -4); return 'Było miło, ale po powrocie kłótnia wybuchła na nowo.'; } } },
        { t: 'Stanąć po stronie lepszego z nich', hint: 'lepszy morale +10, drugi −15', fx: (c) => { const [w, l] = ovr(J(c.a)) >= ovr(J(c.b)) ? [J(c.a), J(c.b)] : [J(c.b), J(c.a)]; morale(w, 10); morale(l, -15); return `Poparłeś ${nm(w)}. ${nm(l)} czuje się pominięty.`; } },
      ],
    },
    {
      id: 'talent_other_sport', cat: 'młodzież', w: 5, phase: 'any', cd: 30,
      when: () => ({ sport: pick(OTHER_SPORTS), age: U.randInt(14, 16) }),
      title: () => 'Talent z innej dyscypliny',
      text: (c) => `Koordynator szkolenia zauważył ${c.age}-latka trenującego ${c.sport}. Doskonała koordynacja i odwaga – mógłby zostać świetnym skoczkiem.`,
      choices: [
        { t: 'Zainwestować w indywidualny program', cost: () => 30000, pay: 'Program dla talentu', odds: () => [B(0.55), S('scout', 0.4), S('coachJ', 0.2)], ok: { hint: 'junior z dużym potencjałem', fx: (c) => { const j = W.genJumper(st().nation, Math.max(15, c.age), 84, 5); j.group = 'R'; st().jumpers[j.id] = j; return `${nm(j)} rozpoczyna treningi na skoczni i robi furorę! Znajdziesz go w kadrze (kluby).`; } }, fail: { hint: 'junior przeciętny', fx: (c) => { const j = W.genJumper(st().nation, Math.max(15, c.age), 70, 6); j.group = 'R'; st().jumpers[j.id] = j; return `${nm(j)} zaczął skakać, ale talent okazał się przeciętny.`; } } },
        { t: 'Zaprosić na testy bez zobowiązań', odds: () => [B(0.35), S('scout', 0.4), POP(0.2)], ok: { hint: 'dołączy (mniejszy potencjał)', fx: (c) => { const j = W.genJumper(st().nation, Math.max(15, c.age), 74, 7); j.group = 'R'; st().jumpers[j.id] = j; return `${nm(j)} spróbował i został przy skokach.`; } }, fail: { hint: 'zostaje przy swojej dyscyplinie', fx: () => 'Chłopak wybrał jednak swoją dyscyplinę.' } },
        { t: 'Nie angażować się', hint: 'brak efektu', fx: () => 'Temat zamknięty.' },
      ],
    },
    {
      id: 'personal_coach', cat: 'zawodnicy', w: 4, phase: 'any',
      when: () => { const j = pick(group('A').filter((x) => age(x) >= 24)); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} chce trenera osobistego`,
      text: (c) => `${nm(J(c.jid))} chciałby część treningów realizować z osobistym trenerem spoza kadry. Inni zawodnicy pytają, czy też tak mogą.`,
      choices: [
        { t: 'Zgodzić się', hint: 'morale +12, reszta kadry A morale −3, zarząd −2', fx: (c) => { const j = J(c.jid); morale(j, 12); group('A').filter((x) => x.id !== j.id).forEach((x) => morale(x, -3)); board(-2); return ''; }, odds: () => [B(0.55)], ok: { hint: 'wszystkie cechy +0,8', fx: (c) => { attrsAll(J(c.jid), 0.8); return 'Zawodnik trenuje po swojemu – i przynosi to efekty.'; } }, fail: { hint: 'wszystkie cechy −0,3', fx: (c) => { attrsAll(J(c.jid), -0.3); return 'Metody osobistego trenera nie pasują do planu kadry – zawodnik się pogubił.'; } } },
        { t: 'Odmówić – wszyscy trenują w systemie', odds: (c) => [B(0.45), MEN(J(c.jid))], ok: { hint: 'morale −4', fx: (c) => { morale(J(c.jid), -4); return 'Zawodnik podporządkował się.'; } }, fail: { hint: 'morale −12', fx: (c) => { morale(J(c.jid), -12); return 'Zawodnik podporządkował się, ale jest rozgoryczony.'; } } },
      ],
    },
    {
      id: 'weight_issue', cat: 'zawodnicy', w: 4, phase: 'season',
      when: () => { const j = pick(group('A')); return j ? { jid: j.id } : null; },
      title: (c) => `Problem z wagą: ${nm(J(c.jid))}`,
      text: (c) => `Kontrola BMI wykazała, że ${nm(J(c.jid))} jest na granicy normy. Grozi mu obowiązek skakania na krótszych nartach.`,
      choices: [
        { t: 'Zatrudnić dietetyka', cost: () => 15000, pay: 'Dietetyk kadry', odds: () => [B(0.7)], ok: { hint: 'waga w normie bez strat', fx: () => 'Waga wróciła do normy pod okiem specjalisty.' }, fail: { hint: 'motoryka −1', fx: (c) => { attr(J(c.jid), 'power', -1); return 'Waga w normie, ale zawodnik stracił trochę siły odbicia.'; } } },
        { t: 'Zostawić to zawodnikowi', odds: (c) => [B(0.5), MEN(J(c.jid), 0.3)], ok: { hint: 'radzi sobie sam', fx: () => 'Zawodnik sam zadbał o dietę.' }, fail: { hint: 'ryzyko dyskwalifikacji +100% (4 tyg.)', fx: () => { mod('dsq', 1.0, 4, 'Problemy z wagą/sprzętem'); return 'Zawodnik nie poradził sobie sam – w najbliższych konkursach ryzyko dyskwalifikacji jest wyższe.'; } } },
      ],
    },
    {
      id: 'tv_show', cat: 'media', w: 5, phase: 'any',
      when: () => { const j = pick(group('A').filter((x) => x.season.podiums > 0 || ovr(x) > 88)); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} zaproszony do programu rozrywkowego`,
      text: (c) => `Popularna stacja telewizyjna chce, by ${nm(J(c.jid))} wziął udział w kilku odcinkach programu rozrywkowego. To duża promocja dyscypliny, ale też dodatkowe obowiązki.`,
      choices: [
        { t: 'Zgodzić się', hint: '+25 tys. €, popularność +3, zmęczenie +15', fx: (c) => { money(25000, 'Udział w programie TV'); pop(3); fatigue(J(c.jid), 15); return 'Program bije rekordy oglądalności!'; }, odds: (c) => [B(0.45), MEN(J(c.jid))], ok: { hint: 'forma bez strat', fx: () => 'Zawodnik godzi nagrania z treningami.' }, fail: { hint: 'forma −2', fx: (c) => { form(J(c.jid), -2); return 'Nagrania odbijają się na skokach.'; } } },
        { t: 'Odmówić – sezon jest najważniejszy', odds: (c) => [B(0.55), MOR(J(c.jid))], ok: { hint: 'zawodnik rozumie', fx: () => 'Zawodnik skupia się na skakaniu.' }, fail: { hint: 'morale −6', fx: (c) => { morale(J(c.jid), -6); return 'Zawodnik żałuje straconej okazji.'; } } },
      ],
    },
    {
      id: 'motivation_low', cat: 'zawodnicy', w: 5, phase: 'season',
      when: () => { const j = pick(my().filter((x) => x.morale < 35 && (x.group === 'A' || x.group === 'B'))); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} stracił motywację`,
      text: (c) => `Psycholog alarmuje: ${nm(J(c.jid))} jest przygnębiony i nie widzi sensu w treningach.`,
      choices: [
        { t: 'Intensywna praca z psychologiem', cost: () => 10000, pay: 'Sesje psychologiczne', odds: () => [B(0.5), S('psych', 0.5)], ok: { hint: 'morale +20, psychika +0,5', fx: (c) => { morale(J(c.jid), 20); attr(J(c.jid), 'mental', 0.5); return 'Sesje przynoszą efekty – zawodnik odzyskuje radość ze skakania.'; } }, fail: { hint: 'morale +5', fx: (c) => { morale(J(c.jid), 5); return 'Sesje pomagają tylko trochę.'; } } },
        { t: 'Dać mu dwa tygodnie wolnego', hint: 'opuści 2 tyg., zmęczenie 0', fx: (c) => { const j = J(c.jid); suspend(j, 2); fatigue(j, -100); return ''; }, odds: () => [B(0.65)], ok: { hint: 'morale +14', fx: (c) => { morale(J(c.jid), 14); return 'Zawodnik wrócił z gór wypoczęty i uśmiechnięty.'; } }, fail: { hint: 'morale +4, forma −1', fx: (c) => { const j = J(c.jid); morale(j, 4); form(j, -1); return 'Odpoczynek nie rozwiązał problemu, a forma uciekła.'; } } },
        { t: 'Zagrozić przesunięciem do niższej kadry', odds: (c) => [B(0.35), MEN(J(c.jid), 0.5)], ok: { hint: 'morale +12, forma +2', fx: (c) => { const j = J(c.jid); morale(j, 12); form(j, 2); return 'Zadziałało jak zimny prysznic – zawodnik wziął się do pracy.'; } }, fail: { hint: 'morale −15', fx: (c) => { morale(J(c.jid), -15); return 'To był błąd – zawodnik całkiem zamknął się w sobie.'; } } },
      ],
    },
    {
      id: 'junior_promotion', cat: 'młodzież', w: 5, phase: 'season',
      when: () => { const j = pick(my().filter((x) => x.group === 'J' && ovr(x) >= 80)); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} puka do kadry A`,
      text: (c) => `Junior ${nm(J(c.jid))} (${age(J(c.jid))} l., ocena ${Math.round(ovr(J(c.jid)))}) świetnie spisuje się na treningach i prosi o szansę w Pucharze Świata.`,
      choices: [
        { t: 'Awansować do kadry A', hint: 'awans (jeśli jest miejsce)', fx: (c) => (M.setGroup(c.jid, 'A') ? 'Kadra A jest pełna – musisz najpierw zwolnić miejsce (zakładka Kadra).' : 'Junior dołącza do kadry A!'), odds: (c) => [B(0.5), MEN(J(c.jid)), TR(J(c.jid), 'bigstage', 0.1)], ok: { hint: 'morale +15', fx: (c) => { morale(J(c.jid), 15); return 'Junior jest w siódmym niebie.'; } }, fail: { hint: 'przytłoczony (morale −6, forma −1)', fx: (c) => { morale(J(c.jid), -6); form(J(c.jid), -1); return 'Presja seniorskiej kadry go przytłoczyła.'; } } },
        { t: 'Jeszcze nie teraz', odds: (c) => [B(0.5), MEN(J(c.jid))], ok: { hint: 'forma +1 (zmotywowany)', fx: (c) => { form(J(c.jid), 1); return 'Junior trenuje jeszcze ciężej, żeby udowodnić swoje.'; } }, fail: { hint: 'morale −8', fx: (c) => { morale(J(c.jid), -8); return 'Junior czuje się niedoceniony.'; } } },
      ],
    },
    {
      id: 'flu_wave', cat: 'zdrowie', w: 4, phase: 'season', cd: 22,
      when: () => (healthy(my().filter((x) => x.group === 'A' || x.group === 'B')).length >= 5 ? {} : null),
      title: () => 'Grypa w kadrze',
      text: () => 'Kilku zawodników ma gorączkę. Lekarz kadry sugeruje izolację chorych, ale przed nami ważne konkursy.',
      choices: [
        { t: 'Izolacja i odpoczynek', hint: '3 chorych pauzuje 1 tydzień', fx: () => { const sick = U.shuffle(healthy(my().filter((x) => x.group === 'A' || x.group === 'B'))).slice(0, 3); sick.forEach((x) => { injure(x, 1); fatigue(x, -10); }); return `Pauzują: ${sick.map(nm).join(', ')}.`; }, odds: () => [B(0.75), S('physio', 0.3)], ok: { hint: 'wirus zatrzymany', fx: () => 'Wirus nie rozprzestrzenił się dalej.' }, fail: { hint: 'choruje 2 kolejnych', fx: () => { const more = U.shuffle(healthy(my().filter((x) => x.group === 'A' || x.group === 'B'))).slice(0, 2); more.forEach((x) => injure(x, 1)); return `Wirus i tak dopadł kolejnych: ${more.map(nm).join(', ')}.`; } } },
        { t: 'Leczyć i startować', odds: () => [B(0.45), S('physio', 0.4)], ok: { hint: '3 chorych: forma −1,5', fx: () => { const sick = U.shuffle(healthy(my().filter((x) => x.group === 'A' || x.group === 'B'))).slice(0, 3); sick.forEach((x) => { form(x, -1.5); fatigue(x, 10); }); return `Osłabieni zawodnicy (${sick.map(nm).join(', ')}) wystartują, choroba przechodzi łagodnie.`; } }, fail: { hint: '5 chorych: forma −3, zmęczenie +20', fx: () => { const sick = U.shuffle(healthy(my().filter((x) => x.group === 'A' || x.group === 'B'))).slice(0, 5); sick.forEach((x) => { form(x, -3); fatigue(x, 20); }); return `Wirus rozlał się po kadrze (${sick.map(nm).join(', ')}) – forma mocno ucierpi.`; } } },
      ],
    },
    {
      id: 'lost_luggage', cat: 'zawody', w: 4, phase: 'season',
      when: () => { const w = upcoming(); if (!w || !w.events.some((e) => e.level === 'WC' || ['WCH', 'OWG', 'SFWC'].includes(e.level))) return null; const j = pick(healthy(group('A'))); return j ? { jid: j.id } : null; },
      title: () => 'Zaginiony bagaż ze sprzętem',
      text: (c) => `Linia lotnicza zgubiła pokrowiec z nartami ${nm(J(c.jid))}. Do konkursu zostało kilka dni.`,
      choices: [
        { t: 'Kupić i dopasować nowy komplet', cost: () => 20000, pay: 'Awaryjny zakup nart', odds: () => [B(0.7), S('tech')], ok: { hint: 'sprzęt gotowy', fx: () => 'Serwismeni pracowali całą noc – sprzęt gotowy.' }, fail: { hint: 'forma −1', fx: (c) => { form(J(c.jid), -1); return 'Nowe narty nie zostały idealnie dopasowane.'; } } },
        { t: 'Skakać na zapasowych nartach', odds: () => [B(0.35), S('tech', 0.4)], ok: { hint: 'zapasowe spisują się dobrze', fx: () => 'Zapasowe narty spisują się zaskakująco dobrze.' }, fail: { hint: 'forma −2,5, morale −4', fx: (c) => { form(J(c.jid), -2.5); morale(J(c.jid), -4); return 'Zapasowe narty nie są idealne…'; } } },
      ],
    },
    {
      id: 'exam_session', cat: 'zawodnicy', w: 3, phase: 'season',
      when: () => { const j = pick(my().filter((x) => age(x) >= 19 && age(x) <= 24 && (x.group === 'A' || x.group === 'B'))); return j ? { jid: j.id } : null; },
      title: (c) => `Sesja egzaminacyjna: ${nm(J(c.jid))}`,
      text: (c) => `${nm(J(c.jid))} studiuje i właśnie trwa sesja. Uczelnia nie chce przesunąć egzaminów.`,
      choices: [
        { t: 'Pozwolić mu zdawać egzaminy', hint: 'zmęczenie +15', fx: (c) => { fatigue(J(c.jid), 15); return ''; }, odds: () => [B(0.65)], ok: { hint: 'zdaje (morale +8)', fx: (c) => { morale(J(c.jid), 8); return 'Zawodnik zdał wszystkie egzaminy!'; } }, fail: { hint: 'oblewa (morale −6)', fx: (c) => { morale(J(c.jid), -6); return 'Zawodnik oblał jeden egzamin i jest przybity.'; } } },
        { t: 'Interweniować u rektora', hint: 'zarząd −1', fx: () => { board(-1); return ''; }, odds: () => [B(0.55), BRD(0.3), POP(0.2)], ok: { hint: 'egzaminy przesunięte (morale +5)', fx: (c) => { morale(J(c.jid), 5); return 'Uczelnia zgodziła się przesunąć egzaminy.'; } }, fail: { hint: 'zmęczenie +15, morale −3', fx: (c) => { fatigue(J(c.jid), 15); morale(J(c.jid), -3); return 'Rektor odmówił – zawodnik zdaje w biegu między konkursami.'; } } },
      ],
    },
    {
      id: 'viral_video', cat: 'media', w: 3, phase: 'any',
      when: () => { const j = pick(my().filter((x) => x.group === 'A' || x.group === 'J')); return j ? { jid: j.id } : null; },
      title: (c) => `Viral w sieci: ${nm(J(c.jid))}`,
      text: (c) => `Nagranie, na którym ${nm(J(c.jid))} uczy dzieci telemarku, obejrzało kilka milionów osób.`,
      auto: (c) => { pop(2); morale(J(c.jid), 6); return 'Popularność skoków rośnie.'; },
    },

    // ===================== SZTAB =====================
    {
      id: 'coach_raise', cat: 'sztab', w: 5, phase: 'any', cd: 30,
      when: () => { const r = pick(['coachA', 'coachB', 'tech', 'physio'].filter((x) => staff(x) && staff(x).quality >= 55)); return r ? { role: r } : null; },
      title: (c) => `${sName(staff(c.role))} żąda podwyżki`,
      text: (c) => `${SJM.STAFF_ROLES[c.role].name} ${sName(staff(c.role))} oczekuje podwyżki o 20% (obecnie ${k(staff(c.role).salary)} rocznie). W przeciwnym razie rozważy oferty z zagranicy.`,
      choices: [
        { t: 'Zgodzić się', hint: 'pensja +20%', fx: (c) => { const x = staff(c.role); x.salary = Math.round(x.salary * 1.2 / 1000) * 1000; return 'Umowa aneksowana – zadowolony pracownik zostaje.'; } },
        { t: 'Negocjować +10%', odds: (c) => [B(0.65), F('Pozycja na rynku pracy', -(staff(c.role).quality - 55) / 250), BRD(0.15)], ok: { hint: 'pensja +10%, zostaje', fx: (c) => { const x = staff(c.role); x.salary = Math.round(x.salary * 1.1 / 1000) * 1000; return 'Kompromis osiągnięty.'; } }, fail: { hint: 'odchodzi', fx: (c) => `${sName(staff(c.role))} odchodzi z federacji. ${staffLeaves(c.role)}` } },
        { t: 'Odmówić', odds: (c) => [B(0.55), F('Pozycja na rynku pracy', -(staff(c.role).quality - 55) / 200)], ok: { hint: 'zostaje bez podwyżki', fx: () => 'Został, choć jest niezadowolony.' }, fail: { hint: 'odchodzi za granicę', fx: (c) => `${sName(staff(c.role))} przyjął ofertę z zagranicy. ${staffLeaves(c.role, false)}` } },
      ],
    },
    {
      id: 'coach_poach', cat: 'sztab', w: 4, phase: 'summer', cd: 30,
      when: () => { const r = pick(['coachA', 'coachB', 'coachJ', 'tech'].filter((x) => staff(x) && staff(x).quality >= 68)); return r ? { role: r, nat: strongerNation() } : null; },
      title: (c) => `${natName(c.nat)} chce podkupić ${sName(staff(c.role))}`,
      text: (c) => `Federacja (${natName(c.nat)}) złożyła ofertę naszemu specjaliście (${SJM.STAFF_ROLES[c.role].name}). Oferują wyraźnie wyższą pensję.`,
      choices: [
        { t: 'Kontroferta (+25% pensji)', hint: 'pensja +25%', fx: (c) => { const x = staff(c.role); x.salary = Math.round(x.salary * 1.25 / 1000) * 1000; return ''; }, odds: () => [B(0.85)], ok: { hint: 'zostaje', fx: () => 'Specjalista zostaje u nas.' }, fail: { hint: 'i tak odchodzi', fx: (c) => `Mimo podwyżki odszedł – oferta była nie do odrzucenia. ${staffLeaves(c.role, false)}` } },
        { t: 'Puścić za odstępne', hint: 'odstępne (80% pensji), stanowisko wolne', fx: (c) => { const x = staff(c.role); const fee = Math.round(x.salary * 0.8); money(fee, 'Odstępne za ' + sName(x)); return `Otrzymujemy ${k(fee)} odstępnego. ${staffLeaves(c.role, false)}`; } },
        { t: 'Odwołać się do lojalności', odds: () => [B(0.4), BRD(0.2), POP(0.2)], ok: { hint: 'zostaje bez podwyżki', fx: () => 'Lojalność zwyciężyła – zostaje bez podwyżki!' }, fail: { hint: 'odchodzi bez odstępnego', fx: (c) => `Niestety, odszedł. ${staffLeaves(c.role, false)}` } },
      ],
    },
    {
      id: 'new_method', cat: 'sztab', w: 5, phase: 'any',
      when: () => ({ method: pick(['analizę biomechaniczną z czujnikami', 'trening w wirtualnej rzeczywistości', 'nowy system pomiaru siły odbicia', 'metodę treningu oddechowego']) }),
      title: () => 'Nowa metoda treningowa',
      text: (c) => `Asystenci proponują wprowadzenie: ${c.method}. Wymaga to inwestycji i przestawienia planów.`,
      choices: [
        { t: 'Wdrożyć', cost: () => 40000, pay: 'Wdrożenie nowej metody', odds: () => [B(0.5), S('coachA', 0.4)], ok: { hint: 'trening +8% (12 tyg.)', fx: () => { mod('train', 0.08, 12, 'Nowa metoda treningowa'); return 'Metoda się sprawdza – zawodnicy robią szybsze postępy.'; } }, fail: { hint: 'trening −4% (4 tyg.)', fx: () => { mod('train', -0.04, 4, 'Nieudany eksperyment'); return 'Eksperyment się nie powiódł i zaburzył cykl treningowy.'; } } },
        { t: 'Zostać przy sprawdzonych metodach', hint: 'brak efektu', fx: () => 'Plan treningowy bez zmian.' },
      ],
    },
    {
      id: 'physio_overload', cat: 'zdrowie', w: 4, phase: 'season',
      when: () => (my().filter((x) => x.injury > 0).length >= 2 || my().filter((x) => x.fatigue > 55).length >= 4 ? {} : null),
      title: () => 'Fizjoterapeuci przeciążeni',
      text: () => 'Sztab medyczny nie nadąża – wielu zawodników jest zmęczonych lub kontuzjowanych.',
      choices: [
        { t: 'Zatrudnić dodatkowego fizjoterapeutę na sezon', cost: () => 35000, pay: 'Dodatkowy fizjoterapeuta', odds: () => [B(0.7)], ok: { hint: 'ryzyko kontuzji −25% (15 tyg.), zmęczenie −8', fx: () => { mod('injury', -0.25, 15, 'Wzmocniony sztab medyczny'); my().forEach((x) => fatigue(x, -8)); return 'Nowy fizjoterapeuta świetnie się wkomponował.'; } }, fail: { hint: 'ryzyko kontuzji −10% (15 tyg.)', fx: () => { mod('injury', -0.1, 15, 'Wzmocniony sztab medyczny'); return 'Nowy fizjoterapeuta pomaga, ale bez rewelacji.'; } } },
        { t: 'Poradzimy sobie', odds: () => [B(0.35), S('physio', 0.5)], ok: { hint: 'sztab daje radę', fx: () => 'Sztab medyczny stanął na wysokości zadania.' }, fail: { hint: 'ryzyko kontuzji +20% (8 tyg.)', fx: () => { mod('injury', 0.2, 8, 'Przeciążony sztab medyczny'); return 'Sztab pracuje ponad siły…'; } } },
      ],
    },
    {
      id: 'suit_innovation', cat: 'sprzęt', w: 4, phase: 'any', cd: 30,
      when: () => (staff('tech') ? {} : null),
      title: () => 'Innowacja w kombinezonach',
      text: () => `Serwismen ${sName(staff('tech'))} opracował nowy krój kombinezonu, który – jak twierdzi – mieści się w przepisach i daje przewagę w locie.`,
      choices: [
        { t: 'Wdrożyć', cost: () => 50000, pay: 'Nowe kombinezony', odds: () => [B(0.6), S('tech', 0.4)], ok: { hint: 'sprzęt +0,6 (20 tyg.)', fx: () => { mod('equip', 0.6, 20, 'Nowe kombinezony'); return 'Kombinezony przeszły kontrolę – zawodnicy czują różnicę w locie.'; } }, fail: { hint: 'ryzyko DSQ +200% (3 tyg.), zarząd −4', fx: () => { mod('dsq', 2.0, 3, 'Kombinezony pod lupą FIS'); board(-4); return 'FIS zakwestionował krój! Przez najbliższe tygodnie grożą nam dyskwalifikacje.'; } } },
        { t: 'Nie ryzykować', hint: 'brak efektu', fx: () => 'Zostajemy przy dotychczasowym sprzęcie.' },
      ],
    },
    {
      id: 'staff_conflict', cat: 'sztab', w: 3, phase: 'any',
      when: () => (staff('coachA') && staff('coachB') ? {} : null),
      title: () => 'Spór trenerów',
      text: () => `${sName(staff('coachA'))} (kadra A) i ${sName(staff('coachB'))} (kadra B) nie mogą się porozumieć co do kryteriów przesunięć między kadrami.`,
      choices: [
        { t: 'Mediacja z psychologiem biznesu', cost: () => 10000, pay: 'Mediacje w sztabie', odds: () => [B(0.7), S('psych', 0.3)], ok: { hint: 'wspólne zasady', fx: () => 'Trenerzy wypracowali wspólne zasady.' }, fail: { hint: 'trening −2% (6 tyg.)', fx: () => { mod('train', -0.02, 6, 'Konflikt w sztabie'); return 'Mediacja nie pomogła – trenerzy ledwo ze sobą rozmawiają.'; } } },
        { t: 'Rozstrzygnąć na korzyść trenera głównego', odds: () => [B(0.5), S('coachB', 0.2)], ok: { hint: 'trener B akceptuje', fx: () => 'Trener kadry B przyjął decyzję po męsku.' }, fail: { hint: 'trening −3% (8 tyg.)', fx: () => { mod('train', -0.03, 8, 'Zniechęcony trener kadry B'); return 'Trener kadry B czuje się zlekceważony.'; } } },
        { t: 'Zignorować', odds: () => [B(0.3)], ok: { hint: 'samo się rozejdzie', fx: () => 'Spór sam przycichł.' }, fail: { hint: 'trening −4% (6 tyg.)', fx: () => { mod('train', -0.04, 6, 'Konflikt w sztabie'); return 'Konflikt się tli…'; } } },
      ],
    },
    {
      id: 'legend_mentor', cat: 'sztab', w: 3, phase: 'any', cd: 40,
      when: () => ({}),
      title: () => 'Legenda chce pomóc kadrze',
      text: () => 'Były mistrz świata, legenda narodowych skoków, oferuje bezpłatną pomoc jako mentor młodych zawodników. Ma jednak bardzo wyraziste poglądy i lubi media.',
      choices: [
        { t: 'Przyjąć pomoc', hint: 'popularność +2', fx: () => { pop(2); return ''; }, odds: () => [B(0.6), BRD(0.2)], ok: { hint: 'psychika kadr A i J +1,2', fx: () => { my().filter((x) => x.group === 'A' || x.group === 'J').forEach((x) => attr(x, 'mental', 1.2)); return 'Zawodnicy chłoną wiedzę mistrza.'; } }, fail: { hint: 'psychika +0,4, zarząd −3 (spory w mediach)', fx: () => { my().filter((x) => x.group === 'A' || x.group === 'J').forEach((x) => attr(x, 'mental', 0.4)); board(-3); return 'Mentor pomaga, ale jego wywiady krytykujące federację irytują zarząd.'; } } },
        { t: 'Grzecznie odmówić', odds: () => [B(0.5)], ok: { hint: 'legenda rozumie', fx: () => 'Legenda przyjęła odmowę ze zrozumieniem.' }, fail: { hint: 'popularność −2', fx: () => { pop(-2); return 'Legenda nie kryje rozczarowania w mediach.'; } } },
      ],
    },

    // ===================== SPONSORZY / FINANSE =====================
    {
      id: 'new_sponsor', cat: 'sponsorzy', w: 5, phase: 'summer', cd: 30,
      when: () => { const target = Math.max(1, (P().expectation ? P().expectation.nc : 6)); return { amount: Math.round(P().grant * U.randInt(6, 12) / 100 / 10000) * 10000, target }; },
      title: () => 'Nowy sponsor z warunkami',
      text: (c) => `Duża firma oferuje ${k(c.amount)} wsparcia na ten sezon, pod warunkiem zajęcia co najmniej ${c.target}. miejsca w Pucharze Narodów. W razie porażki zażąda zwrotu połowy kwoty.`,
      choices: [
        { t: 'Podpisać umowę', hint: 'pieniądze teraz; po sezonie premia za cel albo zwrot połowy', fx: (c) => { money(c.amount, 'Sponsor (umowa warunkowa)'); atSeasonEnd('sponsor_contract', c); return 'Umowa podpisana. Teraz trzeba dowieźć wynik.'; } },
        { t: 'Odrzucić', hint: 'brak ryzyka', fx: () => 'Bezpieczniej bez zobowiązań.' },
      ],
    },
    {
      id: 'sponsor_leaving', cat: 'sponsorzy', w: 5, phase: 'any', cd: 30,
      when: () => (P().board < 50 || (hasPts() && P().expectation && myRank() > P().expectation.nc + 1) ? {} : null),
      title: () => 'Sponsor generalny traci cierpliwość',
      text: () => 'Po słabych wynikach główny sponsor rozważa wycofanie się ze współpracy.',
      choices: [
        { t: 'Spotkanie i rabat na świadczenia', odds: () => [B(0.65), POP(0.3)], ok: { hint: 'sponsorzy −8% (20 tyg.)', fx: () => { mod('sponsor', -0.08, 20, 'Renegocjowana umowa sponsora'); return 'Sponsor zostaje na gorszych dla nas warunkach.'; } }, fail: { hint: 'sponsorzy −15% (20 tyg.)', fx: () => { mod('sponsor', -0.15, 20, 'Renegocjowana umowa sponsora'); return 'Sponsor wymusił bardzo duży rabat.'; } } },
        { t: 'Obiecać poprawę wyników', hint: 'zarząd rozlicza obietnicę po sezonie (+5 albo −8)', fx: () => { const e = P().expectation; atSeasonEnd('board_promise', { target: e ? e.nc : 6 }); return 'Sponsor daje nam kredyt zaufania. Zarząd rozliczy tę obietnicę.'; } },
        { t: 'Pozwolić odejść i szukać nowego', odds: () => [B(0.3), POP(0.4)], ok: { hint: 'szybko znajdziemy następcę (sponsorzy −8% na 10 tyg.)', fx: () => { mod('sponsor', -0.08, 10, 'Zmiana sponsora generalnego'); return 'Po kilku tygodniach podpisaliśmy umowę z nowym sponsorem.'; } }, fail: { hint: 'sponsorzy −25% (25 tyg.)', fx: () => { mod('sponsor', -0.25, 25, 'Odejście sponsora generalnego'); return 'Sponsor odchodzi, a następcy wciąż nie ma.'; } } },
      ],
    },
    {
      id: 'ministry_youth_grant', cat: 'infrastruktura', w: 4, phase: 'any', cd: 40,
      when: () => ({}),
      title: () => 'Dotacja celowa z ministerstwa',
      text: () => 'Ministerstwo sportu proponuje sfinansowanie budowy małej skoczni dla dzieci (K-40). Warunek: obiekt w miejscowości wskazanej przez samorząd.',
      choices: [
        { t: 'Przyjąć dotację', hint: 'skocznia K-40 bez kosztów budowy (później koszty utrzymania)', odds: () => [B(0.75), BRD(0.2)], ok: { hint: 'budowa rusza', fx: () => { money(SJM.HILL_TYPES.small.cost, 'Dotacja ministerstwa'); const err = M.buildHill('small', M.randomHillCity()); if (err) money(-SJM.HILL_TYPES.small.cost, 'Zwrot dotacji'); return err ? 'Coś poszło nie tak: ' + err : 'Rozpoczęto budowę nowej skoczni dla dzieci.'; } }, fail: { hint: 'ministerstwo wycofuje środki', fx: () => 'Po zmianie ministra dotacja została wstrzymana.' } },
        { t: 'Odmówić', hint: 'brak efektu', fx: () => 'Dotacja trafi do innego związku.' },
      ],
    },
    {
      id: 'tv_rights', cat: 'media', w: 4, phase: 'summer',
      when: () => ({ amount: Math.round((50000 + P().popularity * 3000) / 10000) * 10000 }),
      title: () => 'Prawa telewizyjne',
      text: (c) => `Platforma streamingowa oferuje ${k(c.amount)} za wyłączność na transmisje mistrzostw kraju i materiały zza kulis. Transmisje będą jednak płatne dla kibiców.`,
      choices: [
        { t: 'Sprzedać prawa', hint: 'pieniądze teraz', fx: (c) => { money(c.amount, 'Prawa TV'); return 'Umowa podpisana.'; }, odds: () => [B(0.4), POP(0.3)], ok: { hint: 'popularność −0,5', fx: () => { pop(-0.5); return 'Kibice szybko przyzwyczaili się do platformy.'; } }, fail: { hint: 'popularność −2,5', fx: () => { pop(-2.5); return 'Kibice są oburzeni płatnymi transmisjami.'; } } },
        { t: 'Zostać przy telewizji publicznej', odds: () => [B(0.55)], ok: { hint: 'popularność +1,5', fx: () => { pop(1.5); return 'Rekordowa oglądalność w otwartej telewizji.'; } }, fail: { hint: 'brak efektu', fx: () => 'Oglądalność bez zmian.' } },
      ],
    },
    {
      id: 'crowdfunding', cat: 'kibice', w: 3, phase: 'any', cd: 30,
      when: () => (P().budget < P().grant * 0.15 ? {} : null),
      title: () => 'Kibice chcą zrzutki',
      text: () => 'Stowarzyszenie kibiców proponuje zbiórkę internetową na wyjazdy juniorów.',
      choices: [
        { t: 'Poprzeć zbiórkę', odds: () => [B(0.55), POP(0.5)], ok: { hint: 'duża kwota (zależna od popularności), popularność +1', fx: () => { const v = Math.round(P().popularity * 900 / 1000) * 1000; money(v, 'Zbiórka kibiców'); pop(1); return `Zebrano ${k(v)}!`; } }, fail: { hint: 'mała kwota, popularność −1', fx: () => { const v = Math.round(P().popularity * 250 / 1000) * 1000; money(v, 'Zbiórka kibiców'); pop(-1); return `Zebrano tylko ${k(v)}. Media piszą o „federacji z wyciągniętą ręką".`; } } },
        { t: 'Podziękować – to nie wypada', hint: 'zarząd +1', fx: () => { board(1); return 'Zarząd uważa, że federacja powinna sama finansować szkolenie.'; } },
      ],
    },
    {
      id: 'betting_sponsor', cat: 'sponsorzy', w: 3, phase: 'any', cd: 40,
      when: () => ({ amount: Math.round(P().grant * 0.05 / 10000) * 10000 + 50000 }),
      title: () => 'Oferta bukmachera',
      text: (c) => `Firma bukmacherska oferuje ${k(c.amount)} za logo na kombinezonach treningowych. Część środowiska uważa to za kontrowersyjne.`,
      choices: [
        { t: 'Przyjąć', hint: 'pieniądze', fx: (c) => { money(c.amount, 'Sponsor – bukmacher'); return 'Pieniądze na koncie.'; }, odds: () => [B(0.4), POP(0.3)], ok: { hint: 'zarząd −2, popularność −1', fx: () => { board(-2); pop(-1); return 'Krytyka szybko ucichła.'; } }, fail: { hint: 'zarząd −5, popularność −3', fx: () => { board(-5); pop(-3); return 'Media i zarząd ostro krytykują decyzję.'; } } },
        { t: 'Odrzucić', hint: 'zarząd +1', fx: () => { board(1); return 'Zarząd docenia wizerunkowe podejście.'; } },
      ],
    },
    {
      id: 'budget_cut', cat: 'finanse', w: 3, phase: 'summer', cd: 40,
      when: () => ({ pct: U.randInt(4, 8) }),
      title: () => 'Cięcia w budżecie państwa',
      text: (c) => `Ministerstwo zapowiada obniżkę dotacji dla związków sportowych o ${c.pct}%.`,
      choices: [
        { t: 'Przyjąć cięcia', hint: 'dotacja −', fx: (c) => { P().grant = Math.round(P().grant * (1 - c.pct / 100) / 1000) * 1000; return 'Dotacja obniżona.'; } },
        { t: 'Lobbować w ministerstwie', cost: () => 15000, pay: 'Lobbing', odds: () => [B(0.35), BRD(0.3), POP(0.3)], ok: { hint: 'cięcia nas omijają', fx: () => 'Udało się obronić budżet skoków!' }, fail: { hint: 'dotacja −', fx: (c) => { P().grant = Math.round(P().grant * (1 - c.pct / 100) / 1000) * 1000; return 'Lobbing nic nie dał – dotacja obniżona.'; } } },
        { t: 'Zaoszczędzić na zgrupowaniach zamiast tego', hint: 'trening −5% (15 tyg.), dotacja bez zmian', fx: () => { mod('train', -0.05, 15, 'Okrojone zgrupowania'); return 'Federacja zgłosiła własny plan oszczędności – dotacja pozostaje.'; } },
      ],
    },
    {
      id: 'podium_bonus', cat: 'sponsorzy', w: 4, phase: 'season', cd: 30,
      when: () => (group('A').some((x) => ovr(x) > 88) ? { amount: U.randInt(2, 5) * 5000 } : null),
      title: () => 'Premia za podia',
      text: (c) => `Producent sprzętu proponuje ${k(c.amount)} premii za każde podium w Pucharze Świata do końca sezonu – w zamian za logo na kaskach.`,
      choices: [
        { t: 'Przyjąć', hint: 'premia za każde podium (30 tyg.)', fx: (c) => { mod('podiumBonus', c.amount, 30, 'Premia sponsora za podia'); return 'Teraz każde podium to dodatkowe pieniądze.'; }, odds: () => [B(0.55), POP(0.2)], ok: { hint: 'sponsor generalny nie protestuje', fx: () => '' }, fail: { hint: 'sponsorzy −5% (15 tyg.) – kolizja logotypów', fx: () => { mod('sponsor', -0.05, 15, 'Kolizja sponsorów'); return 'Sponsor generalny uznał to za naruszenie umowy.'; } } },
        { t: 'Odrzucić (kolizja z obecnym sponsorem)', hint: 'sponsorzy +2% (10 tyg.)', fx: () => { mod('sponsor', 0.02, 10, 'Lojalność wobec sponsora'); return 'Sponsor generalny docenia lojalność.'; } },
      ],
    },
    {
      id: 'apparel_deal', cat: 'sprzęt', w: 3, phase: 'summer', cd: 40,
      when: () => ({ amount: U.randInt(8, 20) * 10000 }),
      title: () => 'Nowy dostawca kombinezonów',
      text: (c) => `Nowa firma chce zostać dostawcą materiałów na kombinezony i płaci ${k(c.amount)}. Ich materiał nie był jednak testowany w Pucharze Świata.`,
      choices: [
        { t: 'Zmienić dostawcę', hint: 'pieniądze', fx: (c) => { money(c.amount, 'Umowa z dostawcą kombinezonów'); return ''; }, odds: () => [B(0.45), S('tech', 0.4)], ok: { hint: 'sprzęt +0,3 (20 tyg.)', fx: () => { mod('equip', 0.3, 20, 'Dobry materiał kombinezonów'); return 'Materiał okazał się świetny!'; } }, fail: { hint: 'sprzęt −0,4 (20 tyg.)', fx: () => { mod('equip', -0.4, 20, 'Słabszy materiał kombinezonów'); return 'Materiał jest gorszy od poprzedniego…'; } } },
        { t: 'Zostać przy sprawdzonym', hint: 'brak efektu', fx: () => 'Bez zmian.' },
      ],
    },

    // ===================== INFRASTRUKTURA =====================
    {
      id: 'storm_damage', cat: 'infrastruktura', w: 4, phase: 'any',
      when: () => { const h = pick(bigHills()); return h ? { hid: h.id } : null; },
      title: (c) => `Wichura uszkodziła skocznię`,
      text: (c) => `Silny wiatr zerwał siatki ochronne i uszkodził tory najazdowe na skoczni ${hill(c.hid).name} (${hill(c.hid).city}).`,
      choices: [
        { t: 'Natychmiastowa naprawa', hint: 'stan bez zmian', cost: (c) => Math.round(SJM.HILL_TYPES[hill(c.hid).type].cost * 0.04), pay: 'Naprawa skoczni po wichurze', fx: () => 'Ekipy naprawiły szkody w kilka dni.' },
        { t: 'Naprawić w ramach bieżącego utrzymania', odds: () => [B(0.45)], ok: { hint: 'stan skoczni −10%', fx: (c) => { const h = hill(c.hid); h.condition = Math.max(0, h.condition - 10); return `Szkody okazały się mniejsze. Stan techniczny: ${Math.round(h.condition)}%.`; } }, fail: { hint: 'stan skoczni −30%', fx: (c) => { const h = hill(c.hid); h.condition = Math.max(0, h.condition - 30); return `Uszkodzenia były poważniejsze, niż się wydawało. Stan techniczny: ${Math.round(h.condition)}%.`; } } },
      ],
    },
    {
      id: 'lift_breakdown', cat: 'infrastruktura', w: 3, phase: 'any',
      when: () => { const h = pick(bigHills()); return h ? { hid: h.id } : null; },
      title: () => 'Awaria wyciągu',
      text: (c) => `Na skoczni ${hill(c.hid).name} zepsuł się wyciąg – zawodnicy wchodzą na górę pieszo.`,
      choices: [
        { t: 'Pilna naprawa', cost: () => 35000, pay: 'Naprawa wyciągu', hint: 'wyciąg działa od razu', fx: () => 'Wyciąg działa.' },
        { t: 'Poczekać na części', odds: () => [B(0.5)], ok: { hint: 'trening −2% (3 tyg.)', fx: () => { mod('train', -0.02, 3, 'Awaria wyciągu'); return 'Części dotarły szybko.'; } }, fail: { hint: 'trening −6% (6 tyg.)', fx: () => { mod('train', -0.06, 6, 'Awaria wyciągu'); return 'Części utknęły u dostawcy – treningi są krótsze i bardziej męczące.'; } } },
      ],
    },
    {
      id: 'local_cofinance', cat: 'infrastruktura', w: 4, phase: 'any', cd: 30,
      when: () => { const h = pick(anyHill().filter((x) => x.condition < 80 && !M.hillProjectBusy(x.id))); return h ? { hid: h.id } : null; },
      title: () => 'Samorząd chce współfinansować modernizację',
      text: (c) => `Władze miasta ${hill(c.hid).city} oferują pokrycie połowy kosztów modernizacji skoczni ${hill(c.hid).name}.`,
      choices: [
        { t: 'Przyjąć i rozpocząć modernizację', hint: 'płacimy połowę kosztów modernizacji', fx: (c) => { const h = hill(c.hid); const half = Math.round(M.modernCost(h) / 2); money(half, 'Dofinansowanie samorządu'); const err = M.modernize(h.id); if (err) money(-half, 'Zwrot dofinansowania samorządu'); return err ? 'Nie udało się rozpocząć: ' + err : 'Modernizacja ruszyła!'; } },
        { t: 'Odłożyć na później', hint: 'brak efektu', fx: () => 'Oferta przepadła.' },
      ],
    },
    {
      id: 'snow_shortage', cat: 'infrastruktura', w: 6, phase: 'season', cd: 15,
      when: () => { const w = upcoming(); if (!w) return null; const e = w.events.find((x) => M.hostNationOf(x.hill) === st().nation && x.level !== 'NAT'); return e ? { eid: e.id, level: e.level } : null; },
      title: () => 'Brak śniegu przed zawodami u nas!',
      text: (c) => `Odwilż zagraża zawodom (${SJM.LEVELS[c.level].name}), które organizujemy w tym tygodniu. Kontrolerzy FIS czekają na decyzję.`,
      choices: [
        { t: 'Sprowadzić śnieg i lód z magazynów', cost: (c) => (c.level === 'WC' ? 120000 : 30000), pay: 'Przygotowanie skoczni (śnieg)', odds: () => [B(0.8)], ok: { hint: 'zawody się odbędą, popularność +1', fx: () => { pop(1); return 'Skocznia gotowa – zawody się odbędą!'; } }, fail: { hint: 'zawody w trudnych warunkach, popularność −1', fx: () => { pop(-1); return 'Zawody się odbyły, ale na rozmiękłym zeskoku. Kibice narzekali.'; } } },
        { t: 'Odwołać zawody', hint: 'popularność −3, zarząd −3', fx: (c) => { const w = upcoming(); w.events = w.events.filter((e) => !(M.hostNationOf(e.hill) === st().nation && e.level === c.level)); pop(-3); board(-3); M.ensureNominations(); return 'Zawody odwołane. Kibice są rozczarowani.'; } },
      ],
    },
    {
      id: 'city_hill_project', cat: 'infrastruktura', w: 2, phase: 'summer', cd: 50,
      when: () => ({ city: M.randomHillCity() }),
      title: (c) => `${c.city} chce mieć skocznię`,
      text: (c) => `Miasto ${c.city} proponuje wspólną budowę średniej skoczni (K-70) – pokryje 40% kosztów.`,
      choices: [
        { t: 'Wchodzimy w to', hint: 'płacimy 60% kosztów budowy', cost: () => Math.round(SJM.HILL_TYPES.medium.cost * 0.6), pay: false, fx: (c) => { money(Math.round(SJM.HILL_TYPES.medium.cost * 0.4), 'Wkład miasta ' + c.city); const err = M.buildHill('medium', c.city); if (err) money(-Math.round(SJM.HILL_TYPES.medium.cost * 0.4), 'Zwrot wkładu miasta'); return err ? 'Błąd: ' + err : 'Budowa ruszyła!'; } },
        { t: 'Nie teraz', hint: 'brak efektu', fx: () => 'Projekt odłożony.' },
      ],
    },
    {
      id: 'neighbors_noise', cat: 'infrastruktura', w: 2, phase: 'any',
      when: () => { const h = pick(anyHill().filter((x) => x.lights)); return h ? { hid: h.id } : null; },
      title: () => 'Skargi mieszkańców',
      text: (c) => `Mieszkańcy okolic skoczni ${hill(c.hid).name} skarżą się na światła i hałas podczas wieczornych treningów.`,
      choices: [
        { t: 'Ograniczyć wieczorne treningi', hint: 'trening −3% (8 tyg.)', fx: () => { mod('train', -0.03, 8, 'Ograniczone treningi wieczorne'); return 'Mieszkańcy zadowoleni.'; } },
        { t: 'Ufundować ekrany i festyn', cost: () => 15000, pay: 'Festyn dla mieszkańców', odds: () => [B(0.65), POP(0.2)], ok: { hint: 'popularność +1, spokój', fx: () => { pop(1); return 'Festyn ocieplił relacje z sąsiadami.'; } }, fail: { hint: 'trening −2% (6 tyg.)', fx: () => { mod('train', -0.02, 6, 'Ograniczone treningi wieczorne'); return 'Mieszkańcy dalej protestują – część treningów trzeba było przenieść.'; } } },
        { t: 'Zignorować', odds: () => [B(0.4)], ok: { hint: 'sprawa ucicha', fx: () => 'Skargi ucichły.' }, fail: { hint: 'popularność −2, zarząd −1', fx: () => { pop(-2); board(-1); return 'Sprawa trafiła do lokalnej prasy i radnych.'; } } },
      ],
    },
    {
      id: 'igelit_wear', cat: 'infrastruktura', w: 3, phase: 'summer',
      when: () => { const h = pick(anyHill().filter((x) => x.igelit)); return h ? { hid: h.id } : null; },
      title: () => 'Zużyty igelit',
      text: (c) => `Igelit na skoczni ${hill(c.hid).name} jest mocno zużyty – zawodnicy skarżą się na nierówną nawierzchnię.`,
      choices: [
        { t: 'Wymienić nawierzchnię', hint: 'stan +5%', cost: (c) => Math.round(SJM.HILL_TYPES[hill(c.hid).type].cost * 0.06), pay: 'Wymiana igelitu', fx: (c) => { const h = hill(c.hid); h.condition = Math.min(100, h.condition + 5); return 'Nowy igelit położony.'; } },
        { t: 'Łatać i skakać dalej', odds: () => [B(0.5)], ok: { hint: 'jakoś wytrzyma', fx: () => 'Łaty wytrzymały do końca lata.' }, fail: { hint: 'stan −10%, ryzyko kontuzji +10% (8 tyg.)', fx: (c) => { const h = hill(c.hid); h.condition = Math.max(0, h.condition - 10); mod('injury', 0.1, 8, 'Zużyty igelit'); return 'Nierówna nawierzchnia przyczyniła się do kilku groźnych upadków na treningu.'; } } },
        { t: 'Zdjąć igelit', hint: 'skocznia bez treningów latem', fx: (c) => { hill(c.hid).igelit = false; return 'Igelit usunięty – skocznia zimowa.'; } },
      ],
    },

    // ===================== MEDIA / KIBICE =====================
    {
      id: 'documentary', cat: 'media', w: 3, phase: 'summer', cd: 40,
      when: () => ({ amount: U.randInt(8, 15) * 10000 }),
      title: () => 'Serial dokumentalny o kadrze',
      text: (c) => `Platforma streamingowa chce nakręcić serial dokumentalny o kulisach pracy kadry. Oferują ${k(c.amount)}.`,
      choices: [
        { t: 'Zgodzić się', hint: 'pieniądze, popularność +3', fx: (c) => { money(c.amount, 'Serial dokumentalny'); pop(3); return 'Kamery towarzyszą kadrze na każdym kroku.'; }, odds: () => [B(0.45), S('psych', 0.4)], ok: { hint: 'morale kadry A −1', fx: () => { group('A').forEach((x) => morale(x, -1)); return 'Zawodnicy szybko przestali zwracać uwagę na kamery.'; } }, fail: { hint: 'morale kadry A −6', fx: () => { group('A').forEach((x) => morale(x, -6)); return 'Kamery męczą zawodników, w szatni robi się nerwowo.'; } } },
        { t: 'Odmówić', hint: 'brak efektu', fx: () => 'Kadra pracuje w spokoju.' },
      ],
    },
    {
      id: 'fan_protest', cat: 'kibice', w: 5, phase: 'season', cd: 20,
      when: () => (hasPts() && P().expectation && myRank() >= P().expectation.nc + 2 ? {} : null),
      title: () => 'Kibice niezadowoleni',
      text: () => 'Po serii słabych wyników kibice protestują w mediach społecznościowych. Hasztag z żądaniem zmian jest na topie.',
      choices: [
        { t: 'Konferencja prasowa i plan naprawczy', odds: () => [B(0.5), POP(0.3), BRD(0.2)], ok: { hint: 'popularność +2, zarząd +2', fx: () => { pop(2); board(2); return 'Szczere wystąpienie uspokoiło nastroje.'; } }, fail: { hint: 'popularność −1', fx: () => { pop(-1); return 'Konferencję uznano za puste słowa.'; } } },
        { t: 'Zrzucić winę na zawodników', hint: 'zarząd +1, morale kadry A −10', fx: () => { board(1); group('A').forEach((x) => morale(x, -10)); return 'Zawodnicy czują się zdradzeni.'; } },
        { t: 'Przeczekać', odds: () => [B(0.35)], ok: { hint: 'burza mija', fx: () => 'Po dobrym konkursie wszyscy zapomnieli o proteście.' }, fail: { hint: 'popularność −3', fx: () => { pop(-3); return 'Burza w mediach trwa.'; } } },
      ],
    },
    {
      id: 'open_training', cat: 'kibice', w: 3, phase: 'summer', cd: 30,
      when: () => ({}),
      title: () => 'Dzień otwarty na skoczni',
      text: () => 'Marketing proponuje zorganizowanie dnia otwartego: autografy, pokazowe skoki, konkurs dla dzieci.',
      choices: [
        { t: 'Organizujemy!', cost: () => 12000, pay: 'Dzień otwarty', hint: 'popularność +1', fx: () => { pop(1); return 'Tłumy dzieci na skoczni!'; }, odds: () => [B(0.4), POP(0.3), S('scout', 0.2)], ok: { hint: 'więcej talentów w naborze', fx: () => { P().youthBonus = (P().youthBonus || 0) + 1; return 'Kilkoro dzieci zapisało się do klubów.'; } }, fail: { hint: 'bez nowych zapisów', fx: () => 'Dzieci się bawiły, ale do klubów nikt się nie zapisał.' } },
        { t: 'Nie w tym roku', hint: 'brak efektu', fx: () => 'Może następnym razem.' },
      ],
    },
    {
      id: 'leak', cat: 'media', w: 3, phase: 'season', cd: 30,
      when: () => ({}),
      title: () => 'Przeciek z federacji',
      text: () => 'Dziennikarz opublikował wewnętrzną korespondencję o planach budżetowych federacji. Ktoś ze sztabu rozmawia z mediami.',
      choices: [
        { t: 'Wewnętrzne śledztwo', hint: 'trening −2% (4 tyg.) – atmosfera podejrzliwości', fx: () => { mod('train', -0.02, 4, 'Atmosfera podejrzliwości'); return ''; }, odds: () => [B(0.5)], ok: { hint: 'źródło wykryte, zarząd +3', fx: () => { board(3); return 'Źródło przecieku wykryte. Zarząd docenia działania.'; } }, fail: { hint: 'nic nie wykryto, zarząd −1', fx: () => { board(-1); return 'Śledztwo nic nie dało, a atmosfera w sztabie się popsuła.'; } } },
        { t: 'Zdementować i zapomnieć', odds: () => [B(0.5), POP(0.2)], ok: { hint: 'sprawa przycicha', fx: () => 'Sprawa przycichła.' }, fail: { hint: 'popularność −2', fx: () => { pop(-2); return 'Kolejne przecieki podważyły dementi.'; } } },
      ],
    },

    // ===================== FIS / PRZEPISY / ZDROWIE =====================
    {
      id: 'suit_controls', cat: 'przepisy', w: 4, phase: 'season', cd: 30,
      when: () => ({}),
      title: () => 'FIS zaostrza kontrole sprzętu',
      text: () => 'Kontrolerzy FIS zapowiadają skanowanie 3D kombinezonów przed każdym konkursem.',
      choices: [
        { t: 'Zainwestować w własny skaner', cost: () => 30000, pay: 'Skaner kombinezonów', hint: 'ryzyko DSQ −60% (20 tyg.)', fx: () => { mod('dsq', -0.6, 20, 'Własny skaner kombinezonów'); return 'Każdy kombinezon sprawdzamy przed oddaniem do kontroli.'; } },
        { t: 'Nic nie zmieniać', odds: () => [B(0.45), S('tech', 0.5)], ok: { hint: 'serwismeni dają radę', fx: () => 'Serwismeni poradzili sobie bez skanera.' }, fail: { hint: 'ryzyko DSQ +50% (8 tyg.)', fx: () => { mod('dsq', 0.5, 8, 'Zaostrzone kontrole FIS'); return 'Kontrolerzy coraz częściej mają zastrzeżenia do naszych kombinezonów.'; } } },
      ],
    },
    {
      id: 'doping_test', cat: 'zdrowie', w: 2, phase: 'any', cd: 50,
      when: () => { const j = pick(my().filter((x) => x.group === 'A' || x.group === 'B')); return j ? { jid: j.id } : null; },
      title: (c) => `Kontrola antydopingowa: ${nm(J(c.jid))}`,
      text: (c) => `${nm(J(c.jid))} zażył lek na przeziębienie bez konsultacji z lekarzem kadry. Wynik kontroli wymaga wyjaśnień.`,
      choices: [
        { t: 'Zatrudnić prawnika i eksperta', cost: () => 25000, pay: 'Obsługa prawna', odds: () => [B(0.9)], ok: { hint: 'oczyszczony (morale −3)', fx: (c) => { morale(J(c.jid), -3); return 'Komisja uznała wyjaśnienia – zawodnik oczyszczony.'; } }, fail: { hint: 'zawieszenie 2 tyg.', fx: (c) => { suspend(J(c.jid), 2); return 'Mimo starań prawnika – krótkie zawieszenie.'; } } },
        { t: 'Współpracować bez prawnika', odds: () => [B(0.6), S('physio', 0.2)], ok: { hint: 'oczyszczony', fx: () => 'Sprawa wyjaśniona – zawodnik oczyszczony.' }, fail: { hint: 'zawieszenie 6 tyg., zarząd −6, popularność −3', fx: (c) => { suspend(J(c.jid), 6); board(-6); pop(-3); return 'Zawodnik został zawieszony na 6 tygodni. Duży cios wizerunkowy.'; } } },
      ],
    },
    {
      id: 'protest_dsq', cat: 'przepisy', w: 4, phase: 'season',
      when: () => {
        const s = st(); const prev = s.calendar.weeks[s.week - 1]; if (!prev) return null;
        for (const e of prev.events) { const r = s.results[e.id]; if (!r || r.type !== 'ind') continue; const d = r.ranking.find((x) => x.dsq && x.nat === s.nation); if (d) return { jid: d.id }; }
        return null;
      },
      title: (c) => `Dyskwalifikacja ${nm(J(c.jid))}`,
      text: (c) => `${nm(J(c.jid))} został zdyskwalifikowany za nieprzepisowy kombinezon. Zawodnik twierdzi, że pomiar był błędny.`,
      choices: [
        { t: 'Złożyć oficjalny protest', cost: () => 5000, pay: 'Opłata protestowa', hint: 'morale zawodnika +6', fx: (c) => { morale(J(c.jid), 6); return ''; }, odds: () => [B(0.2), BRD(0.2)], ok: { hint: 'upomnienie dla kontrolerów, zarząd +2', fx: () => { board(2); return 'FIS przyznał, że procedura miała usterki – wynik nie zostanie zmieniony, ale kontrolerzy dostali upomnienie.'; } }, fail: { hint: 'protest odrzucony', fx: () => 'Protest odrzucony.' } },
        { t: 'Przyjąć decyzję i wyciągnąć wnioski', hint: 'ryzyko DSQ −30% (10 tyg.), morale zawodnika −3', fx: (c) => { mod('dsq', -0.3, 10, 'Lekcja po dyskwalifikacji'); morale(J(c.jid), -3); return 'Serwismeni jeszcze dokładniej sprawdzają sprzęt.'; } },
      ],
    },
    // odwołanie konkursu z powodu wiatru: losowane dopiero w dniu zawodów (M.playWeek), nie z wyprzedzeniem

    // ===================== OBOZY / TRENING =====================
    {
      id: 'joint_camp', cat: 'trening', w: 4, phase: 'any', cd: 25,
      when: () => ({ nat: strongerNation() }),
      title: (c) => `Zaproszenie na wspólny obóz (${natName(c.nat)})`,
      text: (c) => `Kadra (${natName(c.nat)}) zaprasza nas na wspólne zgrupowanie. Możliwość podpatrzenia metod najlepszych.`,
      choices: [
        { t: 'Jedziemy', cost: () => 35000, pay: 'Wspólny obóz', odds: () => [B(0.55), S('coachA')], ok: { hint: 'trening +6% (6 tyg.), forma kadry A +1', fx: () => { mod('train', 0.06, 6, 'Wnioski ze wspólnego obozu'); group('A').forEach((x) => form(x, 1)); return 'Obóz był bardzo owocny.'; } }, fail: { hint: 'trening +2% (6 tyg.)', fx: () => { mod('train', 0.02, 6, 'Wnioski ze wspólnego obozu'); return 'Gospodarze pilnie strzegli swoich tajemnic.'; } } },
        { t: 'Odmówić – mamy własny plan', hint: 'brak efektu', fx: () => 'Trenujemy po swojemu.' },
      ],
    },
    {
      id: 'altitude_camp', cat: 'trening', w: 4, phase: 'summer', cd: 25,
      when: () => ({}),
      title: () => 'Obóz wysokogórski',
      text: () => 'Trener przygotowania motorycznego proponuje trzytygodniowy obóz wysokogórski dla kadry A i B.',
      choices: [
        { t: 'Zorganizować', cost: () => 60000, pay: 'Obóz wysokogórski', hint: 'zmęczenie kadry A/B +10', fx: () => { my().filter((x) => x.group === 'A' || x.group === 'B').forEach((x) => fatigue(x, 10)); return ''; }, odds: () => [B(0.6), S('physio', 0.3)], ok: { hint: 'motoryka kadry A/B +0,5…2', fx: () => { my().filter((x) => x.group === 'A' || x.group === 'B').forEach((x) => attr(x, 'power', U.rand() * 1.5 + 0.5)); return 'Zawodnicy wrócili silniejsi.'; } }, fail: { hint: 'motoryka +0,3, zmęczenie +15', fx: () => { my().filter((x) => x.group === 'A' || x.group === 'B').forEach((x) => { attr(x, 'power', 0.3); fatigue(x, 15); }); return 'Zawodnicy źle znieśli wysokość – wrócili przetrenowani.'; } } },
        { t: 'Zrezygnować', hint: 'brak efektu', fx: () => 'Trening w kraju.' },
      ],
    },
    {
      id: 'wind_tunnel_rent', cat: 'trening', w: 4, phase: 'summer', cd: 25,
      when: () => (P().facilities.tunnel < 1 ? {} : null),
      title: () => 'Wynajem tunelu aerodynamicznego',
      text: () => 'Nie mamy własnego tunelu. Ośrodek za granicą oferuje tygodniową sesję dla kadry A.',
      choices: [
        { t: 'Wynająć', cost: () => 45000, pay: 'Wynajem tunelu', odds: () => [B(0.6), S('tech', 0.3)], ok: { hint: 'lot kadry A +0,6…1,6, loty +0,5', fx: () => { group('A').forEach((x) => { attr(x, 'flight', U.rand() + 0.6); attr(x, 'flying', 0.5); }); return 'Pozycje w locie są wyraźnie lepsze.'; } }, fail: { hint: 'lot kadry A +0,3', fx: () => { group('A').forEach((x) => attr(x, 'flight', 0.3)); return 'Sesja była za krótka, by coś zmienić.'; } } },
        { t: 'Odpuścić', hint: 'brak efektu', fx: () => 'Bez tunelu w tym roku.' },
      ],
    },

    // ===================== MŁODZIEŻ =====================
    {
      id: 'sports_school', cat: 'młodzież', w: 3, phase: 'summer', cd: 40,
      when: () => ({}),
      title: () => 'Szkoła Mistrzostwa Sportowego',
      text: () => 'Dyrektor szkoły sportowej proponuje utworzenie klasy skoków narciarskich ze wspólnym finansowaniem.',
      choices: [
        { t: 'Podpisać porozumienie', cost: () => 50000, pay: 'Klasa sportowa', odds: () => [B(0.65), S('scout', 0.3)], ok: { hint: 'dużo więcej talentów w naborze (+2)', fx: () => { P().youthBonus = (P().youthBonus || 0) + 2; return 'Od września rusza klasa skoczków – chętnych jest więcej niż miejsc!'; } }, fail: { hint: 'trochę więcej talentów (+1)', fx: () => { P().youthBonus = (P().youthBonus || 0) + 1; return 'Klasa ruszyła, ale z niepełnym składem.'; } } },
        { t: 'Nie teraz', hint: 'brak efektu', fx: () => 'Może w przyszłości.' },
      ],
    },
    {
      id: 'parents_complaint', cat: 'młodzież', w: 3, phase: 'any',
      when: () => (staff('coachJ') && group('J').length ? {} : null),
      title: () => 'Skarga rodziców juniorów',
      text: () => `Rodzice juniorów skarżą się, że trener ${sName(staff('coachJ'))} stosuje zbyt surowe metody.`,
      choices: [
        { t: 'Poprzeć trenera', hint: 'morale juniorów −5', fx: () => { group('J').forEach((x) => morale(x, -5)); return 'Trener ma pełne wsparcie.'; }, odds: () => [B(0.5)], ok: { hint: 'trening +1% (8 tyg.)', fx: () => { mod('train', 0.01, 8, 'Wymagający trener juniorów'); return 'Surowe metody przynoszą efekty.'; } }, fail: { hint: 'popularność −1,5', fx: () => { pop(-1.5); return 'Rodzice poszli ze sprawą do mediów.'; } } },
        { t: 'Spotkanie i złagodzenie metod', hint: 'morale juniorów +6', fx: () => { group('J').forEach((x) => morale(x, 6)); return 'Rodzice zadowoleni.'; }, odds: () => [B(0.5), S('coachJ')], ok: { hint: 'trening bez strat', fx: () => 'Trener znalazł złoty środek.' }, fail: { hint: 'trening −2% (8 tyg.)', fx: () => { mod('train', -0.02, 8, 'Łagodniejsze treningi juniorów'); return 'Treningi juniorów straciły intensywność.'; } } },
      ],
    },
    {
      id: 'kids_cup', cat: 'młodzież', w: 3, phase: 'any', cd: 30,
      when: () => ({}),
      title: () => 'Cykl zawodów dla dzieci',
      text: () => 'Lokalne kluby proponują ogólnokrajowy cykl zawodów dla dzieci pod patronatem federacji.',
      choices: [
        { t: 'Ufundować cykl', cost: () => 25000, pay: 'Puchar dzieci', hint: 'popularność +1', fx: () => { pop(1); return 'Setki dzieci na starcie!'; }, odds: () => [B(0.55), POP(0.2)], ok: { hint: 'więcej talentów w naborze', fx: () => { P().youthBonus = (P().youthBonus || 0) + 1; return 'Kluby notują wysyp zapisów.'; } }, fail: { hint: 'bez wpływu na nabór', fx: () => 'Na nabór to się jednak nie przełożyło.' } },
        { t: 'Tylko patronat', odds: () => [B(0.5)], ok: { hint: 'popularność +0,5', fx: () => { pop(0.5); return 'Patronat przyznany, zawody udane.'; } }, fail: { hint: 'popularność −0,5', fx: () => { pop(-0.5); return 'Zawody pod naszym logo były źle zorganizowane.'; } } },
      ],
    },
    {
      id: 'junior_abroad', cat: 'młodzież', w: 3, phase: 'summer', cd: 30,
      when: () => { const j = pick(my().filter((x) => age(x) <= 18 && x.pot >= 78)); return j ? { jid: j.id, nat: strongerNation() } : null; },
      title: (c) => `${nm(J(c.jid))} zaproszony do zagranicznej akademii`,
      text: (c) => `Renomowana akademia (${natName(c.nat)}) chce przyjąć ${nm(J(c.jid))} na rok szkolenia. Świetna okazja – ale istnieje ryzyko, że zawodnik zostanie tam na stałe.`,
      choices: [
        { t: 'Wysłać go', hint: 'wszystkie cechy +2, potencjał +1', fx: (c) => { const j = J(c.jid); attrsAll(j, 2); j.pot = Math.min(99, j.pot + 1); return ''; }, odds: (c) => [B(0.8), MOR(J(c.jid), 0.3)], ok: { hint: 'wraca do kraju', fx: () => 'Junior zrobił ogromne postępy i wraca do kraju.' }, fail: { hint: 'zostaje tam i zmienia barwy', fx: (c) => { const j = J(c.jid); j.nation = c.nat; j.group = null; return `Po roku ${nm(j)} zdecydował się zostać i skakać dla kraju: ${natName(c.nat)}…`; } } },
        { t: 'Zostaje w kraju', odds: (c) => [B(0.5), MOR(J(c.jid))], ok: { hint: 'akceptuje', fx: () => 'Szkolimy go u siebie.' }, fail: { hint: 'morale −8', fx: (c) => { morale(J(c.jid), -8); return 'Junior ma żal o straconą szansę.'; } } },
      ],
    },

    // ===================== ZARZĄD =====================
    {
      id: 'president_friend', cat: 'zarząd', w: 3, phase: 'any', cd: 40,
      when: () => ({}),
      title: () => 'Prośba prezesa',
      text: () => 'Prezes federacji sugeruje zatrudnienie swojego znajomego jako „koordynatora ds. logistyki". Kompetencje kandydata są… dyskusyjne.',
      choices: [
        { t: 'Zatrudnić', cost: () => 30000, pay: 'Koordynator logistyki', odds: () => [B(0.7)], ok: { hint: 'zarząd +6', fx: () => { board(6); return 'Prezes jest bardzo zadowolony.'; } }, fail: { hint: 'zarząd +2, popularność −1 (kompromitacja)', fx: () => { board(2); pop(-1); return 'Koordynator pomylił terminy wyjazdu – media się śmieją.'; } } },
        { t: 'Odmówić', odds: () => [B(0.3), BRD(0.4)], ok: { hint: 'zarząd −1', fx: () => { board(-1); return 'Prezes przyjął odmowę ze zrozumieniem.'; } }, fail: { hint: 'zarząd −6', fx: () => { board(-6); return 'Prezes przyjął odmowę z kamienną twarzą.'; } } },
      ],
    },
    {
      id: 'midseason_review', cat: 'zarząd', w: 6, phase: 'season', cd: 18,
      when: () => (st().week >= 9 && st().week <= 12 && hasPts() && P().expectation ? { rank: myRank(), target: P().expectation.nc } : null),
      title: () => 'Posiedzenie zarządu w połowie sezonu',
      text: (c) => `Zarząd analizuje wyniki: obecnie ${c.rank}. miejsce w Pucharze Narodów (cel: ${c.target}.). ${c.rank <= c.target ? 'Członkowie zarządu są zadowoleni.' : 'Atmosfera jest napięta.'}`,
      choices: [
        { t: 'Złożyć obietnicę realizacji celu', hint: 'zarząd +3 teraz; po sezonie +5 albo −8', fx: (c) => { board(3); atSeasonEnd('board_promise', { target: c.target }); return 'Zarząd trzyma Cię za słowo.'; } },
        { t: 'Przedstawić długofalowy plan rozwoju', odds: () => [B(0.5), BRD(0.3)], ok: { hint: 'zarząd +2', fx: () => { board(2); return 'Zarząd docenia wizję.'; } }, fail: { hint: 'zarząd −1', fx: () => { board(-1); return 'Zarząd oczekuje wyników, nie prezentacji.'; } } },
      ],
    },
    {
      id: 'federation_election', cat: 'zarząd', w: 2, phase: 'summer', cd: 60,
      when: () => ({}),
      title: () => 'Wybory w federacji',
      text: () => 'Zbliżają się wybory prezesa federacji. Obecny prezes oczekuje poparcia, kontrkandydat obiecuje zwiększenie budżetu na skoki.',
      choices: [
        { t: 'Poprzeć obecnego prezesa', odds: () => [B(0.55), BRD(0.3)], ok: { hint: 'zarząd +8', fx: () => { board(8); return 'Prezes wygrał wybory i pamięta o Twoim wsparciu.'; } }, fail: { hint: 'zarząd −10', fx: () => { board(-10); return 'Wygrał kontrkandydat – nowy zarząd patrzy na Ciebie nieufnie.'; } } },
        { t: 'Poprzeć kontrkandydata', odds: () => [B(0.4), POP(0.3)], ok: { hint: 'budżet +10%, zarząd +5', fx: () => { P().grant = Math.round(P().grant * 1.1 / 1000) * 1000; board(5); return 'Nowy prezes zwiększył budżet skoków o 10%!'; } }, fail: { hint: 'zarząd −12', fx: () => { board(-12); return 'Twój kandydat przegrał. Obecny prezes tego nie zapomni.'; } } },
        { t: 'Zachować neutralność', hint: 'brak efektu', fx: () => 'Skupiasz się na sporcie.' },
      ],
    },

    // ===================== REAKCJE NA WYNIKI =====================
    {
      id: 'big_win', cat: 'media', w: 9, phase: 'season', cd: 8,
      when: () => { const r = prevResults().find((x) => x.res.type === 'ind' && ['WC', 'WCH', 'OWG', 'SFWC'].includes(x.ev.level) && x.res.ranking[0] && x.res.ranking[0].nat === st().nation); return r ? { jid: r.res.ranking[0].id, ev: SJM.CAL.eventTitle(r.ev) } : null; },
      title: (c) => `Zwycięstwo ${nm(J(c.jid))} – kraj oszalał!`,
      text: (c) => `Po wygranej w konkursie ${c.ev} telefony się urywają: wywiady, programy śniadaniowe, sponsorzy. Trener prosi o spokój przed kolejnymi zawodami.`,
      choices: [
        { t: 'Tournée medialne', hint: '+20 tys. €, popularność +3', fx: () => { money(20000, 'Wywiady i reklamy po zwycięstwie'); pop(3); return 'Zwycięzca jest wszędzie – w telewizji, radiu i na billboardach.'; }, odds: (c) => [B(0.45), S('physio', 0.3), MEN(J(c.jid), 0.3)], ok: { hint: 'zmęczenie +6', fx: (c) => { fatigue(J(c.jid), 6); return 'Zawodnik dobrze zniósł medialny maraton.'; } }, fail: { hint: 'zmęczenie +15, forma −1', fx: (c) => { fatigue(J(c.jid), 15); form(J(c.jid), -1); return 'Maraton wywiadów wyraźnie go zmęczył.'; } } },
        { t: 'Odciąć zawodnika od mediów', hint: 'popularność +0,5', fx: () => { pop(0.5); return ''; }, odds: (c) => [B(0.55), MEN(J(c.jid))], ok: { hint: 'forma +1, morale +5', fx: (c) => { form(J(c.jid), 1); morale(J(c.jid), 5); return 'Pełne skupienie na kolejnych konkursach.'; } }, fail: { hint: 'morale +1', fx: (c) => { morale(J(c.jid), 1); return 'Zawodnik czuje się odcięty od swojego sukcesu.'; } } },
      ],
    },
    {
      id: 'hill_record', cat: 'media', w: 6, phase: 'season', cd: 10,
      when: () => { for (const x of prevResults()) { if (x.res.type !== 'ind') continue; const h = W.getHill(x.ev.hill); for (const row of x.res.ranking) { if (row.nat !== st().nation) continue; const best = row.j.find((jj) => !jj.f && jj.d >= h.HS + 3); if (best) return { jid: row.id, d: best.d, hill: h.city }; } } return null; },
      title: (c) => `Kosmiczny skok ${nm(J(c.jid))}!`,
      text: (c) => `${nm(J(c.jid))} poszybował na ${U.fmt1(c.d).replace('.0', '')} m w ${c.hill} – daleko za rozmiar skoczni. Nagranie obiegło cały świat.`,
      auto: (c) => { pop(1.5); morale(J(c.jid), 8); return 'Popularność skoków rośnie.'; },
    },
    {
      id: 'medal_honors', cat: 'zarząd', w: 10, phase: 'season', cd: 6,
      when: () => { const m = (st().seasonMedals || []).filter((x) => x.nat === st().nation && x.level !== 'WJC'); const prevW = st().calendar.weeks[st().week - 1]; if (!m.length || !prevW || !prevW.events.some((e) => ['WCH', 'OWG', 'SFWC'].includes(e.level))) return null; return { n: m.length, gold: m.filter((x) => x.place === 1).length }; },
      title: () => 'Medaliści wracają do kraju',
      text: (c) => (c.gold ? `Liczba medali naszych skoczków: ${c.n}, w tym złotych: ${c.gold}! Ministerstwo przyznaje nagrody, a miasta chcą organizować powitania.` : `Liczba medali naszych skoczków: ${c.n}! Ministerstwo przyznaje nagrody, a miasta chcą organizować powitania.`),
      choices: [
        { t: 'Wielka feta z kibicami', hint: 'premia z ministerstwa, popularność +3', fx: (c) => { money(30000 * c.n + 40000 * c.gold, 'Nagroda ministerstwa za medale'); pop(3); return 'Tysiące kibiców na powitaniu!'; }, odds: () => [B(0.5), S('physio', 0.3)], ok: { hint: 'zmęczenie kadry A +4', fx: () => { group('A').forEach((x) => fatigue(x, 4)); return 'Zawodnicy szybko wrócili do rytmu.'; } }, fail: { hint: 'zmęczenie kadry A +12', fx: () => { group('A').forEach((x) => fatigue(x, 12)); return 'Feta trwała za długo – kadra jest wyraźnie zmęczona.'; } } },
        { t: 'Skromne przyjęcie, sezon trwa', hint: 'premia z ministerstwa', fx: (c) => { money(30000 * c.n + 40000 * c.gold, 'Nagroda ministerstwa za medale'); return ''; }, odds: () => [B(0.55), S('coachA', 0.2)], ok: { hint: 'forma kadry A +0,8', fx: () => { group('A').forEach((x) => form(x, 0.8)); return 'Zawodnicy szybko wrócili do treningów.'; } }, fail: { hint: 'popularność −0,5', fx: () => { pop(-0.5); return 'Kibice czują się pominięci.'; } } },
      ],
    },
    {
      id: 'benched_unhappy', cat: 'zawodnicy', w: 6, phase: 'season', cd: 12,
      when: () => {
        const started = new Set(prevResults().flatMap((x) => (x.res.ranking || []).flatMap((r) => (r.members ? r.members : [r.id]))).concat(prevResults().flatMap((x) => (x.res.qual ? x.res.qual.jumps.map((q) => q.id) : []))));
        if (!prevResults().length) return null;
        const j = pick(healthy(group('A')).filter((x) => !started.has(x.id) && x.morale < 60));
        return j ? { jid: j.id } : null;
      },
      title: (c) => `${nm(J(c.jid))} pyta, dlaczego nie startuje`,
      text: (c) => `${nm(J(c.jid))} jest członkiem kadry A, ale w ostatni weekend nie wystartował. Przyszedł z pretensjami do Twojego biura.`,
      choices: [
        { t: 'Obiecać start w kolejnym konkursie PŚ', odds: (c) => [B(0.7), MOR(J(c.jid), 0.2)], ok: { hint: 'morale +12 (pamiętaj o nominacji!)', fx: (c) => { morale(J(c.jid), 12); return 'Zawodnik wychodzi zmotywowany. Nie zapomnij go nominować.'; } }, fail: { hint: 'morale +3 – nie wierzy obietnicom', fx: (c) => { morale(J(c.jid), 3); return 'Zawodnik słyszał to już wcześniej.'; } } },
        { t: 'Wyjaśnić kryteria wyboru', odds: (c) => [B(0.5), MEN(J(c.jid))], ok: { hint: 'akceptuje', fx: () => 'Zawodnik przyjął wyjaśnienia.' }, fail: { hint: 'morale −6', fx: (c) => { morale(J(c.jid), -6); return 'Zawodnik przyjął wyjaśnienia bez entuzjazmu.'; } } },
        { t: 'Wysłać na Puchar Kontynentalny po pewność siebie', odds: () => [B(0.55), S('coachB')], ok: { hint: 'morale +5, forma +1,5', fx: (c) => { morale(J(c.jid), 5); form(J(c.jid), 1.5); return 'Starty w PK pozwolą mu odbudować pewność.'; } }, fail: { hint: 'morale −3 – czuje się zdegradowany', fx: (c) => { morale(J(c.jid), -3); return 'Zawodnik uznał to za degradację.'; } } },
      ],
    },
    {
      id: 'home_crowd', cat: 'kibice', w: 5, phase: 'season', cd: 10,
      when: () => { const w = upcoming(); if (!w) return null; const e = w.events.find((x) => x.level === 'WC' && M.hostNationOf(x.hill) === st().nation); return e ? { city: W.getHill(e.hill).city } : null; },
      title: (c) => `Puchar Świata w ${c.city} – kampania promocyjna`,
      text: (c) => `Organizator zawodów w ${c.city} proponuje wspólną kampanię promocyjną, żeby zapełnić trybuny do ostatniego miejsca.`,
      choices: [
        { t: 'Dołożyć się do kampanii', cost: () => 20000, pay: 'Kampania przed zawodami u siebie', hint: 'popularność +1', fx: () => { pop(1); return ''; }, odds: () => [B(0.55), POP(0.2)], ok: { hint: 'komplet publiczności: forma kadry A +1, popularność +1', fx: () => { pop(1); group('A').forEach((x) => form(x, 1)); return 'Komplet publiczności! Atmosfera niesie zawodników.'; } }, fail: { hint: 'trybuny pełne, ale bez efektu na skoczni', fx: () => 'Trybuny pełne, ale bez wyraźnego wpływu na skoki.' } },
        { t: 'Zostawić to organizatorowi', hint: 'brak efektu', fx: () => 'Trybuny będą pełne… mniej więcej.' },
      ],
    },
    {
      id: 'junior_hype', cat: 'młodzież', w: 5, phase: 'season', cd: 15,
      when: () => { for (const x of prevResults()) { if (x.res.type !== 'ind' || !['FIS', 'COC', 'WJC'].includes(x.ev.level)) continue; const r = x.res.ranking.find((r) => r.nat === st().nation && r.rank && r.rank <= 3 && J(r.id) && age(J(r.id)) <= 19); if (r) return { jid: r.id, lv: x.ev.level, rank: r.rank }; } return null; },
      title: (c) => `Media zachwycone juniorem: ${nm(J(c.jid))}`,
      text: (c) => `${c.rank}. miejsce w zawodach ${SJM.LEVELS[c.lv].name} sprawiło, że ${nm(J(c.jid))} (${age(J(c.jid))} l.) nazywany jest „następcą legend". Dziennikarze chcą wywiadów.`,
      choices: [
        { t: 'Chronić go przed mediami', odds: (c) => [B(0.6), S('psych', 0.3)], ok: { hint: 'psychika +1, morale +4', fx: (c) => { attr(J(c.jid), 'mental', 1); morale(J(c.jid), 4); return 'Junior spokojnie pracuje dalej.'; } }, fail: { hint: 'morale −3 – czuje się kontrolowany', fx: (c) => { morale(J(c.jid), -3); return 'Junior ma poczucie, że odebrano mu chwilę chwały.'; } } },
        { t: 'Pozwolić mu cieszyć się sławą', hint: 'popularność +1,5', fx: () => { pop(1.5); return ''; }, odds: (c) => [B(0.5), MEN(J(c.jid), 0.5), TR(J(c.jid), 'bigstage', 0.15)], ok: { hint: 'morale +8', fx: (c) => { morale(J(c.jid), 8); return 'Junior świetnie radzi sobie w roli gwiazdy.'; } }, fail: { hint: 'psychika −1, morale −6', fx: (c) => { attr(J(c.jid), 'mental', -1); morale(J(c.jid), -6); return 'Presja okazała się za duża dla młodego zawodnika.'; } } },
      ],
    },

    // ===================== POZOSTAŁE =====================
    {
      id: 'agent_demands', cat: 'zawodnicy', w: 4, phase: 'any', cd: 25,
      when: () => { const j = pick(group('A').filter((x) => ovr(x) > 86)); return j ? { jid: j.id } : null; },
      title: (c) => `Menedżer ${nm(J(c.jid))} żąda wyższego stypendium`,
      text: (c) => `Agent ${nm(J(c.jid))} twierdzi, że jego klient jest niedoceniany i domaga się wyższego stypendium kadrowego.`,
      choices: [
        { t: 'Podnieść stypendium', cost: () => 20000, pay: 'Wyższe stypendium', hint: 'morale +12', fx: (c) => { morale(J(c.jid), 12); return 'Zawodnik czuje się doceniony.'; } },
        { t: 'Odmówić – zasady są równe dla wszystkich', hint: 'zarząd +1', fx: () => { board(1); return ''; }, odds: (c) => [B(0.45), MOR(J(c.jid))], ok: { hint: 'morale −3', fx: (c) => { morale(J(c.jid), -3); return 'Zawodnik przyjął odmowę.'; } }, fail: { hint: 'morale −10', fx: (c) => { morale(J(c.jid), -10); return 'Agent zapowiada, że „wróci do tematu".'; } } },
      ],
    },
    {
      id: 'supplier_bankrupt', cat: 'sprzęt', w: 3, phase: 'summer', cd: 50,
      when: () => ({}),
      title: () => 'Upadłość producenta nart',
      text: () => 'Firma, która dostarczała nam narty, ogłosiła upadłość. Zapas sprzętu wystarczy najwyżej do połowy sezonu.',
      choices: [
        { t: 'Wykupić zapas od syndyka', cost: () => 80000, pay: 'Zapas nart', hint: 'sprzęt bez zmian', fx: () => 'Mamy zapas na cały sezon.' },
        { t: 'Przejść na innego producenta', odds: () => [B(0.4), S('tech', 0.4)], ok: { hint: 'sprzęt +0,2 (15 tyg.) – lepsze narty', fx: () => { mod('equip', 0.2, 15, 'Nowe narty'); return 'Nowe narty okazały się lepsze od starych!'; } }, fail: { hint: 'sprzęt −0,4 (15 tyg.) – adaptacja', fx: () => { mod('equip', -0.4, 15, 'Adaptacja do nowych nart'); return 'Zawodnicy muszą przyzwyczaić się do nowych nart.'; } } },
      ],
    },
    {
      id: 'university_research', cat: 'trening', w: 3, phase: 'any', cd: 40,
      when: () => ({}),
      title: () => 'Współpraca z uczelnią',
      text: () => 'Akademia Wychowania Fizycznego proponuje bezpłatny projekt badawczy: pomiary, analiza wideo, testy wydolności. Wymaga to jednak czasu zawodników.',
      choices: [
        { t: 'Podjąć współpracę', hint: 'zmęczenie kadry A +6', fx: () => { group('A').forEach((x) => fatigue(x, 6)); return ''; }, odds: () => [B(0.6)], ok: { hint: 'trening +3% (20 tyg.)', fx: () => { mod('train', 0.03, 20, 'Projekt badawczy z uczelnią'); return 'Naukowcy dostarczają cennych danych.'; } }, fail: { hint: 'trening +0,5% (20 tyg.)', fx: () => { mod('train', 0.005, 20, 'Projekt badawczy z uczelnią'); return 'Wyniki badań okazały się mało praktyczne.'; } } },
        { t: 'Odmówić', hint: 'brak efektu', fx: () => 'Może innym razem.' },
      ],
    },
    {
      id: 'charity_show', cat: 'kibice', w: 3, phase: 'any', cd: 30,
      when: () => ({}),
      title: () => 'Charytatywny pokaz skoków',
      text: () => 'Fundacja dziecięca prosi o udział kadry w charytatywnym pokazie skoków i licytacji pamiątek.',
      choices: [
        { t: 'Weźmiemy udział', hint: 'zarząd +1, zmęczenie kadry A +5', fx: () => { board(1); group('A').forEach((x) => fatigue(x, 5)); return ''; }, odds: () => [B(0.6), POP(0.2)], ok: { hint: 'popularność +2', fx: () => { pop(2); return 'Zebrano rekordową kwotę dla dzieci!'; } }, fail: { hint: 'popularność +0,5', fx: () => { pop(0.5); return 'Pokaz przeszedł bez echa.'; } } },
        { t: 'Wyślemy pamiątki, ale bez zawodników', odds: () => [B(0.5)], ok: { hint: 'popularność +0,5', fx: () => { pop(0.5); return 'Fundacja dziękuje za wsparcie.'; } }, fail: { hint: 'brak efektu', fx: () => 'Licytacja pamiątek przeszła bez echa.' } },
      ],
    },
    {
      id: 'new_father', cat: 'zawodnicy', w: 3, phase: 'season', cd: 30,
      when: () => { const j = pick(group('A').filter((x) => age(x) >= 25)); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} został ojcem!`,
      text: (c) => `${nm(J(c.jid))} prosi o tydzień wolnego, żeby być z rodziną po narodzinach dziecka.`,
      choices: [
        { t: 'Oczywiście – gratulacje!', hint: 'opuści 1 tydzień, morale +15, zmęczenie −20', fx: (c) => { const j = J(c.jid); suspend(j, 1); morale(j, 15); fatigue(j, -20); return 'Szczęśliwy tata wróci za tydzień.'; } },
        { t: 'Poprosić, by został na zawodach', odds: (c) => [B(0.4), MEN(J(c.jid))], ok: { hint: 'morale −4', fx: (c) => { morale(J(c.jid), -4); return 'Zawodnik został i rozumie sytuację.'; } }, fail: { hint: 'morale −12, forma −1', fx: (c) => { morale(J(c.jid), -12); form(J(c.jid), -1); return 'Zawodnik został, ale myślami jest w domu.'; } } },
      ],
    },
    {
      id: 'coach_ill', cat: 'sztab', w: 3, phase: 'season', cd: 40,
      when: () => (staff('coachA') ? {} : null),
      title: () => 'Trener główny zachorował',
      text: () => `${sName(staff('coachA'))} trafił do szpitala i przez kilka tygodni nie będzie mógł prowadzić treningów.`,
      choices: [
        { t: 'Zatrudnić tymczasowego trenera', cost: () => 25000, pay: 'Trener tymczasowy', odds: () => [B(0.65)], ok: { hint: 'treningi bez strat', fx: () => 'Zastępca dobrze poprowadził zajęcia.' }, fail: { hint: 'trening −2% (4 tyg.)', fx: () => { mod('train', -0.02, 4, 'Choroba trenera głównego'); return 'Zastępca nie znał zawodników – treningi były chaotyczne.'; } } },
        { t: 'Asystenci przejmą obowiązki', odds: () => [B(0.3), S('coachB', 0.4)], ok: { hint: 'trening −2% (4 tyg.)', fx: () => { mod('train', -0.02, 4, 'Choroba trenera głównego'); return 'Asystenci świetnie dali sobie radę.'; } }, fail: { hint: 'trening −6% (4 tyg.)', fx: () => { mod('train', -0.06, 4, 'Choroba trenera głównego'); return 'Asystenci robią, co mogą.'; } } },
      ],
    },
    {
      id: 'visa_issue', cat: 'zawody', w: 3, phase: 'season', cd: 20,
      when: () => { const w = upcoming(); if (!w) return null; const e = w.events.find((x) => ['JPN', 'USA', 'CAN', 'CHN', 'KOR', 'KAZ'].includes(W.getHill(x.hill).nation || '')); if (!e) return null; const j = pick(healthy(my().filter((x) => x.group === 'A' || x.group === 'B'))); return j ? { jid: j.id, city: W.getHill(e.hill).city } : null; },
      title: () => 'Problem z wizą',
      text: (c) => `Przed wyjazdem do ${c.city} okazało się, że ${nm(J(c.jid))} nie ma ważnej wizy.`,
      choices: [
        { t: 'Ekspresowa procedura', cost: () => 8000, pay: 'Wiza ekspresowa', odds: () => [B(0.85)], ok: { hint: 'wiza na czas', fx: () => 'Wiza wydana w 48 godzin.' }, fail: { hint: 'nie zdąży (opuści tydzień)', fx: (c) => { suspend(J(c.jid), 1); return 'Konsulat nie zdążył – zawodnik zostaje w kraju.'; } } },
        { t: 'Zawodnik zostaje w kraju', hint: 'opuści ten tydzień, zmęczenie −10', fx: (c) => { suspend(J(c.jid), 1); fatigue(J(c.jid), -10); return 'Zawodnik trenuje w kraju.'; } },
      ],
    },
    {
      id: 'audit', cat: 'zarząd', w: 2, phase: 'any', cd: 50,
      when: () => ({}),
      title: () => 'Kontrola finansowa',
      text: () => 'Audytorzy ministerstwa zakwestionowali rozliczenia części delegacji zagranicznych.',
      choices: [
        { t: 'Zwrócić sporną kwotę', cost: () => 20000, pay: 'Zwrot po kontroli', hint: 'sprawa zamknięta', fx: () => 'Sprawa zamknięta.' },
        { t: 'Odwołać się', odds: () => [B(0.45), BRD(0.3)], ok: { hint: 'bez zwrotu', fx: () => 'Odwołanie uwzględnione!' }, fail: { hint: '−20 tys. € i zarząd −5', fx: () => { board(-5); money(-20000, 'Zwrot po kontroli'); return 'Odwołanie odrzucone – zwrot i niesmak w zarządzie.'; } } },
      ],
    },
    {
      id: 'rival_accusation', cat: 'przepisy', w: 3, phase: 'season', cd: 30,
      when: () => (group('A').some((x) => x.season.podiums > 0) ? { nat: strongerNation() } : null),
      title: (c) => `Oskarżenia ze strony kadry ${natName(c.nat)}`,
      text: (c) => `Trener reprezentacji (${natName(c.nat)}) sugeruje w mediach, że nasze kombinezony „łamią ducha przepisów".`,
      choices: [
        { t: 'Ostra odpowiedź w mediach', hint: 'morale kadry A +6', fx: () => { group('A').forEach((x) => morale(x, 6)); return 'Zawodnicy czują, że stoisz za nimi murem.'; }, odds: () => [B(0.5), POP(0.2)], ok: { hint: 'kibice po naszej stronie', fx: () => 'Kibice są po naszej stronie.' }, fail: { hint: 'zarząd −3, popularność −1', fx: () => { board(-3); pop(-1); return 'Wojna na słowa zaszkodziła wizerunkowi federacji.'; } } },
        { t: 'Zaproponować FIS dodatkową kontrolę', odds: () => [B(0.7), S('tech', 0.3)], ok: { hint: 'zarząd +2, popularność +1', fx: () => { board(2); pop(1); return 'Kontrola potwierdziła, że wszystko jest w porządku.'; } }, fail: { hint: 'ryzyko DSQ +50% (6 tyg.)', fx: () => { mod('dsq', 0.5, 6, 'Kombinezony pod lupą FIS'); return 'Kontrolerzy znaleźli drobne uchybienia i teraz patrzą nam na ręce.'; } } },
        { t: 'Zignorować', odds: () => [B(0.5)], ok: { hint: 'burza w szklance wody', fx: () => 'Burza w szklance wody.' }, fail: { hint: 'morale kadry A −3', fx: () => { group('A').forEach((x) => morale(x, -3)); return 'Zawodnicy czują się zostawieni sami sobie.'; } } },
      ],
    },
    {
      id: 'kid_safety', cat: 'młodzież', w: 2, phase: 'any', cd: 40,
      when: () => (anyHill().some((h) => h.K < 85) ? {} : null),
      title: () => 'Wypadek na skoczni dla dzieci',
      text: () => 'Podczas zajęć klubowych dziecko upadło na małej skoczni. Na szczęście skończyło się na siniakach, ale rodzice pytają o bezpieczeństwo.',
      choices: [
        { t: 'Program bezpieczeństwa i nowe zabezpieczenia', cost: () => 25000, pay: 'Program bezpieczeństwa', hint: 'popularność +1', fx: () => { pop(1); return 'Rodzice doceniają reakcję federacji.'; } },
        { t: 'Wypadki się zdarzają', odds: () => [B(0.4)], ok: { hint: 'sprawa ucicha', fx: () => 'Sprawa ucichła.' }, fail: { hint: 'popularność −2, mniej talentów', fx: () => { pop(-2); P().youthBonus = (P().youthBonus || 0) - 1; return 'Część rodziców wypisała dzieci z klubów.'; } } },
      ],
    },
    {
      id: 'heritage_talent', cat: 'młodzież', w: 2, phase: 'summer', cd: 60,
      when: () => ({ from: weakerNation() }),
      title: () => 'Zawodnik z naszymi korzeniami',
      text: (c) => `Utalentowany 18-latek startujący dotąd dla kraju: ${natName(c.from)} ma naszych dziadków i chciałby reprezentować nasz kraj.`,
      choices: [
        { t: 'Przyjąć i załatwić formalności', cost: () => 15000, pay: 'Formalności obywatelskie', odds: () => [B(0.65), S('scout', 0.3)], ok: { hint: 'nowy zdolny junior', fx: () => { const j = W.genJumper(st().nation, 18, 84, 4); j.group = 'J'; st().jumpers[j.id] = j; return `${nm(j)} dołącza do naszej kadry juniorów!`; } }, fail: { hint: 'FIS odrzuca wniosek', fx: () => 'FIS odrzucił wniosek o zmianę barw – pieniądze przepadły.' } },
        { t: 'Podziękować', hint: 'brak efektu', fx: () => 'Zawodnik zostaje przy dotychczasowych barwach.' },
      ],
    },
    {
      id: 'legend_comeback', cat: 'zawodnicy', w: 2, phase: 'summer', cd: 60,
      when: () => { const r = pick((st().retired || []).filter((x) => x.nat === st().nation && st().season - x.retired <= 2 && st().season - x.born <= 38)); return r ? { name: r.name, born: r.born } : null; },
      title: (c) => `${c.name} chce wrócić!`,
      text: (c) => `Emerytowany ${c.name} zatęsknił za skakaniem i deklaruje powrót. Kibice szaleją, eksperci kręcą głowami.`,
      choices: [
        { t: 'Dać mu szansę', hint: 'popularność +2, wraca do kadry B', fx: () => { pop(2); return ''; }, odds: (c) => [B(0.45), F(`Wiek (${st().season - c.born} l.)`, (34 - (st().season - c.born)) / 40)], ok: { hint: 'odzyskuje dawną formę', fx: (c) => { const j = W.genJumper(st().nation, st().season - c.born, 80, 3); const [first, ...rest] = c.name.split(' '); j.first = first; j.last = rest.join(' '); j.attrs.mental = 90; j.attrs.consist = 85; j.group = 'B'; st().jumpers[j.id] = j; return `${c.name} wraca do kadry B – i skacze jak za najlepszych lat!`; } }, fail: { hint: 'forma daleka od dawnej', fx: (c) => { const j = W.genJumper(st().nation, st().season - c.born, 68, 3); const [first, ...rest] = c.name.split(' '); j.first = first; j.last = rest.join(' '); j.attrs.mental = 85; j.group = 'B'; st().jumpers[j.id] = j; return `${c.name} wraca do kadry B, ale do dawnej formy mu daleko.`; } } },
        { t: 'Odradzić powrót', odds: () => [B(0.6)], ok: { hint: 'legenda rozumie', fx: () => 'Legenda zostaje na emeryturze.' }, fail: { hint: 'popularność −1', fx: () => { pop(-1); return 'Kibice mają żal, że nie dano legendzie szansy.'; } } },
      ],
    },
    {
      id: 'energy_drink', cat: 'sponsorzy', w: 3, phase: 'any', cd: 40,
      when: () => ({ amount: U.randInt(4, 9) * 10000 }),
      title: () => 'Producent napojów energetycznych',
      text: (c) => `Marka napojów energetycznych chce sponsorować wyjazdy kadry: ${k(c.amount)}. W zamian zawodnicy mają nagrywać filmy z ekstremalnymi wyzwaniami.`,
      choices: [
        { t: 'Przyjąć', hint: 'pieniądze, popularność +1', fx: (c) => { money(c.amount, 'Sponsor – napoje'); pop(1); return 'Filmy biją rekordy wyświetleń.'; }, odds: () => [B(0.55), S('physio', 0.3)], ok: { hint: 'ryzyko kontuzji +5% (12 tyg.)', fx: () => { mod('injury', 0.05, 12, 'Ekstremalne nagrania dla sponsora'); return ''; } }, fail: { hint: 'ryzyko kontuzji +15% (12 tyg.)', fx: () => { mod('injury', 0.15, 12, 'Ekstremalne nagrania dla sponsora'); return 'Kilka nagrań skończyło się stłuczeniami.'; } } },
        { t: 'Odrzucić', hint: 'brak efektu', fx: () => 'Bez zmian.' },
      ],
    },
    {
      id: 'heat_wave', cat: 'trening', w: 3, phase: 'summer', cd: 40,
      when: () => ({}),
      title: () => 'Upały w czasie przygotowań',
      text: () => 'Fala upałów sprawiła, że igelit nagrzewa się do 60°C. Treningi trzeba przenieść na wczesne godziny poranne.',
      auto: () => { mod('train', -0.03, 4, 'Upały'); return 'Trening będzie nieco mniej efektywny przez kilka tygodni.'; },
    },
    {
      id: 'naming_rights', cat: 'sponsorzy', w: 2, phase: 'any', cd: 60,
      when: () => { const h = pick(anyHill().filter((x) => x.K >= 100)); return h ? { hid: h.id, amount: Math.round(SJM.HILL_TYPES[h.type].cost * 0.03 / 10000) * 10000 } : null; },
      title: (c) => `Prawa do nazwy skoczni ${hill(c.hid).name}`,
      text: (c) => `Korporacja chce zmienić nazwę skoczni ${hill(c.hid).name} na swoją markę. Oferuje ${k(c.amount)} rocznie. Tradycjonaliści protestują.`,
      choices: [
        { t: 'Sprzedać prawa do nazwy', hint: 'pieniądze, nowa nazwa skoczni', fx: (c) => { const h = hill(c.hid); money(c.amount, 'Prawa do nazwy ' + h.name); h.name = pick(['Arena', 'Energy Hill', 'Tech Arena', 'Bank Arena']) + ' ' + h.city; return `Skocznia nazywa się teraz: ${h.name}.`; }, odds: () => [B(0.5), POP(0.2)], ok: { hint: 'popularność −0,5', fx: () => { pop(-0.5); return ''; } }, fail: { hint: 'popularność −2,5', fx: () => { pop(-2.5); return 'Tradycjonaliści organizują protesty pod skocznią.'; } } },
        { t: 'Zachować tradycyjną nazwę', odds: () => [B(0.5)], ok: { hint: 'popularność +1', fx: () => { pop(1); return 'Kibice doceniają szacunek do tradycji.'; } }, fail: { hint: 'brak efektu', fx: () => 'Nikt specjalnie tego nie zauważył.' } },
      ],
    },
    {
      id: 'scouting_trip', cat: 'młodzież', w: 3, phase: 'any', cd: 30,
      when: () => (staff('scout') ? {} : null),
      title: () => 'Objazd klubów',
      text: () => `${sName(staff('scout'))} proponuje objazd klubów w całym kraju, by wyłowić ukryte talenty.`,
      choices: [
        { t: 'Sfinansować objazd', cost: () => 15000, pay: 'Objazd klubów', odds: () => [B(0.45), S('scout', 0.5)], ok: { hint: 'więcej talentów w naborze', fx: () => { P().youthBonus = (P().youthBonus || 0) + 1; return 'Koordynator wrócił z listą obiecujących dzieci.'; } }, fail: { hint: 'nikogo nie znaleziono', fx: () => 'Objazd nie przyniósł żadnych nowych nazwisk.' } },
        { t: 'Nie teraz', hint: 'brak efektu', fx: () => 'Odłożone.' },
      ],
    },
    {
      id: 'car_sponsor', cat: 'sponsorzy', w: 2, phase: 'summer', cd: 50,
      when: () => (P().popularity > 45 ? {} : null),
      title: () => 'Samochody od sponsora',
      text: () => 'Dealer samochodowy przekazał kadrze flotę busów i aut na sezon.',
      auto: () => { money(30000, 'Sponsor samochodowy (oszczędności)'); pop(0.5); return 'Oszczędności na transporcie: 30 tys. €.'; },
    },
    {
      id: 'no_starts_ultimatum', cat: 'zawodnicy', w: 7, phase: 'season', cd: 8,
      when: () => { if (st().week < 9) return null; const j = pick(my().filter((x) => age(x) >= 19 && age(x) <= 26 && x.season.starts <= 1 && x.injury <= 0 && x.morale < 55 && ovr(x) >= 65)); return j ? { jid: j.id, starts: j.season.starts } : null; },
      title: (c) => `${nm(J(c.jid))} stawia ultimatum`,
      text: (c) => `${nm(J(c.jid))} (${age(J(c.jid))} l.) w tym sezonie ${c.starts ? 'wystartował tylko raz' : 'nie wystartował ani razu'}. Mówi wprost: jeśli nic się nie zmieni, nie widzi sensu dalszego skakania.`,
      choices: [
        { t: 'Obiecać regularne starty do końca sezonu', hint: 'morale +14; bez co najmniej 3 startów odejdzie', fx: (c) => { morale(J(c.jid), 14); atSeasonEnd('start_promise', { jid: c.jid, base: J(c.jid).season.starts }); return 'Zawodnik czeka na swoje szanse. Pamiętaj o nominacjach (PK, FIS Cup albo PŚ).'; } },
        { t: 'Zaproponować zmianę barw narodowych', hint: 'zawodnik przechodzi do innej federacji', fx: (c) => { const j = J(c.jid); j.nation = weakerNation(); j.group = null; pop(-0.5); return `${nm(j)} będzie skakał dla kraju: ${natName(j.nation)}.`; } },
        { t: 'Nie ustępować', odds: (c) => [B(0.35), MEN(J(c.jid))], ok: { hint: 'zaciska zęby (morale −4)', fx: (c) => { morale(J(c.jid), -4); return 'Zawodnik zacisnął zęby i trenuje dalej.'; } }, fail: { hint: 'morale −8, duże ryzyko odejścia po sezonie', fx: (c) => { const j = J(c.jid); morale(j, -8); j.quitRisk = true; return 'Zawodnik wyszedł bez słowa…'; } } },
      ],
    },

    // ===================== WIATR I WARUNKI =====================
    {
      id: 'wind_complaint', cat: 'zawody', w: 6, phase: 'season', cd: 12,
      // nasz mocny zawodnik daleko w PŚ po skoku z wiatrem w plecy
      when: () => { for (const x of prevResults()) { if (x.res.type !== 'ind' || x.ev.level !== 'WC') continue; const r = x.res.ranking.find((r) => r.nat === st().nation && J(r.id) && ovr(J(r.id)) >= 84 && (!r.rank || r.rank > 20) && r.j.some((jj) => jj.w <= -0.6)); if (r) { const w = Math.min(...r.j.map((jj) => jj.w)); return { jid: r.id, ev: SJM.CAL.eventTitle(x.ev), w, rank: r.rank }; } } return null; },
      title: (c) => `${nm(J(c.jid))}: „wiatr mnie zabił”`,
      text: (c) => `W konkursie ${c.ev} ${nm(J(c.jid))} trafił na ${U.fmt1(-c.w).replace('.', ',')} m/s w plecy i skończył ${c.rank ? `na ${c.rank}. miejscu` : 'poza finałową trzydziestką'}. Po zawodach mówił o loterii i niesprawiedliwej rekompensacie. Dziennikarze czekają na stanowisko federacji.`,
      choices: [
        { t: 'Analiza warunków z meteorologiem', cost: () => 8000, pay: 'Analiza warunków wiatrowych', hint: 'start przy wietrze +0,06 m/s (6 tyg.)', fx: () => { mod('wind', 0.06, 6, 'Analiza warunków wiatrowych'); return 'Meteorolog pokazał, w których momentach warto czekać z sygnałem do startu.'; }, odds: () => [B(0.6)], ok: { hint: 'morale +6', fx: (c) => { morale(J(c.jid), 6); return 'Zawodnik odzyskał spokój.'; } }, fail: { hint: 'morale +1', fx: (c) => { morale(J(c.jid), 1); return 'Zawodnik wciąż uważa, że los go skrzywdził.'; } } },
        { t: 'Poprzeć go publicznie i złożyć uwagi do FIS', hint: 'morale +10', fx: (c) => { morale(J(c.jid), 10); return 'FIS odpisała uprzejmie, że rekompensata działa zgodnie z przepisami. Zawodnik docenia wsparcie.'; }, odds: () => [B(0.5), BRD(0.2)], ok: { hint: 'zarząd −1', fx: () => { board(-1); return ''; } }, fail: { hint: 'zarząd −4', fx: () => { board(-4); return 'Zarząd uważa, że ośmieszyliśmy się przed FIS.'; } } },
        { t: 'Wiatr jest dla wszystkich – głowa do góry', hint: 'zarząd +1', fx: () => { board(1); return ''; }, odds: (c) => [B(0.5), MEN(J(c.jid))], ok: { hint: 'morale −1', fx: () => 'Zawodnik przyjął to spokojnie, temat szybko ucichł.' }, fail: { hint: 'morale −7', fx: (c) => { morale(J(c.jid), -7); return 'Zawodnik przyjął to chłodno.'; } } },
      ],
    },
    {
      id: 'round_cancelled', cat: 'zawody', w: 7, phase: 'season', cd: 10,
      // seria odwołana z powodu wiatru, a nasz zawodnik był w czołówce lub tuż za nią
      when: () => { for (const x of prevResults()) { if (x.res.type !== 'ind' || !x.res.note) continue; const r = x.res.ranking.find((r) => r.nat === st().nation && r.rank && r.rank <= 12 && J(r.id)); if (r) return { jid: r.id, rank: r.rank, ev: SJM.CAL.eventTitle(x.ev), note: x.res.note }; } return null; },
      title: (c) => (c.rank <= 3 ? `Podium po skróconym konkursie: ${nm(J(c.jid))}` : `Skrócony konkurs w ${c.ev}`),
      text: (c) => `${c.note} ${nm(J(c.jid))} zajął ${c.rank}. miejsce. ${c.rank <= 3 ? 'Część ekspertów mówi o „podium z loterii”, kibice cieszą się z wyniku.' : 'Sztab uważa, że w drugiej serii stać go było na odrobienie strat.'}`,
      choices: [
        { t: 'Protest do jury', odds: () => [B(0.1), BRD(0.1)], ok: { hint: 'zmiana procedur, zarząd +3', fx: () => { board(3); return 'Jury przyznało, że warunki były na granicy, i FIS zapowiedziała zmianę procedur. Zarząd jest pod wrażeniem.'; } }, fail: { hint: 'zarząd −2', fx: () => { board(-2); return 'Protest odrzucono – decyzja o odwołaniu serii należy do jury.'; } } },
        { t: 'Skupić się na następnych zawodach', hint: 'morale +4 (podium: +8)', fx: (c) => { morale(J(c.jid), c.rank <= 3 ? 8 : 4); return c.rank <= 3 ? 'Punkty to punkty – zawodnik jedzie na kolejne zawody z uśmiechem.' : 'Zawodnik chce udowodnić swoje w pełnym konkursie.'; } },
      ],
    },
    {
      id: 'weather_expert', cat: 'sztab', w: 4, phase: 'season', cd: 40,
      when: () => (staff('coachA') ? {} : null),
      title: () => 'Specjalista od wiatru dla sztabu',
      text: () => `${sName(staff('coachA'))} chce dołączyć do sztabu meteorologa, który na bieżąco analizuje odczyty czujników wiatru. Trener podaje zawodnikowi sygnał do startu, a dobre rozpoznanie podmuchów to kilka punktów w każdym konkursie.`,
      choices: [
        { t: 'Zatrudnić meteorologa do końca sezonu', cost: () => 45000, pay: 'Meteorolog w sztabie', hint: 'start przy wietrze +0,12 m/s (16 tyg.)', fx: () => { mod('wind', 0.12, 16, 'Meteorolog w sztabie'); return 'Meteorolog jeździ z kadrą na każde zawody PŚ. Trenerzy lepiej wyczuwają moment startu.'; } },
        { t: 'Szkolenie dla trenerów', cost: () => 12000, pay: 'Szkolenie z warunków wiatrowych', odds: () => [B(0.55), S('coachA')], ok: { hint: 'start przy wietrze +0,06 m/s (10 tyg.)', fx: () => { mod('wind', 0.06, 10, 'Szkolenie z warunków wiatrowych'); return 'Trenerzy przeszli kurs czytania wiatru i obsługi danych z czujników.'; } }, fail: { hint: 'start przy wietrze +0,02 m/s (10 tyg.)', fx: () => { mod('wind', 0.02, 10, 'Szkolenie z warunków wiatrowych'); return 'Kurs był zbyt teoretyczny.'; } } },
        { t: 'Nie teraz', hint: 'brak efektu', fx: () => 'Sztab radzi sobie po staremu.' },
      ],
    },
    {
      id: 'home_wind_forecast', cat: 'zawody', w: 4, phase: 'season', cd: 20,
      when: () => { const w = upcoming(); if (!w) return null; const e = w.events.find((x) => M.hostNationOf(x.hill) === st().nation && ['WC', 'COC'].includes(x.level)); return e ? { city: W.getHill(e.hill).city, lv: e.level } : null; },
      title: (c) => `Prognoza: silny wiatr w ${c.city}`,
      text: (c) => `Synoptycy zapowiadają porywisty wiatr na weekend ${c.lv === 'WC' ? 'Pucharu Świata' : 'Pucharu Kontynentalnego'} w ${c.city}. Organizator pyta, czy przygotować dodatkowe siatki przeciwwietrzne i rezerwowy termin.`,
      choices: [
        { t: 'Siatki i rezerwowy termin', cost: () => 25000, pay: 'Zabezpieczenie przed wiatrem', odds: () => [B(0.8)], ok: { hint: 'zarząd +1, popularność +0,5', fx: () => { board(1); pop(0.5); return 'Skocznia jest gotowa na trudne warunki. Delegat FIS chwali organizację.'; } }, fail: { hint: 'popularność −0,5', fx: () => { pop(-0.5); return 'Mimo siatek wiatr skrócił zawody.'; } } },
        { t: 'Zaryzykować', odds: () => [B(0.55)], ok: { hint: 'popularność +0,5', fx: () => { pop(0.5); return 'Wiatr okazał się łaskawszy, niż straszyły prognozy.'; } }, fail: { hint: 'popularność −2, −10 tys. € (zwroty biletów)', fx: () => { pop(-2); money(-10000, 'Zwroty biletów'); return 'Wichura skróciła zawody, część kibiców żąda zwrotu biletów.'; } } },
      ],
    },
    {
      id: 'flying_fear', cat: 'zawodnicy', w: 5, phase: 'season', cd: 20,
      when: () => { const w = upcoming(); if (!w || !w.events.some((e) => W.getHill(e.hill).K >= 170)) return null; const j = pick(healthy(my().filter((x) => (x.group === 'A' || x.group === 'B') && age(x) <= 23 && x.attrs.flying < 80 && !SJM.T.has(x, 'flyer')))); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} boi się mamuta`,
      text: (c) => `Przed weekendem lotów ${nm(J(c.jid))} (${age(J(c.jid))} l.) przyznał trenerom, że na skoczni mamuciej czuje się niepewnie. Przy 230 metrach każdy błąd w locie kosztuje dużo.`,
      choices: [
        { t: 'Indywidualne zajęcia z lotów', cost: () => 15000, pay: 'Zajęcia z lotów', odds: (c) => [B(0.55), S('coachA'), MEN(J(c.jid))], ok: { hint: 'loty +2,5, morale +5', fx: (c) => { const j = J(c.jid); attr(j, 'flying', 2.5); morale(j, 5); return 'Analiza wideo i spokojne skoki treningowe zrobiły swoje – zawodnik czuje się pewniej.'; } }, fail: { hint: 'loty +0,8', fx: (c) => { attr(J(c.jid), 'flying', 0.8); return 'Trochę lepiej, ale strach nie minął.'; } } },
        { t: 'Odpuścić mu ten weekend', hint: 'nie wystartuje, morale +4', fx: (c) => { const j = J(c.jid); suspend(j, 1); morale(j, 4); return 'Zawodnik zostaje w kraju i trenuje na normalnej skoczni.'; } },
        { t: 'Nie ma wyjścia – musi skakać', odds: (c) => [B(0.4), MEN(J(c.jid), 0.5), TR(J(c.jid), 'bigstage', 0.1)], ok: { hint: 'przełamanie: loty +3,5, morale +8', fx: (c) => { const j = J(c.jid); attr(j, 'flying', 3.5); morale(j, 8); return 'Po pierwszym skoku za 200 m zawodnik nie może przestać się uśmiechać!'; } }, fail: { hint: 'morale −10, forma −1,5', fx: (c) => { const j = J(c.jid); morale(j, -10); form(j, -1.5); return 'Skoki były asekuracyjne, a zawodnik wrócił przybity.'; } } },
      ],
    },
    {
      id: 'fall_fear', cat: 'zawodnicy', w: 6, phase: 'season', cd: 12,
      // upadek w ostatnim konkursie bez poważnego urazu
      when: () => { for (const x of prevResults()) { const rows = x.res.type === 'ind' ? x.res.ranking : []; for (const r of rows) { if (r.nat !== st().nation || !r.j.some((jj) => jj.f)) continue; const j = J(r.id); if (j && j.injury <= 0) return { jid: j.id, ev: SJM.CAL.eventTitle(x.ev) }; } } return null; },
      title: (c) => `${nm(J(c.jid))} po upadku`,
      text: (c) => `${nm(J(c.jid))} upadł w konkursie ${c.ev}. Lekarze nie stwierdzili urazu, ale zawodnik przyznaje, że w głowie została blokada przy lądowaniu.`,
      choices: [
        { t: 'Sesje z psychologiem sportu', cost: () => 8000, pay: 'Psycholog po upadku', odds: () => [B(0.55), S('psych', 0.5)], ok: { hint: 'morale +6, psychika +1', fx: (c) => { const j = J(c.jid); morale(j, 6); attr(j, 'mental', 1); return 'Rozmowy pomogły – zawodnik znów skacze bez hamulców.'; } }, fail: { hint: 'morale +2', fx: (c) => { morale(J(c.jid), 2); return 'Blokada mija powoli.'; } } },
        { t: 'Tydzień przerwy od startów', hint: 'opuści tydzień, zmęczenie −25', fx: (c) => { const j = J(c.jid); suspend(j, 1); fatigue(j, -25); return ''; }, odds: () => [B(0.6)], ok: { hint: 'morale +3', fx: (c) => { morale(J(c.jid), 3); return 'Zawodnik spokojnie wrócił do skakania na treningach.'; } }, fail: { hint: 'forma −1', fx: (c) => { form(J(c.jid), -1); return 'Przerwa wybiła go z rytmu.'; } } },
        { t: 'Od razu z powrotem na skocznię', odds: (c) => [B(0.5), MEN(J(c.jid), 0.5), MOR(J(c.jid), 0.2)], ok: { hint: 'bez śladu (morale +3)', fx: (c) => { morale(J(c.jid), 3); return '„Najlepiej od razu wsiąść na rower" – i zadziałało.'; } }, fail: { hint: 'lądowanie −1, forma −2', fx: (c) => { const j = J(c.jid); attr(j, 'landing', -1); form(j, -2); return 'Strach został – skoki są krótsze, a lądowania niepewne.'; } } },
      ],
    },
    {
      id: 'team_fourth', cat: 'zawody', w: 6, phase: 'season', cd: 12,
      when: () => { const x = prevResults().find((x) => x.res.type === 'team' && x.res.ranking.some((r) => r.nat === st().nation && r.rank === 4)); if (!x) return null; const r = x.res.ranking; const diff = Math.round((r[2].total - r[3].total) * 10) / 10; return { ev: SJM.CAL.eventTitle(x.ev), diff }; },
      title: () => 'Czwarte miejsce w drużynówce',
      text: (c) => `W konkursie ${c.ev} zabrakło nam ${U.fmt1(c.diff).replace('.', ',')} pkt do podium. Najbardziej bolesne miejsce w sporcie. Zawodnicy są przybici, a media pytają o ustawienie składu.`,
      choices: [
        { t: 'Dodatkowe treningi drużynowe', hint: 'zmęczenie kadry A +6', fx: () => { group('A').forEach((x) => fatigue(x, 6)); return ''; }, odds: () => [B(0.55), S('coachA')], ok: { hint: 'trening +3% (6 tyg.)', fx: () => { mod('train', 0.03, 6, 'Treningi drużynowe po 4. miejscu'); return 'Kadra trenuje w dodatkowych blokach. Następnym razem podium!'; } }, fail: { hint: 'trening +0,5% (6 tyg.)', fx: () => { mod('train', 0.005, 6, 'Treningi drużynowe po 4. miejscu'); return 'Dodatkowe treningi dały niewiele.'; } } },
        { t: 'Wspólna kolacja i podziękowania', cost: () => 4000, pay: 'Kolacja kadry', odds: () => [B(0.7)], ok: { hint: 'morale kadry A +5', fx: () => { group('A').forEach((x) => morale(x, 5)); return 'Atmosfera się poprawiła – zawodnicy wiedzą, że byli blisko.'; } }, fail: { hint: 'morale kadry A +1', fx: () => { group('A').forEach((x) => morale(x, 1)); return 'Kolacja upłynęła w ponurej atmosferze.'; } } },
        { t: 'Publicznie wskazać najsłabsze ogniwo', hint: 'zarząd +1', fx: () => { board(1); return ''; }, odds: () => [B(0.35)], ok: { hint: 'morale kadry A −2', fx: () => { group('A').forEach((x) => morale(x, -2)); return 'Zawodnicy przyjęli konkretną krytykę.'; } }, fail: { hint: 'morale kadry A −6', fx: () => { group('A').forEach((x) => morale(x, -6)); return 'W szatni zrobiło się bardzo chłodno.'; } } },
      ],
    },

    // ===================== MEDIA, KIBICE, ZARZĄD =====================
    {
      id: 'social_media_star', cat: 'media', w: 4, phase: 'any', cd: 30,
      when: () => { const j = pick(my().filter((x) => age(x) <= 22 && (x.group === 'A' || x.group === 'B'))); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} gwiazdą internetu`,
      text: (c) => `Filmy, które ${nm(J(c.jid))} (${age(J(c.jid))} l.) wrzuca z zawodów i treningów, oglądają setki tysięcy ludzi. Marki dopytują o współpracę, a trener narzeka, że telefon jest ważniejszy od rozgrzewki.`,
      choices: [
        { t: 'Szkolenie medialne i jasne zasady', cost: () => 6000, pay: 'Szkolenie medialne', odds: () => [B(0.65)], ok: { hint: 'popularność +2', fx: () => { pop(2); return 'Zawodnik nagrywa dalej, ale nie w czasie treningu. Kibiców przybywa.'; } }, fail: { hint: 'popularność +0,5', fx: () => { pop(0.5); return 'Nowe zasady ograniczyły zasięgi.'; } } },
        { t: 'Niech nagrywa, ile chce', hint: 'popularność +2,5, morale +6', fx: (c) => { pop(2.5); morale(J(c.jid), 6); return 'Zasięgi rosną.'; }, odds: (c) => [B(0.4), MEN(J(c.jid))], ok: { hint: 'forma −0,5', fx: (c) => { form(J(c.jid), -0.5); return 'Skoki też się trzymają.'; } }, fail: { hint: 'forma −2', fx: (c) => { form(J(c.jid), -2); return 'Skoki – niekoniecznie.'; } } },
        { t: 'Zakaz telefonów na zgrupowaniach', hint: 'morale −8', fx: (c) => { morale(J(c.jid), -8); return ''; }, odds: () => [B(0.6), S('coachA', 0.2)], ok: { hint: 'forma +1,5', fx: (c) => { form(J(c.jid), 1.5); return 'Na zgrupowaniu panuje skupienie.'; } }, fail: { hint: 'bez efektu – nagrywa po kryjomu', fx: () => 'Zawodnik nagrywa po kryjomu i jest obrażony.' } },
      ],
    },
    {
      id: 'wrong_anthem', cat: 'kibice', w: 3, phase: 'season', cd: 40,
      // nasze zwycięstwo za granicą
      when: () => { const r = prevResults().find((x) => x.res.ranking[0] && (x.res.ranking[0].nat || '') === st().nation && x.res.type === 'ind' && M.hostNationOf(x.ev.hill) !== st().nation && x.ev.level !== 'NAT'); return r ? { jid: r.res.ranking[0].id, city: W.getHill(r.ev.hill).city } : null; },
      title: () => 'Pomylony hymn na dekoracji',
      text: (c) => `Podczas dekoracji w ${c.city} organizatorzy puścili zły hymn. ${nm(J(c.jid))} zaśpiewał nasz hymn a cappella, a nagranie obiegło internet.`,
      auto: (c) => { pop(1.5); morale(J(c.jid), 4); return 'Organizator przeprosił, a kibice pokochali zawodnika jeszcze bardziej.'; },
    },
    {
      id: 'fan_trip', cat: 'kibice', w: 3, phase: 'season', cd: 30,
      when: () => (P().popularity >= 40 ? {} : null),
      title: () => 'Wyjazd kibiców na zawody',
      text: () => 'Stowarzyszenie kibiców organizuje autokary na najbliższy weekend Pucharu Świata. Prosi federację o dofinansowanie biletów dla dzieci z klubów.',
      choices: [
        { t: 'Dofinansować', cost: () => 10000, pay: 'Dofinansowanie wyjazdu kibiców', hint: 'popularność +1,5', fx: () => { pop(1.5); return ''; }, odds: () => [B(0.6)], ok: { hint: 'morale kadry A +3', fx: () => { group('A').forEach((x) => morale(x, 3)); return 'Nasze flagi zapełniły pół trybuny. Zawodnicy czuli się jak u siebie.'; } }, fail: { hint: 'bez wpływu na kadrę', fx: () => 'Kibice dojechali, ale pogoda nie dopisała.' } },
        { t: 'Gadżety, ale bez pieniędzy', odds: () => [B(0.5)], ok: { hint: 'popularność +0,5', fx: () => { pop(0.5); return 'Kibice dostali czapki i szaliki kadry.'; } }, fail: { hint: 'popularność −0,5', fx: () => { pop(-0.5); return 'Kibice liczyli na więcej.'; } } },
      ],
    },
    {
      id: 'fis_committee', cat: 'zarząd', w: 2, phase: 'summer', cd: 60,
      when: () => ({}),
      title: () => 'Miejsce w komitecie skoków FIS',
      text: () => 'Zwolniło się miejsce w komitecie skoków narciarskich FIS. Federacja może zgłosić kandydata, ale kampania wśród innych federacji kosztuje.',
      choices: [
        { t: 'Zgłosić kandydata i prowadzić kampanię', cost: () => 30000, pay: 'Kampania do komitetu FIS', odds: () => [B(0.5), BRD(0.3), POP(0.2)], ok: { hint: 'zarząd +4, ryzyko DSQ −25% (40 tyg.)', fx: () => { board(4); mod('dsq', -0.25, 40, 'Nasz człowiek w komitecie FIS'); return 'Nasz kandydat wszedł do komitetu. Znamy zmiany w przepisach sprzętowych z wyprzedzeniem.'; } }, fail: { hint: 'zarząd −1', fx: () => { board(-1); return 'Przegraliśmy głosowanie o kilka głosów.'; } } },
        { t: 'Poprzeć kandydata innego kraju', odds: () => [B(0.6)], ok: { hint: 'zarząd +1, ryzyko DSQ −10% (20 tyg.)', fx: () => { board(1); mod('dsq', -0.1, 20, 'Sojusznik w komitecie FIS'); return 'Nasz sojusznik wszedł do komitetu i pamięta o poparciu.'; } }, fail: { hint: 'brak efektu', fx: () => 'Poparty kandydat przegrał.' } },
      ],
    },

    // ===================== ZDROWIE, SPRZĘT, SZTAB, TRENING =====================
    {
      id: 'dietitian', cat: 'zdrowie', w: 3, phase: 'any', cd: 40,
      when: () => ({}),
      title: () => 'Dietetyk sportowy',
      text: () => 'Dietetyk z klubu piłkarskiej ekstraklasy proponuje kadrze plan żywieniowy: bezpieczna waga, więcej energii na treningach, mniej urazów przeciążeniowych.',
      choices: [
        { t: 'Zatrudnić na pół roku', cost: () => 35000, pay: 'Dietetyk sportowy', odds: () => [B(0.7)], ok: { hint: 'ryzyko kontuzji −15%, trening +2% (20 tyg.)', fx: () => { mod('injury', -0.15, 20, 'Plan żywieniowy'); mod('train', 0.02, 20, 'Plan żywieniowy'); return 'Zawodnicy jedzą mądrzej i mają więcej siły na treningach.'; } }, fail: { hint: 'ryzyko kontuzji −8% (20 tyg.)', fx: () => { mod('injury', -0.08, 20, 'Plan żywieniowy'); return 'Zawodnicy niechętnie trzymają się diety.'; } } },
        { t: 'Jednorazowe konsultacje', cost: () => 6000, pay: 'Konsultacje dietetyczne', hint: 'ryzyko kontuzji −5% (8 tyg.)', fx: () => { mod('injury', -0.05, 8, 'Konsultacje dietetyczne'); return 'Każdy zawodnik dostał indywidualne zalecenia.'; } },
        { t: 'Nie potrzebujemy', hint: 'brak efektu', fx: () => 'Zostajemy przy stołówce hotelowej.' },
      ],
    },
    {
      id: 'stolen_skis', cat: 'sprzęt', w: 3, phase: 'season', cd: 40,
      when: () => (group('A').length ? {} : null),
      title: () => 'Kradzież nart z busa',
      text: () => 'W nocy przed wyjazdem ktoś włamał się do busa serwisowego. Zniknęły narty i kombinezony części kadry A.',
      choices: [
        { t: 'Ekspresowy zakup nowego sprzętu', cost: () => 45000, pay: 'Nowy sprzęt po kradzieży', hint: 'sprzęt bez strat', fx: () => 'Serwismeni pracowali całą noc – wszyscy wystartują na nowym sprzęcie.' },
        { t: 'Skakać na zapasowym sprzęcie', odds: () => [B(0.35), S('tech', 0.4)], ok: { hint: 'sprzęt −0,2 (4 tyg.)', fx: () => { mod('equip', -0.2, 4, 'Zapasowy sprzęt po kradzieży'); return 'Serwismeni wycisnęli z zapasowych nart, ile się dało.'; } }, fail: { hint: 'sprzęt −0,6 (5 tyg.)', fx: () => { mod('equip', -0.6, 5, 'Zapasowy sprzęt po kradzieży'); return 'Zapasowe narty są starsze i wolniejsze na progu.'; } } },
      ],
    },
    {
      id: 'mental_coach', cat: 'sztab', w: 3, phase: 'any', cd: 40,
      when: () => (group('A').length >= 3 ? {} : null),
      title: () => 'Psycholog sportu dla kadry A',
      text: () => 'Znany psycholog, który pracował z medalistami olimpijskimi, proponuje cykl warsztatów z koncentracji i radzenia sobie z presją.',
      choices: [
        { t: 'Warsztaty dla całej kadry A', cost: () => 40000, pay: 'Warsztaty z psychologiem', odds: () => [B(0.6), S('psych', 0.2)], ok: { hint: 'psychika kadry A +1,5, morale +3', fx: () => { group('A').forEach((x) => { attr(x, 'mental', 1.5); morale(x, 3); }); return 'Zawodnicy uczą się rutyn przed skokiem i oddychania na belce.'; } }, fail: { hint: 'psychika kadry A +0,5', fx: () => { group('A').forEach((x) => attr(x, 'mental', 0.5)); return 'Część zawodników nie przekonała się do metod psychologa.'; } } },
        { t: 'Tylko dla najmłodszych w kadrze', cost: () => 15000, pay: 'Warsztaty z psychologiem (młodzi)', odds: () => [B(0.65), S('psych', 0.2)], ok: { hint: 'psychika młodych +2', fx: () => { my().filter((x) => (x.group === 'A' || x.group === 'B') && age(x) <= 22).forEach((x) => attr(x, 'mental', 2)); return 'Młodzi zawodnicy są wyraźnie spokojniejsi na zawodach.'; } }, fail: { hint: 'psychika młodych +0,5', fx: () => { my().filter((x) => (x.group === 'A' || x.group === 'B') && age(x) <= 22).forEach((x) => attr(x, 'mental', 0.5)); return 'Młodzi traktowali warsztaty jak wagary.'; } } },
        { t: 'Odmówić', hint: 'brak efektu', fx: () => 'Psycholog trafi do innej federacji.' },
      ],
    },
    {
      id: 'foreign_team_camp', cat: 'trening', w: 3, phase: 'summer', cd: 50,
      when: () => (bigHills().length ? { nat: strongerNation() } : null),
      title: (c) => `Kadra ${natName(c.nat)} chce trenować u nas`,
      text: (c) => `Reprezentacja (${natName(c.nat)}) szuka igelitu na letnie zgrupowanie i pyta o nasze skocznie. Zapłaci za wynajem, ale nasi zawodnicy będą mieli mniej czasu na skoczni.`,
      choices: [
        { t: 'Wynająć i trenować razem', hint: '+25 tys. €', fx: () => { money(25000, 'Wynajem skoczni zagranicznej kadrze'); return ''; }, odds: () => [B(0.5), S('coachA')], ok: { hint: 'trening +2% (6 tyg.)', fx: () => { mod('train', 0.02, 6, 'Wspólne treningi z czołową kadrą'); return 'Nasi zawodnicy podpatrują technikę rywali.'; } }, fail: { hint: 'trening −1% (4 tyg.) – to goście podpatrzyli nas', fx: () => { mod('train', -0.01, 4, 'Skocznia zajęta przez gości'); return 'To raczej goście podpatrzyli nasze metody.'; } } },
        { t: 'Wynająć w wolnych godzinach', hint: '+40 tys. €, trening −2% (4 tyg.)', fx: () => { money(40000, 'Wynajem skoczni zagranicznej kadrze'); mod('train', -0.02, 4, 'Skocznia zajęta przez gości'); return 'Budżet się cieszy, nasi trenują w gorszych godzinach.'; } },
        { t: 'Odmówić', hint: 'brak efektu', fx: () => 'Skocznie zostają do naszej dyspozycji.' },
      ],
    },

    // ===================== NOWE WYDARZENIA (z szansami) =====================
    {
      id: 'foreign_coach_consult', cat: 'sztab', w: 3, phase: 'any', cd: 50,
      when: () => (staff('coachA') ? { nat: strongerNation() } : null),
      title: () => 'Słynny trener oferuje konsultacje',
      text: (c) => `Były wieloletni trener kadry (${natName(c.nat)}) proponuje 10-tygodniowe konsultacje dla naszego sztabu. ${sName(staff('coachA'))} nie jest zachwycony, że ktoś będzie mu „zaglądał przez ramię".`,
      choices: [
        { t: 'Zatrudnić konsultanta na 10 tygodni', cost: () => 50000, pay: 'Konsultacje zagranicznego trenera', odds: () => [B(0.5), S('coachA', 0.3)], ok: { hint: 'trening +6% (10 tyg.)', fx: () => { mod('train', 0.06, 10, 'Konsultacje zagranicznego trenera'); return 'Trenerzy świetnie się dogadali – plan treningowy zyskał nowe bodźce.'; } }, fail: { hint: 'konflikt w sztabie: trening −2% (6 tyg.)', fx: () => { mod('train', -0.02, 6, 'Konflikt z konsultantem'); return 'Trener główny i konsultant nie znaleźli wspólnego języka.'; } } },
        { t: 'Zaprosić tylko na jednodniowe seminarium', cost: () => 8000, pay: 'Seminarium trenerskie', odds: () => [B(0.5)], ok: { hint: 'trening +2% (6 tyg.)', fx: () => { mod('train', 0.02, 6, 'Seminarium trenerskie'); return 'Kilka cennych wskazówek trafiło do planu treningowego.'; } }, fail: { hint: 'bez efektu', fx: () => 'Seminarium było ciekawe, ale niewiele z niego wynikło.' } },
        { t: 'Podziękować', hint: 'brak efektu', fx: () => 'Sztab pracuje po swojemu.' },
      ],
    },
    {
      id: 'homesick', cat: 'zawodnicy', w: 4, phase: 'season', cd: 25,
      when: () => { const j = pick(healthy(my().filter((x) => age(x) <= 20 && (x.group === 'A' || x.group === 'B')))); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} tęskni za domem`,
      text: (c) => `${nm(J(c.jid))} (${age(J(c.jid))} l.) od tygodni jest w rozjazdach. Trenerzy widzą, że chłopak jest przygaszony i coraz gorzej śpi.`,
      choices: [
        { t: 'Odesłać go na tydzień do domu', hint: 'opuści tydzień, morale +10', fx: (c) => { const j = J(c.jid); suspend(j, 1); morale(j, 10); return ''; }, odds: () => [B(0.6)], ok: { hint: 'forma +1', fx: (c) => { form(J(c.jid), 1); return 'Wrócił naładowany energią.'; } }, fail: { hint: 'forma −1', fx: (c) => { form(J(c.jid), -1); return 'Tydzień w domu wybił go z rytmu startowego.'; } } },
        { t: 'Zaprosić rodzinę na najbliższe zawody', cost: () => 6000, pay: 'Przyjazd rodziny zawodnika', odds: (c) => [B(0.6), MOR(J(c.jid))], ok: { hint: 'morale +12', fx: (c) => { morale(J(c.jid), 12); return 'Obecność rodziny na trybunach zdziałała cuda.'; } }, fail: { hint: 'morale +3 – raczej go rozprasza', fx: (c) => { morale(J(c.jid), 3); return 'Zamiast skupić się na skokach, myślał o rodzinie na trybunach.'; } } },
        { t: 'Poprosić doświadczonego kolegę o opiekę', odds: (c) => [B(0.4), IF(group('A').some((x) => age(x) >= 30 && x.id !== c.jid), 'Weteran w kadrze A', 0.15), S('psych', 0.2)], ok: { hint: 'morale +8, psychika +0,5', fx: (c) => { morale(J(c.jid), 8); attr(J(c.jid), 'mental', 0.5); return 'Starszy kolega wziął go pod skrzydła.'; } }, fail: { hint: 'morale −4', fx: (c) => { morale(J(c.jid), -4); return 'Nie zaiskrzyło – junior czuje się jeszcze bardziej samotny.'; } } },
      ],
    },
    {
      id: 'binding_trick', cat: 'sprzęt', w: 4, phase: 'season', cd: 40,
      when: () => (staff('tech') ? { nat: strongerNation() } : null),
      title: () => 'Tajemnica wiązań rywali',
      text: (c) => `${sName(staff('tech'))} rozpracował, jak kadra (${natName(c.nat)}) ustawia wiązania – to daje im lepszy kąt nart w locie. Rozwiązanie jest na granicy przepisów.`,
      choices: [
        { t: 'Skopiować rozwiązanie', odds: () => [B(0.5), S('tech', 0.4)], ok: { hint: 'sprzęt +0,4 (10 tyg.)', fx: () => { mod('equip', 0.4, 10, 'Nowe ustawienie wiązań'); return 'Nasze narty niosą wyraźnie lepiej.'; } }, fail: { hint: 'ryzyko DSQ +100% (4 tyg.), zarząd −2', fx: () => { mod('dsq', 1.0, 4, 'Wiązania pod lupą FIS'); board(-2); return 'Kontrolerzy FIS szybko zauważyli zmiany w wiązaniach.'; } } },
        { t: 'Zapytać FIS o interpretację', odds: () => [B(0.45), BRD(0.2)], ok: { hint: 'FIS dopuszcza: sprzęt +0,3 (10 tyg.)', fx: () => { mod('equip', 0.3, 10, 'Nowe ustawienie wiązań'); return 'FIS potwierdził, że rozwiązanie jest legalne – wdrażamy je bez ryzyka.'; } }, fail: { hint: 'FIS zakazuje – bez efektu', fx: () => 'FIS uznał rozwiązanie za niezgodne z duchem przepisów.' } },
        { t: 'Zgłosić rywali do FIS', odds: () => [B(0.35), BRD(0.2)], ok: { hint: 'zarząd +2, popularność +1', fx: () => { board(2); pop(1); return 'FIS nakazał rywalom zmianę ustawień. Media chwalą naszą czujność.'; } }, fail: { hint: 'zarząd −1, popularność −1', fx: () => { board(-1); pop(-1); return 'FIS nie dopatrzył się naruszeń, a my wyszliśmy na donosicieli.'; } } },
      ],
    },
    {
      id: 'glacier_camp', cat: 'trening', w: 3, phase: 'summer', cd: 30,
      when: () => (group('A').length ? {} : null),
      title: () => 'Zgrupowanie na lodowcu',
      text: () => 'Trener proponuje jesienne zgrupowanie na lodowcu: pierwsze skoki na śniegu przed sezonem i trening odbicia w zimowych warunkach.',
      choices: [
        { t: 'Jedziemy na lodowiec', cost: () => 40000, pay: 'Zgrupowanie na lodowcu', hint: 'zmęczenie kadry A +5', fx: () => { group('A').forEach((x) => fatigue(x, 5)); return ''; }, odds: () => [B(0.55), S('coachA')], ok: { hint: 'wybicie kadry A +0,8', fx: () => { group('A').forEach((x) => attr(x, 'takeoff', 0.8)); return 'Zawodnicy szybko złapali czucie śniegu.'; } }, fail: { hint: 'wybicie kadry A +0,2', fx: () => { group('A').forEach((x) => attr(x, 'takeoff', 0.2)); return 'Pogoda nie dopisała – połowa treningów odwołana.'; } } },
        { t: 'Zostać na igelicie', hint: 'brak efektu', fx: () => 'Przygotowania toczą się w kraju.' },
      ],
    },
    {
      id: 'hidden_pain', cat: 'zdrowie', w: 4, phase: 'season', cd: 25,
      when: () => { const w = upcoming(); if (!w || !w.events.some((e) => ['WC', 'WCH', 'OWG', 'SFWC'].includes(e.level))) return null; const j = pick(healthy(group('A'))); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} ukrywał ból kolana`,
      text: (c) => `Fizjoterapeuta odkrył, że ${nm(J(c.jid))} od kilku dni skacze z bólem kolana i nikomu nic nie mówił. Przed nami ważne zawody.`,
      choices: [
        { t: 'Rezonans i tydzień przerwy', cost: () => 5000, pay: 'Badania diagnostyczne', hint: 'opuści tydzień', fx: (c) => { suspend(J(c.jid), 1); return ''; }, odds: () => [B(0.75), S('physio')], ok: { hint: 'nic poważnego, zmęczenie −20', fx: (c) => { fatigue(J(c.jid), -20); return 'Badanie wykazało tylko przeciążenie – zawodnik wypoczęty wraca do startów.'; } }, fail: { hint: 'drobny uraz: 3 tyg. przerwy', fx: (c) => { injure(J(c.jid), 3); return 'Rezonans pokazał naderwanie – dobrze, że wykryte wcześnie.'; } } },
        { t: 'Leki przeciwbólowe i start', odds: (c) => [B(0.55), S('physio', 0.3), F('Zmęczenie zawodnika', -(J(c.jid).fatigue) / 400)], ok: { hint: 'skacze bez problemów', fx: () => 'Ból ustąpił – zawodnik wystartował normalnie.' }, fail: { hint: 'poważny uraz (4–8 tyg.)', fx: (c) => { injure(J(c.jid), U.randInt(4, 8)); morale(J(c.jid), -6); return 'Kolano nie wytrzymało obciążeń – czeka nas dłuższa przerwa.'; } } },
        { t: 'Start, ale bez oficjalnych treningów', hint: 'zmęczenie −10', fx: (c) => { fatigue(J(c.jid), -10); return ''; }, odds: () => [B(0.65), S('physio', 0.2)], ok: { hint: 'kolano wytrzymuje', fx: () => 'Oszczędzanie kolana zdało egzamin.' }, fail: { hint: 'uraz 2 tyg., forma −1', fx: (c) => { injure(J(c.jid), 2); form(J(c.jid), -1); return 'Kolano odezwało się w konkursie.'; } } },
      ],
    },
    {
      id: 'club_release', cat: 'młodzież', w: 3, phase: 'any', cd: 30,
      when: () => { const j = pick(group('J').filter((x) => x.pot >= 70)); return j ? { jid: j.id } : null; },
      title: (c) => `Klub nie puszcza ${nm(J(c.jid))} na zgrupowanie`,
      text: (c) => `Macierzysty klub ${nm(J(c.jid))} nie chce zwolnić zawodnika na zgrupowanie kadry juniorów – twierdzi, że stracą go na lokalne zawody i że federacja nic klubowi nie daje.`,
      choices: [
        { t: 'Zapłacić klubowi ekwiwalent', cost: () => 10000, pay: 'Ekwiwalent dla klubu', odds: () => [B(0.85)], ok: { hint: 'jedzie na zgrupowanie: cechy +0,5', fx: (c) => { attrsAll(J(c.jid), 0.5); return 'Junior pojechał na zgrupowanie i zrobił postępy.'; } }, fail: { hint: 'klub i tak go zatrzymuje', fx: () => 'Prezes klubu wziął pieniądze na sprzęt, ale zawodnika i tak nie puścił.' } },
        { t: 'Nacisk przez zarząd federacji', odds: () => [B(0.45), BRD(0.3)], ok: { hint: 'jedzie na zgrupowanie: cechy +0,5', fx: (c) => { attrsAll(J(c.jid), 0.5); return 'Klub ugiął się pod presją.'; } }, fail: { hint: 'zarząd −2, morale juniora −5', fx: (c) => { board(-2); morale(J(c.jid), -5); return 'Konflikt z klubem trafił do mediów, a junior jest między młotem a kowadłem.'; } } },
        { t: 'Odpuścić tym razem', hint: 'morale juniora −3', fx: (c) => { morale(J(c.jid), -3); return 'Junior zostaje w klubie.'; } },
      ],
    },
    {
      id: 'legend_criticism', cat: 'media', w: 4, phase: 'season', cd: 40,
      when: () => (hasPts() && P().expectation ? { rank: myRank(), target: P().expectation.nc } : null),
      title: () => 'Legenda krytykuje federację w telewizji',
      text: (c) => `Były mistrz, dziś ekspert telewizyjny, w studiu ostro skrytykował pracę federacji i sztabu. Jesteśmy na ${c.rank}. miejscu w Pucharze Narodów (cel: ${c.target}.).`,
      choices: [
        { t: 'Odpowiedzieć na wizji', odds: (c) => [B(0.4), POP(0.3), IF(c.rank <= c.target, 'Wyniki zgodne z celem', 0.2), IF(c.rank > c.target + 1, 'Wyniki poniżej celu', -0.15)], ok: { hint: 'popularność +2, zarząd +1', fx: () => { pop(2); board(1); return 'Rzeczowa odpowiedź zrobiła dobre wrażenie na widzach.'; } }, fail: { hint: 'popularność −2', fx: () => { pop(-2); return 'Spór w studiu wypadł fatalnie – legenda miała lepsze riposty.'; } } },
        { t: 'Zaprosić go na zgrupowanie kadry', odds: () => [B(0.55)], ok: { hint: 'popularność +1, psychika kadry A +0,5', fx: () => { pop(1); group('A').forEach((x) => attr(x, 'mental', 0.5)); return 'Legenda zmieniła zdanie i udzieliła zawodnikom kilku rad.'; } }, fail: { hint: 'zarząd −2', fx: () => { board(-2); return 'Krytykuje dalej – teraz z „wiedzą od środka".'; } } },
        { t: 'Nie komentować', odds: () => [B(0.5)], ok: { hint: 'temat ucicha', fx: () => 'Po tygodniu nikt już o tym nie pamięta.' }, fail: { hint: 'zarząd −2', fx: () => { board(-2); return 'Milczenie federacji uznano za przyznanie się do błędów.'; } } },
      ],
    },
    {
      id: 'lottery_grant', cat: 'finanse', w: 3, phase: 'summer', cd: 50,
      when: () => ({ big: Math.round((100000 + P().grant * 0.03) / 10000) * 10000 }),
      title: () => 'Nabór wniosków z funduszu loterii',
      text: (c) => `Fundusz rozwoju sportu (z dopłat do gier liczbowych) ogłosił nabór wniosków. Najlepsze projekty dostaną nawet ${k(c.big)}.`,
      choices: [
        { t: 'Zlecić wniosek profesjonalnej firmie', cost: () => 8000, pay: 'Przygotowanie wniosku grantowego', odds: () => [B(0.45), BRD(0.2), POP(0.2)], ok: { hint: 'pełna kwota grantu', fx: (c) => { money(c.big, 'Grant z funduszu loterii'); return `Wniosek przyznany: ${k(c.big)}!`; } }, fail: { hint: 'odrzucony', fx: () => 'Wniosek przepadł w ocenie merytorycznej.' } },
        { t: 'Napisać wniosek własnymi siłami', odds: () => [B(0.2), POP(0.2)], ok: { hint: 'połowa kwoty grantu', fx: (c) => { money(Math.round(c.big / 2), 'Grant z funduszu loterii'); return `Udało się – ${k(Math.round(c.big / 2))} dla federacji.`; } }, fail: { hint: 'odrzucony', fx: () => 'Wniosek odrzucono z przyczyn formalnych.' } },
        { t: 'Nie składać wniosku', hint: 'brak efektu', fx: () => 'Pieniądze trafią do innych dyscyplin.' },
      ],
    },
    {
      id: 'helmet_cams', cat: 'media', w: 3, phase: 'season', cd: 40,
      when: () => (group('A').length >= 3 ? {} : null),
      title: () => 'Kamery na kaskach',
      text: () => 'Telewizja chce montować kamery na kaskach naszych zawodników – widzowie zobaczą skok oczami skoczka. Część zawodników mówi, że kamera ich rozprasza.',
      choices: [
        { t: 'Zgodzić się na zawody i treningi', hint: '+30 tys. €, popularność +1,5', fx: () => { money(30000, 'Kamery na kaskach'); pop(1.5); return 'Nagrania z kasków biją rekordy popularności.'; }, odds: () => [B(0.5), S('psych', 0.3)], ok: { hint: 'zawodnicy się przyzwyczajają', fx: () => '' }, fail: { hint: 'forma kadry A −0,8', fx: () => { group('A').forEach((x) => form(x, -0.8)); return 'Kamery wyraźnie rozpraszają część zawodników.'; } } },
        { t: 'Tylko na treningach', hint: '+10 tys. €', fx: () => { money(10000, 'Kamery na kaskach (treningi)'); return ''; }, odds: () => [B(0.55)], ok: { hint: 'popularność +0,5', fx: () => { pop(0.5); return 'Materiały z treningów spodobały się widzom.'; } }, fail: { hint: 'bez efektu', fx: () => 'Telewizja wyemitowała tylko kilka krótkich ujęć.' } },
        { t: 'Odmówić', hint: 'brak efektu', fx: () => 'Kaski zostają bez kamer.' },
      ],
    },
    {
      id: 'summer_fanzone', cat: 'kibice', w: 3, phase: 'summer', cd: 40,
      when: () => { const h = pick(bigHills()); return h ? { hid: h.id } : null; },
      title: (c) => `Letnie święto skoków w ${hill(c.hid).city}`,
      text: (c) => `Miasto ${hill(c.hid).city} proponuje letnią imprezę na skoczni ${hill(c.hid).name}: pokazowe skoki kadry, strefa kibica, koncert.`,
      choices: [
        { t: 'Duża impreza z koncertem', cost: () => 40000, pay: 'Letnie święto skoków', odds: () => [B(0.5), POP(0.4)], ok: { hint: '+70 tys. € z biletów, popularność +2', fx: () => { money(70000, 'Bilety – letnie święto skoków'); pop(2); return 'Komplet publiczności i świetna atmosfera!'; } }, fail: { hint: '+15 tys. €, popularność +0,5', fx: () => { money(15000, 'Bilety – letnie święto skoków'); pop(0.5); return 'Ulewny deszcz przegonił część kibiców.'; } } },
        { t: 'Skromny piknik rodzinny', cost: () => 8000, pay: 'Piknik na skoczni', odds: () => [B(0.6)], ok: { hint: 'popularność +1', fx: () => { pop(1); return 'Rodziny z dziećmi bawiły się świetnie.'; } }, fail: { hint: 'bez efektu', fx: () => 'Piknik przeszedł bez echa.' } },
        { t: 'Nie organizować', hint: 'brak efektu', fx: () => 'Skocznia ma spokojne lato.' },
      ],
    },
    {
      id: 'coach_intern', cat: 'sztab', w: 3, phase: 'any', cd: 50,
      when: () => (staff('coachA') ? {} : null),
      title: () => 'Młody trener prosi o staż',
      text: () => 'Ambitny absolwent AWF z certyfikatem trenerskim chce odbyć bezpłatny staż w sztabie kadry A. Ma ciekawe pomysły, ale zero doświadczenia.',
      choices: [
        { t: 'Przyjąć na staż', odds: () => [B(0.45), S('coachA', 0.3)], ok: { hint: 'trening +1% (20 tyg.), nowy trener na rynku po sezonie', fx: () => { mod('train', 0.01, 20, 'Stażysta w sztabie'); const x = W.genStaff(pick(['coachB', 'coachJ']), U.randInt(58, 72), st().nation, 4); x.age = U.randInt(25, 29); x.salary = Math.round(x.salary * 0.7 / 1000) * 1000; st().staffMarket.unshift(x); return `${sName(x)} świetnie się sprawdził – po sezonie możesz go zatrudnić (rynek sztabu).`; } }, fail: { hint: 'trening −1% (6 tyg.)', fx: () => { mod('train', -0.01, 6, 'Chaos w sztabie'); return 'Stażysta więcej przeszkadzał, niż pomagał.'; } } },
        { t: 'Odmówić', hint: 'brak efektu', fx: () => 'Sztab pracuje w dotychczasowym składzie.' },
      ],
    },
    {
      id: 'suit_rule_change', cat: 'przepisy', w: 4, phase: 'summer', cd: 40,
      when: () => ({}),
      title: () => 'FIS zmienia przepisy o kombinezonach',
      text: () => 'Od nowego sezonu kombinezony mają być bardziej dopasowane, zmieniają się też tolerancje pomiaru. Producenci materiałów dopiero dostosowują ofertę.',
      choices: [
        { t: 'Szyć nowe kombinezony od razu', cost: () => 40000, pay: 'Kombinezony wg nowych przepisów', odds: () => [B(0.55), S('tech', 0.4)], ok: { hint: 'sprzęt +0,3 (15 tyg.) – jesteśmy przed rywalami', fx: () => { mod('equip', 0.3, 15, 'Szybka adaptacja do przepisów'); return 'Wyprzedziliśmy rywali – nasze kombinezony są gotowe i świetnie dopasowane.'; } }, fail: { hint: 'bez przewagi', fx: () => 'Interpretacja FIS się zmieniła – część pracy trzeba było powtórzyć.' } },
        { t: 'Poczekać na interpretacje FIS', odds: () => [B(0.45), S('tech', 0.3)], ok: { hint: 'bez strat', fx: () => 'Zdążyliśmy przygotować sprzęt na czas.' }, fail: { hint: 'sprzęt −0,4 (10 tyg.)', fx: () => { mod('equip', -0.4, 10, 'Spóźniona adaptacja do przepisów'); return 'Na starcie sezonu nasze kombinezony odstają od konkurencji.'; } } },
      ],
    },
    {
      id: 'sponsor_shoot', cat: 'sponsorzy', w: 3, phase: 'season', cd: 30,
      when: () => { const w = upcoming(); return w && w.events.some((e) => e.level === 'WC') && group('A').length ? {} : null; },
      title: () => 'Sesja zdjęciowa dla sponsora',
      text: () => 'Sponsor generalny chce zrobić sesję zdjęciową z kadrą A – akurat w dniu przed konkursem Pucharu Świata.',
      choices: [
        { t: 'Zgodzić się', hint: '+15 tys. €, zmęczenie kadry A +5', fx: () => { money(15000, 'Sesja zdjęciowa dla sponsora'); group('A').forEach((x) => fatigue(x, 5)); return ''; }, odds: () => [B(0.55)], ok: { hint: 'bez wpływu na formę', fx: () => 'Sesja poszła sprawnie.' }, fail: { hint: 'forma kadry A −0,6', fx: () => { group('A').forEach((x) => form(x, -0.6)); return 'Sesja przeciągnęła się do wieczora.'; } } },
        { t: 'Przełożyć na tydzień bez zawodów', odds: () => [B(0.5), POP(0.3)], ok: { hint: '+10 tys. €', fx: () => { money(10000, 'Sesja zdjęciowa dla sponsora'); return 'Sponsor zgodził się na nowy termin.'; } }, fail: { hint: 'sponsorzy −4% (8 tyg.)', fx: () => { mod('sponsor', -0.04, 8, 'Niezadowolony sponsor'); return 'Sponsor jest niezadowolony z przełożenia.'; } } },
        { t: 'Odmówić', hint: 'sponsorzy −3% (8 tyg.)', fx: () => { mod('sponsor', -0.03, 8, 'Niezadowolony sponsor'); return 'Kadra skupia się na zawodach.'; } },
      ],
    },
    {
      id: 'star_skip_trip', cat: 'zawodnicy', w: 4, phase: 'season', cd: 30,
      when: () => { const w = upcoming(); if (!w) return null; const e = w.events.find((x) => x.level === 'WC' && ['JPN', 'USA', 'CAN', 'CHN', 'KOR', 'KAZ'].includes(W.getHill(x.hill).nation || '')); if (!e) return null; const j = pick(healthy(group('A').filter((x) => ovr(x) >= 82))); return j ? { jid: j.id, city: W.getHill(e.hill).city } : null; },
      title: (c) => `${nm(J(c.jid))} nie chce lecieć do ${c.city}`,
      text: (c) => `${nm(J(c.jid))} prosi o pominięcie wyjazdu do ${c.city}. Chce odpocząć i potrenować w kraju przed kolejnymi zawodami w Europie.`,
      choices: [
        { t: 'Zgodzić się', hint: 'opuści ten tydzień, zmęczenie −30', fx: (c) => { const j = J(c.jid); suspend(j, 1); fatigue(j, -30); return ''; }, odds: () => [B(0.6), S('coachB', 0.2)], ok: { hint: 'forma +1,5', fx: (c) => { form(J(c.jid), 1.5); return 'Spokojny tydzień treningów w kraju zrobił swoje.'; } }, fail: { hint: 'forma −0,5', fx: (c) => { form(J(c.jid), -0.5); return 'Przerwa w startach wybiła go z rytmu.'; } } },
        { t: 'Musi lecieć z kadrą', odds: (c) => [B(0.45), MEN(J(c.jid))], ok: { hint: 'morale −2', fx: (c) => { morale(J(c.jid), -2); return 'Zawodnik poleciał bez większego marudzenia.'; } }, fail: { hint: 'morale −8, zmęczenie +10', fx: (c) => { morale(J(c.jid), -8); fatigue(J(c.jid), 10); return 'Zawodnik poleciał niechętnie i bardzo źle zniósł zmianę czasu.'; } } },
      ],
    },
    {
      id: 'cryo_chamber', cat: 'zdrowie', w: 3, phase: 'any', cd: 50,
      when: () => ({}),
      title: () => 'Kriokomora dla kadry',
      text: () => 'Fizjoterapeuci przekonują, że kriokomora przyspieszy regenerację po treningach i ograniczy urazy przeciążeniowe.',
      choices: [
        { t: 'Kupić własną kriokomorę', cost: () => 70000, pay: 'Zakup kriokomory', odds: () => [B(0.7), S('physio', 0.3)], ok: { hint: 'ryzyko kontuzji −15% (40 tyg.)', fx: () => { mod('injury', -0.15, 40, 'Kriokomora'); return 'Zawodnicy regenerują się wyraźnie szybciej.'; } }, fail: { hint: 'ryzyko kontuzji −5% (40 tyg.)', fx: () => { mod('injury', -0.05, 40, 'Kriokomora'); return 'Efekty są, ale mniejsze, niż obiecywano.'; } } },
        { t: 'Wynająć na sezon', cost: () => 20000, pay: 'Wynajem kriokomory', odds: () => [B(0.6)], ok: { hint: 'ryzyko kontuzji −6% (15 tyg.), zmęczenie kadry A −10', fx: () => { mod('injury', -0.06, 15, 'Kriokomora (wynajem)'); group('A').forEach((x) => fatigue(x, -10)); return 'Regularne sesje pomagają zawodnikom.'; } }, fail: { hint: 'ryzyko kontuzji −3% (15 tyg.)', fx: () => { mod('injury', -0.03, 15, 'Kriokomora (wynajem)'); return 'Ośrodek jest daleko, zawodnicy rzadko z niego korzystają.'; } } },
        { t: 'Nie teraz', hint: 'brak efektu', fx: () => 'Regeneracja po staremu.' },
      ],
    },
    {
      id: 'hill_homologation', cat: 'infrastruktura', w: 3, phase: 'any', cd: 50,
      when: () => { const h = pick(bigHills()); return h ? { hid: h.id } : null; },
      title: (c) => `Inspektor FIS na skoczni ${hill(c.hid).name}`,
      text: (c) => `Inspektor FIS zakwestionował profil zeskoku na skoczni ${hill(c.hid).name} (${hill(c.hid).city}). Bez poprawek homologacja może nie zostać przedłużona.`,
      choices: [
        { t: 'Przeprofilować zeskok', hint: 'stan skoczni +5%', cost: (c) => Math.round(SJM.HILL_TYPES[hill(c.hid).type].cost * 0.03), pay: 'Przeprofilowanie zeskoku', fx: (c) => { const h = hill(c.hid); h.condition = Math.min(100, h.condition + 5); return 'Zeskok spełnia wszystkie normy.'; } },
        { t: 'Wnioskować o odstępstwo', odds: () => [B(0.5), BRD(0.2)], ok: { hint: 'FIS przyznaje odstępstwo', fx: () => 'FIS przedłużył homologację z zaleceniami.' }, fail: { hint: 'stan skoczni −15%, zarząd −2', fx: (c) => { const h = hill(c.hid); h.condition = Math.max(0, h.condition - 15); board(-2); return 'FIS wstrzymał homologację – skocznia wymaga pilnych prac.'; } } },
      ],
    },
    {
      id: 'jumper_book', cat: 'media', w: 3, phase: 'any', cd: 50,
      when: () => { const j = pick(group('A').filter((x) => age(x) >= 26)); return j ? { jid: j.id } : null; },
      title: (c) => `${nm(J(c.jid))} pisze autobiografię`,
      text: (c) => `${nm(J(c.jid))} kończy pracę nad książką o swojej karierze. Wydawca zapowiada „szczere kulisy pracy kadry". Zarząd chciałby przeczytać tekst przed publikacją.`,
      choices: [
        { t: 'Pełna swoboda', hint: 'popularność +1,5', fx: () => { pop(1.5); return ''; }, odds: () => [B(0.5)], ok: { hint: 'morale +5', fx: (c) => { morale(J(c.jid), 5); return 'Książka jest ciepła i zabawna – świetna promocja skoków.'; } }, fail: { hint: 'zarząd −3', fx: () => { board(-3); return 'W książce nie brakuje uszczypliwości wobec działaczy.'; } } },
        { t: 'Poprosić o autoryzację tekstu', odds: (c) => [B(0.55), MOR(J(c.jid))], ok: { hint: 'popularność +1', fx: () => { pop(1); return 'Zawodnik zgodził się na drobne poprawki.'; } }, fail: { hint: 'morale −6', fx: (c) => { morale(J(c.jid), -6); return 'Zawodnik uznał to za cenzurę.'; } } },
        { t: 'Zakazać publikacji w trakcie kariery', hint: 'zarząd +1, morale −8', fx: (c) => { board(1); morale(J(c.jid), -8); return 'Książka poczeka na koniec kariery.'; } },
      ],
    },
    {
      id: 'anniversary_gala', cat: 'zarząd', w: 2, phase: 'summer', cd: 60,
      when: () => ({}),
      title: () => 'Jubileusz federacji',
      text: () => 'Federacja obchodzi okrągłą rocznicę powstania. Prezes oczekuje godnych obchodów z udziałem sponsorów, legend i polityków.',
      choices: [
        { t: 'Uroczysta gala', cost: () => 25000, pay: 'Gala jubileuszowa', odds: () => [B(0.55), POP(0.3)], ok: { hint: 'zarząd +4, +20 tys. € od sponsorów', fx: () => { board(4); money(20000, 'Darowizny sponsorów na gali'); return 'Gala była wielkim sukcesem – sponsorzy sypnęli groszem.'; } }, fail: { hint: 'zarząd +1', fx: () => { board(1); return 'Gala była poprawna, ale bez fajerwerków.'; } } },
        { t: 'Skromne obchody', odds: () => [B(0.5)], ok: { hint: 'zarząd +1', fx: () => { board(1); return 'Skromnie, ale z klasą.'; } }, fail: { hint: 'zarząd −2', fx: () => { board(-2); return 'Prezes uważa, że jubileusz potraktowano po macoszemu.'; } } },
      ],
    },

    // ===================== STRUKTURA KADR (wywoływane przez M.squadOffers) =====================
    {
      id: 'squad_create', cat: 'sztab', w: 0, followup: true,
      when: (c) => (M.squadOffers('summer').some((o) => o.id === 'squad_create' && o.g === c.g) ? { g: c.g, cands: M.squadCandidates(c.g) } : null),
      title: (c) => `Możemy utworzyć ${M.SQUAD_ACC[c.g]}`,
      text: (c) => `Federacja liczy już ${M.fedSize()} zawodników (${M.SQUAD_NAME[c.g]} powstaje od ${M.SQUAD_MIN[c.g]}). Zarząd zgadza się na jej utworzenie przed sezonem – potrzebny jest trener. Wolni trenerzy mogą jednak odmówić: liczy się prestiż naszej kadry i ich ambicje. ${c.cands.length ? '' : '<b>Na rynku nie ma teraz wolnych trenerów.</b>'}`,
      choices: [0, 1, 2].map((i) => {
        const cand = (c) => { const id = c.cands[i]; return st().staffMarket.find((x) => x.id === id && !(x.blocked || []).includes(st().nation)); };
        const ask = (c) => M.squadAsk(cand(c), M.SQUAD_ROLE[c.g]);
        return {
          t: (c) => { const x = cand(c); return `Zatrudnić: ${sName(x)} (${natName(x.nation)}, ${x.age} l., jakość ${x.quality})`; },
          hidden: (c) => !cand(c),
          blocked: (c) => (ask(c) > M.payrollRoom() ? `brak miejsca w budżecie płacowym sztabu (wolne ${k(Math.max(0, M.payrollRoom()))})` : null),
          hint: (c) => `pensja ${k(ask(c))} rocznie, kontrakt na 2 sezony`,
          odds: (c) => M.squadHireOdds(cand(c), c.g),
          ok: { hint: (c) => `zgadza się – powstaje ${M.SQUAD_NAME[c.g]}`, fx: (c) => M.createSquad(c.g, cand(c).id) },
          fail: { hint: 'odmawia – możesz spróbować z innym trenerem', fx: (c) => M.squadRefused(cand(c).id) },
        };
      }).concat([
        { t: 'Nie tworzyć kadry w tym sezonie', hint: 'propozycja wróci przed kolejnym sezonem', fx: (c) => { M.skipSquad(c.g); return 'Na razie zostajemy przy obecnej strukturze kadr.'; } },
      ]),
    },
    {
      id: 'squad_disband', cat: 'sztab', w: 0, followup: true,
      when: (c) => (M.squadOffers('season').some((o) => o.id === 'squad_disband' && o.g === c.g) ? { g: c.g } : null),
      title: (c) => `Czy ${M.SQUAD_NAME[c.g]} jest nam potrzebna?`,
      text: (c) => { const x = P().staff[M.SQUAD_ROLE[c.g]]; const n = M.myJumpers().filter((j) => j.group === c.g).length; return `Federacja liczy tylko ${M.fedSize()} zawodników – ${c.g === 'B' ? 'do 10 zawodników wystarczy sama kadra A' : 'do 20 zawodników wystarczą kadry A i B'}. W kadrze jest ${n} zaw.${x ? `, a trener ${sName(x)} kosztuje ${k(x.salary)} rocznie` : ''}.`; },
      choices: [
        { t: 'Rozwiązać kadrę', hint: 'trener odchodzi, zawodnicy wracają do klubów', cost: (c) => M.squadSeverance(c.g), pay: 'Odprawa trenera po rozwiązaniu kadry', fx: (c) => M.disbandSquad(c.g) },
        { t: 'Utrzymać kadrę w tym sezonie', hint: 'pytanie wróci w kolejnym sezonie', fx: (c) => { M.keepSquad(c.g); return 'Kadra działa dalej.'; } },
      ],
    },
  ];
  // wyniki z poprzedniego tygodnia (dla wydarzeń reagujących)
  function prevResults() {
    const s = st();
    const w = s.calendar.weeks[s.week - 1];
    if (!w) return [];
    return w.events.map((ev) => ({ ev, res: s.results[ev.id] })).filter((x) => x.res && x.res.ranking && x.res.ranking.length);
  }
  const byId = Object.fromEntries(T.map((t) => [t.id, t]));
  // fx z szablonu = skutek pewny (c.now); c.fx(ctx, forced) wykonuje całą decyzję (koszt + pewne + losowanie)
  for (const t of T) for (const c of t.choices || []) { c.now = c.fx; c.fx = (ctx, forced) => outcome(c, ctx, forced).text; }

  // ---------- Silnik ----------
  function trigger(t, ctx) {
    const d = data();
    d.last[t.id] = now();
    d.lastCat = t.cat;
    d.count++;
    const title = t.title(ctx), text = t.text(ctx);
    if (t.auto) {
      const res = t.auto(ctx);
      M.news(title, `${text}<br><br>${res}`, 'event');
      cleanupNominations();
      return;
    }
    d.pending.push({ id: t.id, ctx, title, text, cat: t.cat });
  }

  function pickTemplate(phase) {
    const d = data();
    let pool = T.filter((t) => !t.followup && t.w > 0 && (t.phase === phase || t.phase === 'any') &&
      now() - (d.last[t.id] !== undefined ? d.last[t.id] : -999) >= (t.cd || 18) && t.cat !== d.lastCat &&
      !d.pending.some((p) => p.id === t.id));
    for (let tries = 0; tries < 12 && pool.length; tries++) {
      const total = U.sum(pool, (t) => t.w);
      let r = Math.random() * total, chosen = pool[0];
      for (const t of pool) { r -= t.w; if (r <= 0) { chosen = t; break; } }
      let ctx = null;
      try { ctx = chosen.when({}); } catch (e) { console.error(e); ctx = null; }
      if (ctx) return { t: chosen, ctx };
      pool = pool.filter((t) => t !== chosen);
    }
    return null;
  }

  function roll(phase, force) {
    const s = st();
    if (!s || s.gameOver) return;
    const d = data();
    // zaplanowane wydarzenia następcze
    const due = d.queue.filter((q) => q.at <= now());
    d.queue = d.queue.filter((q) => q.at > now());
    for (const q of due) {
      const t = byId[q.id];
      if (!t) continue;
      const ctx = t.when ? t.when(q.ctx) : q.ctx;
      if (ctx) trigger(t, ctx);
    }
    // struktura kadr (utworzenie / rozwiązanie kadry B lub juniorów) – zawsze, niezależnie od częstotliwości wydarzeń
    for (const o of M.squadOffers(phase)) {
      if (d.pending.some((p) => p.id === o.id && p.ctx.g === o.g)) continue;
      const t = byId[o.id], ctx = t.when({ g: o.g });
      if (ctx) trigger(t, ctx);
    }
    if (d.pending.length >= MAX_PENDING) return;
    const freq = { low: 0.5, normal: 1, high: 1.6, off: 0 }[(s.settings && s.settings.eventFreq) || "normal"];
    if (!freq) return;
    if (!force && Math.random() > CHANCE[phase] * freq) return;
    const r = pickTemplate(phase);
    if (r) trigger(r.t, r.ctx);
  }

  function valid(p) {
    if (!byId[p.id]) return false;
    // decyzje o strukturze kadr znikają, gdy przestały być aktualne (np. zaczął się sezon)
    const wk = st().calendar && st().calendar.weeks[st().week];
    if (p.id.startsWith('squad_') && !M.squadOffers(wk && wk.summer ? 'summer' : 'season').some((o) => o.id === p.id && o.g === p.ctx.g)) return false;
    for (const key of ['jid', 'a', 'b']) if (p.ctx[key] && !J(p.ctx[key])) return false;
    if (p.ctx.jid && J(p.ctx.jid).nation !== st().nation) return false;
    if (p.ctx.hid && !hill(p.ctx.hid)) return false;
    if (p.ctx.role && !staff(p.ctx.role)) return false;
    return true;
  }
  function pending() {
    const d = data();
    d.pending = d.pending.filter(valid);
    return d.pending;
  }
  // pola decyzji mogą zależeć od kontekstu (np. nazwisko kandydata)
  const val = (v, ctx) => (typeof v === 'function' ? v(ctx) : v);
  function choicesOf(p) {
    const t = byId[p.id];
    return t.choices.map((c) => {
      const hidden = !!(c.hidden && c.hidden(p.ctx));
      if (hidden) return { label: '', hint: '', cost: 0, disabled: true, hidden: true, chance: null, factors: [], okHint: '', failHint: '' };
      const cost = c.cost ? c.cost(p.ctx) : 0;
      const block = c.blocked ? c.blocked(p.ctx) : null;
      let o = null;
      try { o = oddsOf(c, p.ctx); } catch (e) { console.error(e); }
      return {
        label: val(c.t, p.ctx), hint: val(c.hint, p.ctx) || '', cost, disabled: !!block || (cost > 0 && P().budget < cost), reason: block || '',
        chance: o ? o.p : null, factors: o ? o.factors : [],
        okHint: c.ok ? val(c.ok.hint, p.ctx) : '', failHint: c.fail ? val(c.fail.hint, p.ctx) : '',
      };
    });
  }
  function resolve(idx, choiceIdx) {
    const d = data();
    const p = pending()[idx];
    if (!p) return null;
    const t = byId[p.id];
    const c = t.choices[choiceIdx];
    if (!c || (c.hidden && c.hidden(p.ctx))) return { error: 'Ta opcja nie jest już dostępna.' };
    const block = c.blocked ? c.blocked(p.ctx) : null;
    if (block) return { error: block };
    const cost = c.cost ? c.cost(p.ctx) : 0;
    if (cost > 0 && P().budget < cost) return { error: 'Brak środków na tę decyzję.' };
    const label = val(c.t, p.ctx);
    let r;
    try { r = outcome(c, p.ctx); } catch (e) { console.error(e); r = { text: 'Decyzja została podjęta.', p: null }; }
    const res = rollLine(r) + r.text;
    cleanupNominations();
    d.pending = d.pending.filter((x) => x !== p);
    M.news(p.title, `${p.text}<br><br><b>Decyzja:</b> ${label}<br>${res}`, 'event');
    return { text: res, chance: r.p, success: r.success };
  }

  // usuwa z nominacji zawodników, którzy odeszli lub zmienili barwy
  function cleanupNominations() {
    const s = st();
    if (!s.nominations || !s.nominations.byLevel) return;
    const ok = (id) => s.jumpers[id] && s.jumpers[id].nation === s.nation;
    for (const lv of Object.keys(s.nominations.byLevel)) s.nominations.byLevel[lv] = s.nominations.byLevel[lv].filter(ok);
    for (const e of Object.keys(s.nominations.teams || {})) s.nominations.teams[e] = s.nominations.teams[e].filter(ok);
  }

  // rozliczenia po sezonie – zwraca zmianę oceny zarządu
  function seasonEnd(rank, exp, summary) {
    const d = data();
    let delta = 0;
    for (const it of d.seasonEnd) {
      if (it.id === 'sponsor_contract') {
        if (rank > it.ctx.target) { money(-Math.round(it.ctx.amount / 2), 'Zwrot dla sponsora (cel niezrealizowany)'); delta -= 3; summary.lines.push(`💸 Sponsor warunkowy zażądał zwrotu ${k(Math.round(it.ctx.amount / 2))} (cel: ${it.ctx.target}. miejsce).`); }
        else { money(Math.round(it.ctx.amount * 0.2), 'Premia sponsora za realizację celu'); summary.lines.push(`🤝 Warunki umowy sponsorskiej spełnione – premia ${k(Math.round(it.ctx.amount * 0.2))}.`); }
      }
      if (it.id === 'start_promise') {
        const j = J(it.ctx.jid);
        if (j && j.nation === st().nation) {
          const made = j.season.starts - it.ctx.base;
          if (made >= 3) { morale(j, 10); summary.lines.push(`✅ Dotrzymałeś obietnicy – ${nm(j)} dostał ${made} startów i zostaje w kadrze.`); }
          else { j.quitRisk = true; summary.lines.push(`❌ Niedotrzymana obietnica: ${nm(j)} wystartował tylko ${made} raz(y) i rozważa koniec kariery.`); }
        }
      }
      if (it.id === 'board_promise') {
        if (rank <= it.ctx.target) { delta += 5; summary.lines.push('✅ Dotrzymałeś obietnicy złożonej zarządowi.'); }
        else { delta -= 8; summary.lines.push('❌ Obietnica złożona zarządowi nie została dotrzymana.'); }
      }
    }
    d.seasonEnd = [];
    return delta;
  }

  return { roll, pending, choicesOf, resolve, seasonEnd, TEMPLATES: T, data, oddsOf };
})();
