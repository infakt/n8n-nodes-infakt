# @infakt/n8n-nodes-infakt

Node społecznościowy [n8n](https://n8n.io/) do API v3 [inFakt](https://www.infakt.pl/).

[English version →](../README.md)

## Instalacja

### Self-hosted n8n

Pierwsze publiczne wydanie w npm jest w przygotowaniu. Do tego czasu zbuduj paczkę z tego
repozytorium w Node.js 24 i zainstaluj ją na swojej instancji n8n.

```bash
git clone https://github.com/infakt/n8n-nodes-infakt.git
cd n8n-nodes-infakt
npm ci --ignore-scripts
npm run build
npm pack
```

Skopiuj plik `infakt-n8n-nodes-infakt-0.14.0.tgz` na maszynę lub do kontenera z n8n.
Jako użytkownik uruchamiający n8n zainstaluj go w katalogu community nodes:

```bash
mkdir -p ~/.n8n/nodes
cd ~/.n8n/nodes
npm install /sciezka/do/infakt-n8n-nodes-infakt-0.14.0.tgz
```

Zrestartuj n8n i wyszukaj **inFakt** w panelu node’ów. W trybie kolejkowym udostępnij paczkę
głównej instancji i wszystkim workerom. Zobacz [instrukcję instalacji ręcznej n8n](https://docs.n8n.io/integrations/community-nodes/installation-and-management/manual-installation).

Po udostępnieniu paczki w npm właściciel lub administrator instancji może wejść w
**Settings → Community Nodes → Install** i wpisać `@infakt/n8n-nodes-infakt`.
Zobacz [instrukcję instalacji z interfejsu n8n](https://docs.n8n.io/integrations/community-nodes/installation-and-management/gui-installation).
Instalacja w n8n Cloud wymaga [weryfikacji przez n8n](https://docs.n8n.io/integrations/community-nodes/installation-and-management/install-verified-community-nodes).

**Migracja istniejącego workflow.** Jeśli wyeksportowany workflow korzysta z paczki
`n8n-nodes-infakt`, przed importem zamień prefiks `n8n-nodes-infakt.` w typach node’ów na
`@infakt/n8n-nodes-infakt.`. Nazwy typów poświadczeń pozostają takie same.
Po imporcie workflow z webhookiem wpisz w inFakcie nowy Production URL i zweryfikuj go ponownie.
Zaimportowany polling może zacząć od pierwszej aktywacji, więc sprawdź faktury wystawione
w czasie migracji.

### Pierwszy workflow

[Wygeneruj klucz API inFaktu](https://pomoc.infakt.pl/hc/pl/articles/20640677983506-Dodawanie-nowego-klucza-API) z uprawnieniami `api:account:read`
i `api:invoices:read`. Dodaj **inFakt** do workflow, wybierz **Client → Get Many**, utwórz lub
wybierz poświadczenie **inFakt API** i uruchom node, aby pobrać listę klientów.

## Poświadczenia

Utwórz poświadczenie **inFakt API**:

| Pole | Opis |
|---|---|
| API Key | Generowany w panelu inFakt: *Ustawienia → API* |
| Environment | `Production` (`api.infakt.pl`) lub `Sandbox` (`api.sandbox-infakt.pl`) |

Klucz jest wysyłany w nagłówku `X-inFakt-ApiKey`. Test poświadczenia odpytuje
`GET /account/details.json`.

**Zakresy.** Tworząc klucz, zaznacz zakresy potrzebne Twoim workflow. Oto wszystkie zakresy, jakie
oferuje inFakt:

| Zakres | Co obejmuje w tym node |
|---|---|
| `api:account:read` | Test poświadczenia (`/account/details.json`) - zaznacz go, inaczej poświadczenie nie przejdzie testu |
| `api:invoices:read` / `write` | Wszystkie dokumenty sprzedaży (VAT, korekta, zaliczka, końcowa, marża, wewnętrzna, OSS, raport fiskalny, dowód wewnętrzny), klienci, produkty, stawki VAT i OSS, słowniki, KSeF |
| `api:costs:read` / `write` | Dokumenty kosztowe |
| `api:accounting:read` / `write` | Pliki JPK V7, podatek dochodowy, składki ZUS |
| `api:sensitive:bank_accounts:read` / `write` | Konta bankowe |

`api:ksef:integration:write` to zakres historyczny (KSeF 1.0); żadna operacja tutaj go nie wymaga.
Na żądanie bez potrzebnego zakresu inFakt odpowiada kodem **401**, tak samo jak na zły klucz,
dlatego komunikat 401 też podaje zakresy danej operacji.

## Zasoby

**Daty.** Każde pole daty ma wybór daty z kalendarza. inFakt przyjmuje dni kalendarzowe, więc
node wysyła dzień, który wartość wskazuje, jako `YYYY-MM-DD`, cokolwiek poda kalendarz albo
wyrażenie: `2026-11-19`, znacznik czasu ISO, `{{ $today }}` albo `{{ $now }}`. Wartość, której nie
da się odczytać jako daty, idzie bez zmian i wtedy błąd zgłasza walidacja pola albo inFakt.

### Klient (`/clients`)

| Operacja | Opis |
|---|---|
| Create | Tworzy klienta |
| Get | Pobiera klienta po numerycznym ID |
| Get Many | Szuka po NIP, e-mailu lub nazwie firmy; stronicowanie albo *return all* |
| Update | Aktualizacja częściowa - wysyłane są tylko wypełnione pola |
| Delete | Usuwa klienta |

**Rodzaje działalności.** Wymagane pola zależą od rodzaju:

| Rodzaj | Wymagane |
|---|---|
| `self_employed` | imię, nazwisko, nazwa firmy, NIP |
| `private_person` | imię, nazwisko |
| `other_business` | nazwa firmy, NIP |

Miasto jest wymagane dla każdego rodzaju. E-mail, telefon, ulica i kod pocztowy są opcjonalne -
osobę prywatną da się utworzyć z samym imieniem, nazwiskiem i miastem. Podany polski kod pocztowy
musi mieć format `XX-XXX`, a polski NIP jest sprawdzany standardową sumą kontrolną z wagami, zanim
poleci żądanie (inne kraje mają odmienne formaty, więc ich nie sprawdzamy).

Opcjonalne są też Website, Note, Default Payment Method i Default Days To Payment. Dwa ostatnie
inFakt podpowiada na nowych fakturach dla klienta; liczba dni musi być całkowita.

### Faktura (`/invoices`)

Faktury powstają asynchronicznie: `Create` wysyła żądanie do `/async/invoices.json` i zwraca
`invoice_task_reference_number`. Ten numer podaje się do `Get Async Status`, żeby odebrać
gotową fakturę - albo zaznacza się *Wait for Completion* przy `Create`, a node odpyta sam.

**Dane nabywcy wpisane zamiast Client ID.** inFakt podpina fakturę pod klienta, który ma już ten
NIP, a nowego klienta tworzy tylko dla NIP-u, którego nie zna - kolejne faktury nie dublują więc
firmy. Wpisana nazwa i adres trafiają wyłącznie na fakturę, kartoteka klienta zostaje bez zmian.
Żeby aktualne dane nabywcy były w jednym miejscu, najpierw wyszukaj klienta (`Client` > `Get Many`
po NIP albo przykład *Client upsert by NIP*) i przekaż jego `id` jako `Client ID`.

| Operacja | Opis |
|---|---|
| Create | Tworzy fakturę VAT lub proformę (asynchronicznie) |
| Get Async Status | Zamienia referencję zadania na gotową fakturę |
| Get | Pobiera fakturę po UUID |
| Get Many | Szuka po numerze, NIP-ie klienta, statusie, zakresie dat lub statusie płatności |
| Update | Aktualizacja częściowa - wysyłane są tylko wypełnione pola |
| Delete | Usuwa fakturę |
| Get PDF | Pobiera PDF faktury (zmienia status na wydrukowaną) |
| Send Email | Wysyła fakturę e-mailem (zmienia status na wysłaną) |
| Mark Paid | Oznacza zapłatę (asynchronicznie); *Wait For Completion* zwraca zapłaconą fakturę, albo Get Paid Status odbiera wynik |
| Mark Accounted | Włącza fakturę do szkicu księgowego |
| Get Next Number | Zwraca kolejny wolny numer w serii |
| Send to KSeF | Wysyła fakturę do KSeF (asynchronicznie); numer KSeF przychodzi później |
| Download KSeF XML | Pobiera fakturę jako ustrukturyzowany XML, który inFakt wysyła do KSeF |
| Cancel in KSeF | Wycofuje fakturę już wysłaną do KSeF: inFakt wystawia korektę zerującą i wysyła ją |
| Share Link | Utworzenie, pobranie, przedłużenie lub usunięcie linku dla klienta |
| Quick Payment | Utworzenie, pobranie lub usunięcie szybkiej płatności |
| Attachments | Lista załączników albo pobranie jednego z linkiem ważnym 10 minut |

**Update odmawia faktury wysłanej albo opłaconej.** inFakt przy każdej aktualizacji, nawet samych
uwag, przywraca taką fakturę do szkicu, a opłaconej kasuje datę zapłaty (sandbox, 2026-11-05). Węzeł
najpierw odczytuje fakturę i kończy się błędem z nazwą jej stanu. Zamiast tego wystaw korektę albo
włącz *Allow Update of Sent or Paid Invoice*, jeśli powrót do szkicu jest zamierzony. Tak samo
działa to dla faktury korygującej, zaliczkowej, końcowej i marży.

**Mark Paid też jest asynchroniczne**, a `allow_correction` przy nim to flaga księgowa - nie
tworzy faktury korygującej. Bez *Wait For Completion* `Get` zaraz po Mark Paid może jeszcze
odczytać fakturę jako niezapłaconą, bo zadanie się nie wykonało.

Dla faktury korygującej, zaliczkowej, końcowej i marży Mark Paid odpowiada od razu. inFakt odmawia
kodem HTTP 200 ze `status: "failure"` (np. dla nieznanego UUID) i wtedy node kończy element błędem,
więc odmowa trafia na wyjście błędu. **Allow Correction** jest dostępne także przy Mark Accounted:
bez niego inFakt odrzuca zmianę w zamkniętym okresie księgowym kodem 422.

**Allow Correction przy Update, Delete, Get PDF i Send Email.** Gdy konto złożyło już deklarację,
w której dokument jest ujęty, inFakt odrzuca także te operacje ("Wprowadzenie/zmiana dokumentu
może spowodować wygenerowanie korekt złożonych deklaracji..."). Get PDF i Send Email się liczą,
bo wystawiają szkic. Włącz **Allow Correction**, żeby inFakt wykonał operację i skorygował
deklarację. Opcja jest tam, gdzie inFakt ją dokumentuje: przy wszystkich czterech operacjach
faktury VAT, korygującej, zaliczkowej, końcowej i marży, przy Update i Delete raportu fiskalnego,
przy Delete faktury OSS, przy Update, Delete i Mark Accounted faktury wewnętrznej oraz przy Update,
Delete i Get PDF dowodu wewnętrznego.

**Status async nazywa fakturę `invoice_uuid`, nie `uuid`.** Tak nazywa to API i node oddaje
odpowiedź bez zmian, więc workflow łączący `Create` z `Get` musi czytać `invoice_uuid` -
podczas gdy `Get` i `Get Many` zwracają `uuid`. Podpięcie złego pola kończy się komunikatem
`Cannot read properties of undefined`, który nie wskazuje przyczyny.

**`payment_method: transfer` wymaga konta bankowego w profilu firmy.** API odrzuca fakturę
przelewową, gdy konto wystawiające go nie ma; `cash` działa bez żadnej konfiguracji.

**Konto na ryczałcie podaje przy każdej pozycji Flat Rate Tax Symbol.** To symbol ze słownika
Dictionary > Flat Rates, dostępny w pozycjach każdego typu faktury i w dowodzie wewnętrznym. Bez
niego inFakt odrzuca korektę, fakturę VAT marża, OSS, raport fiskalny i dokumenty wewnętrzne z datą
w okresie ryczałtu ("Proszę podać stawki ryczałtu..."), a faktura VAT, zaliczkowa i końcowa
dostaje na każdej pozycji domyślną stawkę konta. Pozycja korekty bez symbolu przejmuje symbol
pozycji korygowanej. Na koncie, które nie jest na ryczałcie, zostaw pole puste - inFakt odrzuca
wtedy fakturę VAT z symbolem ("Proszę usunąć stawki ryczałtu...").

**Bank Name i Bank Account wskazują jedno z Twoich kont, a nie definiują nowego.** Oba pola muszą
odpowiadać kontu zapisanemu wcześniej w profilu firmy w inFakcie; cokolwiek innego kończy się
odmową `bank_name: Proszę podać nazwę banku` / `bank_account: Proszę podać poprawny numer konta`,
co brzmi jak zastrzeżenie do formatu, ale nim nie jest. Te pola są dla kont z kilkoma rachunkami,
żeby wystawić fakturę na inny niż domyślny. Zostaw oba puste, a inFakt użyje domyślnego.

**Nabywca zagraniczny potrzebuje Sale Type, a Client Country tylko przy danych wpisanych wprost.**
Przy `Client ID` zostaw *Client Country* puste: inFakt weźmie kraj z kartoteki klienta. Kraj
podany w tym polu ją nadpisuje i decyduje o tym, jak inFakt sprawdza numer podatkowy nabywcy -
`PL` przy kliencie z Niemiec kończy każdą fakturę błędem `client_tax_code: Podany NIP jest
nieprawidłowy`. Dla nabywcy spoza Polski inFakt wymaga też *Sale Type* (`service` albo
`merchandise`, w UI Goods), a bez niego odrzuca fakturę z `sale_type: Proszę określić rodzaj
sprzedaży`. Nabywca wpisany wprost bez kraju jest traktowany jako polski.

**Pozycja `zw` wymaga podstawy prawnej zwolnienia.** Bez niej inFakt odrzuca fakturę z
`vat_exemption_reason: Proszę podać podstawę zwolnienia z VAT.`, więc node zatrzymuje się
wcześniej. W *VAT Exemption Reason ID* podaj `id` z *Dictionary > VAT Exemption Reasons* - na
przykład `1`, zwolnienie podmiotowe z art. 113 ust. 1 i 9. Podstawa należy do faktury, nie do
pozycji.

**Pozycje.** Można je podać kolekcją *Services* w UI albo surowym JSON-em w *Services JSON*.
Każda pozycja wymaga `name` oraz `unit_net_price` albo `gross_price`.

**Kwoty w groszach.** 1 PLN = 100 groszy, więc `unit_net_price: 10000` to 100,00 zł. Kwota,
która nie jest liczbą całkowitą (np. `"123.45"`), zatrzymuje node przed wysłaniem - inFakt nie
odrzuca jej, tylko wystawia dokument na 1,23 zł. Przy
`Update` API nie wylicza brutto z netto, więc node sam wyznacza `gross_price` pozycji na
podstawie `tax_symbol`, gdy podano wyłącznie cenę netto.

**Operacja Get Many jest zawężona do wybranego typu faktury.** W `/invoices` leżą wszystkie rodzaje - korekty,
zaliczkowe i końcowe też - więc każdy typ zawęża swoją listę sam. Przy Invoice VAT *Search By: All*
zwraca wyłącznie faktury VAT. Proformy to drugi rodzaj wystawiany przez ten typ; wylistujesz je
przez *Search By: Kind* z zapytaniem `proforma`, które nadpisuje filtr.

**Number jest opcjonalny.** Pusty - inFakt nadaje kolejny numer z serii. Podany - zostaje taki,
jak wpisano; z włączonym *Check Duplicate Number* inFakt odrzuca numer już użyty
(`duplicated_number`), a bez tej flagi zajęty numer zastępuje kolejnym wolnym. Pole ma tylko
Invoice VAT i tylko przy Create.

**Szybką płatność odrzuca konto, nie węzeł.** `Create Quick Payment` odpowiada
`invalid_resource: Nie można aktywować płatności dla tej faktury.` na fakturze sandboxowej.
Dokumentacja API opisuje endpoint i właśnie tę odmowę, ale nie warunki, które faktura musi
spełnić, więc o aktywacji decyduje inFakt; `Get` i `Delete` na tej samej fakturze działają, czyli
zablokowana jest sama aktywacja.

**Mark Accounted działa, dopóki faktura nie jest opłacona.** inFakt przyjmuje go na nieopłaconej
fakturze VAT, proformie, zaliczce i marży, a odmawia, gdy faktura jest oznaczona jako opłacona -
także wtedy, gdy wcześniej była zaksięgowana. Proformie i marży odmawia też za drugim razem;
nieopłacona faktura VAT przyjmuje go ponownie (sandbox, 2026-11-05). Odmowa nie podaje powodu:
rodzina VAT odpowiada `Translation missing: pl.document_action.invoice.one.mark_as_accounted.alert`
- inFakt sięga po polski komunikat, którego nie ma w pliku tłumaczeń - a marża odpowiada
`success: false`. Węzeł nie ustawia nagłówka `Accept-Language`, więc inFakt odpowiada domyślnie
po polsku.

**KSeF.** Send to KSeF i Download KSeF XML są dostępne dla pięciu typów, które przyjmuje KSeF:
VAT, korygującej, zaliczkowej, końcowej i marży. Send to KSeF idzie przez
`/invoices/{uuid}/send_to_ksef.json` dla pierwszych czterech - `/final_invoices/.../send_to_ksef.json`
odpowiada 404 - a dla faktury marża przez `/margin_invoices/{uuid}/...`. XML pochodzi z kolekcji
danego typu: `/advance_invoices`, `/final_invoices` i `/margin_invoices` wydają go dla swoich
dokumentów, a `/invoices` dla faktur VAT i korygujących. Wysyłka jest asynchroniczna: odpowiedź ma
`status: sent` i jeszcze bez `ksef_number`; numer odczytasz później z `ksef_data` faktury, operacją
*Get Document Status* zasobu KSeF albo z webhooka. *Inform Recipient via Email* dodatkowo
wysyła fakturę kupującemu e-mailem, tak jak Send Email. Dopóki konto nie jest zintegrowane z KSeF -
a robi się to w aplikacji inFakt, nie przez API - inFakt odmawia kodem `422 Integracja z KSeF nie
jest aktywna.`, a node przekazuje ten powód. Download KSeF XML działa bez integracji.

**Cancel in KSeF** idzie przez `/invoices/{uuid}/cancel_ksef.json` i jest dostępne dla faktury VAT,
zaliczkowej i końcowej - typów, które trafiają do KSeF przez `/invoices`. inFakt nie usuwa faktury:
wystawia korektę, która ją zeruje, i wysyła tę korektę do KSeF, a odpowiedź opisuje właśnie korektę
(`invoice_kind: correction`, `status`, `ksef_number`, gdy KSeF ją przyjmie). Fakturę, której nigdy
nie wysłano, inFakt odrzuca komunikatem `422 Faktura nie została wysłana do KSeF.` (produkcyjne
konto testowe, 2026-11-16); anulowania wysłanej faktury nie uruchamiano, bo to konto nie ma
integracji z KSeF.

### Faktura korygująca VAT (`/corrective_invoices`)

Korekta poprawia wystawioną już fakturę. Ma własną kolekcję i serię KOR. (Wysłana do `/invoices` z
`kind: vat_correction` nie zostaje odrzucona - inFakt wystawia wtedy zwykłą fakturę VAT.) inFakt
wiąże korektę z oryginałem po jego uuid, więc node odczytuje oryginał i uzupełnia
`corrected_invoice_uuid`, `corrected_invoice_number`, `corrected_invoice_date` oraz, jeśli go nie
podasz, klienta.

Pozycje podaj **w wersji po korekcie**. inFakt przyjmuje każdą pozycję dwa razy - przed i po - a
node paruje Twoje pozycje z pozycjami oryginału według kolejności: pominięta pozycja idzie z ilością
0, dodana dostaje pustą parę. Korekta jest wystawiana na różnicę. Update paruje nowe pozycje tak
samo. Żeby sterować parowaniem samodzielnie, podaj `group` i `correction` przy każdej pozycji w
Services JSON.

Mark Paid działa synchronicznie. Mark Accounted nie ma: inFakt odpowiada 404 w obu kolekcjach.

| Pole | Uwagi |
|---|---|
| ID Faktury Pierwotnej | Wymagane. Numeryczne `id` korygowanej faktury, nie jej UUID. |
| Przyczyna Korekty | Wymagane. `mistake` albo `other` - API nie przyjmuje nic innego, a na nieznaną wartość odpowiada ogólnym błędem walidacji, więc node wymienia te dwie z góry. |
| Potwierdzenie Odbioru | Czy nabywca potwierdził korektę. Tylko przy Create: inFakt ignoruje je przy Update i nie da się go zapisać później. |
| Data Potwierdzenia | Wymagana, gdy Potwierdzenie Odbioru jest włączone. |

Pozycje, które wysyłasz, to skorygowany stan faktury, a nie różnica.

| Operacja | Opis |
|---|---|
| Create | Tworzy korektę istniejącej faktury (asynchronicznie) |
| Get Async Status | Zamienia referencję zadania na gotową korektę |
| Get | Pobiera korektę po UUID |
| Get Many | Szuka po numerze, NIP-ie klienta, statusie lub zakresie dat |
| Update | Aktualizacja częściowa - nowe pozycje są parowane z oryginałem tak samo |
| Delete | Usuwa korektę |
| Get PDF | Pobiera PDF (zmienia status na wydrukowaną) |
| Send Email | Wysyła korektę e-mailem (zmienia status na wysłaną) |
| Mark Paid | Oznacza korektę jako zapłaconą, od razu |
| Get Next Number | Zwraca kolejny wolny numer w serii KOR |
| Send to KSeF | Wysyła korektę do KSeF przez `/corrective_invoices` (asynchronicznie) |
| Download KSeF XML | Pobiera korektę jako XML, który inFakt wysyła do KSeF |

### Faktura zaliczkowa (`/advance_invoices`, seria ZAL)

Faktura zaliczkowa dokumentuje wpłatę przyjętą, zanim sprzedaż się dopełni. Pozycje opisują całe
zamówienie, a **Advance Price** (wymagane, w groszach) to część wpłacona z góry. Zaliczki mają
własną kolekcję, więc Get Many nie potrzebuje filtra.

**Advance Date** to dzień wpływu zaliczki i zaliczka ma je zamiast daty sprzedaży: inFakt ignoruje
`sale_date` na zaliczce i w jej miejscu drukuje `advance_date`. Puste oznacza datę wystawienia.

Node wysyła każdą operację zmieniającą dokument do `/advance_invoices`, bo wspólna kolekcja
`/invoices` źle obchodzi się z zaliczkami (sprawdzone na koncie produkcyjnym): utworzenie przez nią
gubi `advance_price` i wystawia zaliczkę na 0 zł, a aktualizacja przez nią zeruje kwotę istniejącej
zaliczki, cokolwiek się wyśle. Send Email, Mark Accounted i Send to KSeF istnieją tylko pod
`/invoices` i tam zostają - `/advance_invoices` odpowiada na dwie ostatnie kodem 404. Przy Update
Advance Price
pozostawione na 0 sprawia, że node odczytuje obecną kwotę i odsyła ją z powrotem - inFakt zeruje
kwotę przy każdej aktualizacji, która jej nie zawiera, również przez `/advance_invoices`.

| Operacja | Opis |
|---|---|
| Create | Tworzy fakturę zaliczkową (asynchronicznie) |
| Get Async Status | Zamienia referencję zadania na gotową fakturę |
| Get | Pobiera fakturę zaliczkową po UUID |
| Get Many | Szuka po numerze, NIP-ie klienta, statusie lub zakresie dat |
| Update | Aktualizacja częściowa - wysyłane są tylko wypełnione pola |
| Delete | Usuwa fakturę zaliczkową |
| Get PDF | Pobiera PDF (zmienia status na wydrukowaną) |
| Send Email | Wysyła fakturę e-mailem (zmienia status na wysłaną) |
| Mark Accounted | Włącza fakturę do szkicu księgowego |
| Mark Paid | Oznacza zaliczkę jako zapłaconą, od razu |
| Mark Unpaid | Cofa zapłatę, od razu |
| Get Next Number | Zwraca kolejny wolny numer w serii ZAL |
| Send to KSeF | Wysyła fakturę do KSeF (asynchronicznie); numer KSeF przychodzi później |
| Download KSeF XML | Pobiera fakturę jako ustrukturyzowany XML, który inFakt wysyła do KSeF |
| Cancel in KSeF | Wycofuje fakturę już wysłaną do KSeF (patrz faktura VAT) |

**Zaliczkę oznacza się jako zapłaconą synchronicznie.** Trasa async odpowiada na nią kodem 404;
`/advance_invoices/{uuid}/paid.json` oznacza ją od razu i zwraca `{ uuid, number, status }`. Nie ma
referencji zadania, więc Get Paid Status nie jest oferowany.

**Mark Unpaid** cofa to przez `/advance_invoices/{uuid}/unpaid.json` - dostępne dla faktury
zaliczkowej, końcowej i marży, czyli tych, dla których inFakt je opisuje. Zapłata i data zapłaty
znikają od razu, ale faktura zostaje `sent`, zamiast wrócić do szkicu (produkcyjne konto testowe,
2026-11-16). *Allow Correction* działa jak przy Mark Paid. Odmowę inFakt zgłasza kodem HTTP 200
i `status: failure`; node zamienia ją na błąd z numerem faktury.

Pozostałe pola są takie jak przy fakturze VAT. Linki udostępnienia, szybkie płatności i załączniki są
pominięte świadomie: inFakt wystawia je wyłącznie dla faktury podstawowej.

**Get Next Number** obsługuje `/advance_invoices/next_number.json`, własna trasa serii ZAL. Faktura
korygująca i końcowa są numerowane tak samo, każda na swojej kolekcji. Te trasy nie przyjmują
rodzaju - sama ścieżka mówi, o którą serię chodzi - dlatego lista Kind pokazuje się tylko przy
fakturze VAT, gdzie `vat` i `proforma` dzielą jedną serię.

### Faktura końcowa (`/final_invoices`, seria RZL)

Faktura końcowa rozlicza wystawioną wcześniej zaliczkę: dopisuje resztę i zamyka transakcję. Ma
własną kolekcję i pola faktury VAT, plus jedno wymagane:

- **ID Poprzedniej Faktury Zaliczkowej** - numeryczne `id` rozliczanej zaliczki, nie jej UUID.
  Odczytasz je z Get albo Get Many na fakturze zaliczkowej. Zaliczka musi już istnieć w inFakcie.

**Pozycje są opcjonalne, a każda kontynuuje pozycję zaliczki.** inFakt zachowuje pozycje faktury
końcowej tylko wtedy, gdy co najmniej jedna wskazuje pozycję zaliczki, którą kontynuuje
(`related_id`); gdy żadna nie wskazuje, bez słowa je odrzuca i kopiuje pozycje zaliczki. Dlatego:

- zostaw pozycje puste, żeby wziąć pozycje zaliczki bez zmian;
- podaj pozycje, a node odczyta zaliczkę i połączy je po kolejności - pierwsza kontynuuje pierwszą
  pozycję zaliczki i tak dalej. Pozycje ponad liczbę pozycji zaliczki dochodzą jako nowe;
- żeby połączyć inaczej, podaj każdej pozycji `related_id` (`id` pozycji z Get zaliczki) w Services
  JSON; pozycje, które je mają, idą bez zmian.

inFakt wiąże oba dokumenty: faktura końcowa wraca z `parent_id` i `previous_advances`, a jej
`left_to_pay` to wartość zamówienia pomniejszona o zaliczkę. *Search By: Previous Advance Invoice
ID* wysyła `q[previous_advance_id_eq]`, więc workflow może wylistować wszystkie faktury końcowe
wystawione do jednej zaliczki. Operacje są takie jak przy zaliczce, łącznie z Mark Unpaid i Cancel
in KSeF: Mark Paid idzie synchronicznie przez `/final_invoices/{uuid}/paid.json`, a Send Email, Mark
Accounted i Send to KSeF przez `/invoices`.

| Operacja | Opis |
|---|---|
| Create | Tworzy fakturę końcową rozliczającą zaliczkę (asynchronicznie) |
| Get Async Status | Zamienia referencję zadania na gotową fakturę |
| Get | Pobiera fakturę końcową po UUID |
| Get Many | Szuka po numerze, NIP-ie klienta, statusie, zakresie dat lub zaliczce |
| Update | Aktualizacja częściowa - wysyłane są tylko wypełnione pola |
| Delete | Usuwa fakturę końcową |
| Get PDF | Pobiera PDF (zmienia status na wydrukowaną) |
| Send Email | Wysyła fakturę e-mailem (zmienia status na wysłaną) |
| Mark Accounted | Włącza fakturę do szkicu księgowego |
| Mark Paid | Oznacza fakturę końcową jako zapłaconą, od razu |
| Mark Unpaid | Cofa zapłatę, od razu |
| Send Reminder | Wysyła klientowi e-mailem przypomnienie o zapłacie |
| Get Next Number | Zwraca kolejny wolny numer w serii RZL |
| Send to KSeF | Wysyła fakturę do KSeF (asynchronicznie); numer KSeF przychodzi później |
| Download KSeF XML | Pobiera fakturę jako ustrukturyzowany XML, który inFakt wysyła do KSeF |
| Cancel in KSeF | Wycofuje fakturę już wysłaną do KSeF (zob. faktura VAT) |

**Send Reminder** wysyła klientowi e-mailem przypomnienie o zapłacie, przez
`/final_invoices/{uuid}/reminder.json` (faktura marża ma to samo pod `/margin_invoices`). Recipient -
kilka adresów rozdzielonych przecinkami -, Content i Send Copy są opcjonalne; puste oznaczają, że
inFakt pisze na adres klienta własnym tekstem. inFakt opisuje tę operację dla faktury już wysłanej
klientowi. Odmowa przychodzi jako HTTP 200 ze `status: failure`, a node zamienia ją na błąd.

Wcześniejsze wersje wysyłały fakturę końcową przez `/async/invoices.json` z `kind: final`; inFakt
odrzuca każdą wysłaną tak fakturę komunikatem `previous_advance_id: Proszę podać poprawny ID
ostatniej zaliczki`, jakiekolwiek byłoby id. Przez `/async/final_invoices.json` to samo id
przechodzi - sprawdzone na koncie produkcyjnym.

### Faktura marża (`/margin_invoices`, seria MAR)

Faktura marża jest wystawiana w procedurze marży: VAT liczy się od marży, nie od ceny sprzedaży.
W odróżnieniu od poprzednich typów ma własną kolekcję, więc Get Many nie potrzebuje filtra - wszystko
pod `/margin_invoices` już jest fakturą marża.

Procedurę widać w dwóch miejscach:

- **Margin Kind** (wymagane) - rodzaj procedury: towary używane, biura podróży, dzieła sztuki albo
  przedmioty kolekcjonerskie i antyki. inFakt odrzuca cokolwiek innego, a node wymienia dozwolone
  wartości, zamiast przekazywać gołą informację o błędzie walidacji.
- **Pozycje** - każda pozycja podaje **cenę sprzedaży z marżą** (`gross_with_margin_amount_price`)
  i **marżę** (`margin_amount_price`), obie w groszach. VAT liczy się od marży, a inFakt sumuje
  pozycje w `margin_amount_price` faktury. Pozycja wyceniona jak na fakturze VAT (`unit_net_price`,
  `gross_price`) kończy się wewnętrznym błędem serwera inFaktu, więc node odrzuca ją przed wysłaniem.

Dokument trafia do inFaktu w kopercie `{ margin_invoice: ... }`. Z kopertą `{ invoice }` inFakt
gubi nabywcę i odrzuca każdą fakturę marża komunikatem `client_id: Proszę wybrać klienta`, a zmiany
po cichu pomija. Get zwraca procedurę dwa razy: `margin_kind` to polska nazwa z inFaktu,
`margin_kind_symbol` - wartość, którą wysłano. Nie ma wyszukiwania po procedurze: inFakt ignoruje
`q[margin_kind_eq]`.

Poza tym to faktura VAT: te same pola nabywcy i te same daty. Operacje to zestaw standardowy plus
**Mark Unpaid** i **Send Reminder** (jak przy fakturze końcowej) oraz **Get Next Number** - serię MAR obsługuje wspólne `/invoices/next_number.json?kind=margin`.
**Mark Paid** używa `/margin_invoices/{uuid}/paid.json`, które oznacza fakturę od razu i odpowiada
`{ uuid, number, status }`; trasa async daje dla faktur marża 404, więc Get Paid Status nie jest
oferowany. Linki udostępniania, szybkie płatności i załączniki zostają przy podstawowej fakturze VAT.

| Operacja | Opis |
|---|---|
| Create | Tworzy fakturę marża (asynchronicznie) |
| Get Async Status | Zamienia referencję zadania na gotową fakturę |
| Get | Pobiera fakturę marża po UUID |
| Get Many | Szuka po numerze, NIP-ie klienta, statusie lub zakresie dat |
| Update | Aktualizacja częściowa - wysyłane są tylko wypełnione pola |
| Delete | Usuwa fakturę marża |
| Get PDF | Pobiera PDF (zmienia status na wydrukowaną) |
| Send Email | Wysyła fakturę e-mailem (zmienia status na wysłaną) |
| Mark Accounted | Włącza fakturę do szkicu księgowego |
| Mark Paid | Oznacza fakturę marża jako zapłaconą, od razu |
| Mark Unpaid | Cofa zapłatę, od razu |
| Send Reminder | Wysyła klientowi e-mailem przypomnienie o zapłacie |
| Get Next Number | Zwraca kolejny wolny numer w serii MAR |
| Send to KSeF | Wysyła fakturę do KSeF przez `/margin_invoices` (asynchronicznie) |
| Download KSeF XML | Pobiera fakturę jako ustrukturyzowany XML, który inFakt wysyła do KSeF |

Create, Get, Get Many, Update, Mark Paid, Mark Unpaid, Send Reminder i Delete sprawdzono na koncie
produkcyjnym. Nie ma Cancel in KSeF: inFakt opisuje je tylko pod `/invoices`. Mark Accounted
jest odrzucany na opłaconej albo już zaksięgowanej marży, a node zgłasza odmowę jako błąd (niżej).

### Faktura OSS (`/oss_invoices`, seria OSS)

Faktura OSS rozlicza sprzedaż transgraniczną do konsumenta w innym kraju UE w procedurze One Stop
Shop. Ma własną kolekcję, własną kopertę (`oss_invoice`) i własny zestaw pól - z fakturą krajową
dzieli właściwie tylko pozycje.

Czego wymaga procedura i co node sprawdza, zanim zrobi to API:

- **Country** - docelowy kraj UE, dwuliterowy kod. Nie ma skąd go wziąć z kartoteki klienta:
  nabywcą jest konsument wpisany wprost na dokument.
- **Client First Name** i **Client Last Name** - wyłącznie B2C, nie ma tu firmy.
- **Sale Type** - tylko `service`. Towary rozlicza się inaczej, a node mówi to wprost, zamiast
  pozwolić API odpowiedzieć ogólną odmową.
- **Service Type** - `broadcasting`, `electronic` albo `telecommunications`.
- **Service Place Primary** - na jakiej podstawie ustalono miejsce świadczenia (adres rozliczeniowy,
  adres IP, karta SIM i tak dalej). Metoda dodatkowa jest opcjonalna.
- **Tax Rate** - stawka kraju docelowego jako liczba (19 dla DE, 20 dla FR, 21 dla ES). Nie polski
  symbol stawki - `zw` nie miałoby tu sensu. inFakt stosuje stawkę podaną na **pozycji**, nie na
  dokumencie, więc node przepisuje stawkę z dokumentu na każdą pozycję, która nie ma własnej. Bez
  tego faktura wystawiona ze stawką 19 wraca z VAT-em zero i kwotą brutto równą netto.

**Service Date** to moment opodatkowania OSS i trafia do inFaktu jako `service_date`; puste
oznacza, że inFakt przyjmie dzisiejszą datę. Nie może być w przyszłości - to sprawdza node, bo API
zgłasza to jako sam błąd walidacji. Data płatności nie może być późniejsza niż data usługi; to
sprawdza już sam inFakt.

| Operacja | Opis |
|---|---|
| Create | Tworzy fakturę OSS (asynchronicznie) |
| Get Async Status | Zamienia referencję zadania na gotową fakturę |
| Get | Pobiera jedną fakturę OSS po UUID |
| Get Many | Szuka po numerze, walucie, typie usługi albo zakresie dat wystawienia |
| Delete | Usuwa fakturę OSS |
| Get PDF | Pobiera PDF (oznacza jako wydrukowaną) |
| Send Email | Wysyła fakturę mailem (oznacza jako wysłaną) |
| Get Next Number | Zwraca kolejny wolny numer w serii OSS (`/oss_invoices/next_number.json`) |

**Nie ma wyszukiwania po kraju docelowym.** `q[country_eq]` to klucz, który inFakt rozpoznaje
i na który nic nie odpowiada - ani dla kodu ISO, ani dla nazwy polskiej, ani angielskiej -
a `q[country_code_eq]` i warianty to klucze nieznane, więc są ignorowane i odpowiedzią jest cała
kolekcja. Zamiast oferować filtr, który po cichu kłamie w jedną albo drugą stronę, node go nie ma:
wylistuj faktury i odfiltruj po polu `country` w workflow.

**Wyszukiwanie po rodzaju usługi przyjmuje nazwę, tak jak reszta formularza.** Warto powiedzieć,
dlaczego trzeba to pisać: akurat w tej kolekcji `q[service_type_eq]` jest kluczowany pozycją
w wyliczeniu, a nie wartością, którą zwraca dokument - `electronic` nie trafia w nic, a `1` trafia
w faktury elektroniczne. Node tłumaczy te trzy nazwy, więc wyszukiwanie zachowuje się jak
pozostałe; wartość nierozpoznaną przekazuje bez zmian.

**Nie ma Update, Mark Paid ani Mark Accounted.** inFakt odpowiada na te trzy operacje kodem 404
dla tej kolekcji, więc nie są oferowane - fakturę OSS zmienia się przez usunięcie i wystawienie
nowej. Korekty nie są jeszcze oferowane: inFakt opisuje je jako osobną kolekcję
`/corrective_oss_invoices`, której node nie obsługuje. `parent_id` wysłane do `/oss_invoices.json`
nie tworzy korekty - jest po cichu pomijane.

**Języki.** Send Email oferuje tylko polski i angielski: inFakt opisuje dla e-maila OSS te dwa
i odrzuca polski + angielski. Get PDF nadal oferuje polski + angielski, bo inFakt opisuje go dla PDF-a
OSS, ale obecnie odrzuca go komunikatem `Nieprawidłowy język dokumentu`.

### Raport fiskalny (`/fiscal_reports`, seria RO)

Raport fiskalny ujmuje utarg z kasy fiskalnej za dany okres jako jeden dokument księgowy. Nie ma
nabywcy ani płatności - sprzedaż rozliczono przy kasie - więc formularz jest krótki: data
wystawienia, opcjonalne uwagi i sumowane pozycje. Nie ma daty sprzedaży ani waluty: inFakt bez słowa
pomija obie w raporcie fiskalnym, podobnie w fakturze i dowodzie wewnętrznym.

Istota siedzi w pozycjach: jedna na stawkę VAT, każda z nazwą, symbolem stawki i kwotą **brutto**
w groszach. Brutto, nie netto - endpoint wycenia raport po wartości brutto i z niej liczy netto
oraz VAT, a pozycję z samą ceną jednostkową netto odrzuca komunikatem
`Cena netto musi być różna od zera`, który nie nazywa ani pozycji, ani pola. Node sprawdza to
wcześniej i mówi, której pozycji brakuje kwoty brutto.

| Operacja | Opis |
|---|---|
| Create | Tworzy raport fiskalny (asynchronicznie) |
| Get Async Status | Zamienia referencję zadania na gotowy raport |
| Get | Pobiera jeden raport po UUID |
| Get Many | Szuka po numerze, statusie albo zakresie dat wystawienia - filtr po dacie sprzedaży inFakt tu ignoruje |
| Update | Zmienia datę wystawienia albo uwagi |
| Delete | Usuwa raport |
| Mark Accounted | Włącza raport do szkicu księgowego |
| Get Next Number | Zwraca kolejny wolny numer w serii RO (`/fiscal_reports/next_number.json`) |

Brak PDF-u, maila i płatności jest zamierzony, a nie przeoczony: nie ma komu wysłać podsumowania
z kasy fiskalnej.

**Update zmienia datę i uwagi, a nie pozycje.** inFakt opisuje pozycje także przy aktualizacji, ale
odrzuca każdą wysłaną tam pozycję komunikatem `Stawka VAT nie może być pusta. Cena netto musi być
różna od zera.` - czy pozycja niesie samo brutto, netto, VAT i brutto, czy `id` pozycji już
istniejących (produkcyjne konto testowe, 2026-11-16). Raport z błędnymi pozycjami usuwa się
i wystawia ponownie. Mark Accounted odmawia kodem HTTP 200 i `success: false`, co node zamienia na
błąd, tak jak przy fakturach.

Trzy rzeczy w raporcie, który zwraca inFakt, warto znać, zanim workflow zacznie go czytać. Nagłówek
dokumentu niesie `net_price: 0` i `tax_price: 0` nawet wtedy, gdy `gross_price` jest poprawne,
a pozycje się sumują - sumy netto i VAT po prostu nie są agregowane, więc licz je z pozycji. Nazwy
pozycji wracają jako `BRAK` niezależnie od tego, co wysłano, bo raport fiskalny ich nie
przechowuje. A VAT siedzi w pozycji pod kluczem `vat_price`, nie pod `tax_price`, którego używają
pozostałe typy faktur.

### Utargi dzienne - w przygotowaniu

inFakt opisuje `/daily_revenues.json` (tworzenie, pobranie, lista, aktualizacja, usunięcie, PDF,
kolejny numer), ale node jeszcze go nie obsługuje. Typ pojawia się na liście i mówi to wprost
w formularzu, więc przepływy, które już go wybrały, zachowują swoją wartość.

### Faktura wewnętrzna (`/internal_invoices`, seria FW)

Fakturę wewnętrzną firma wystawia sama sobie: nie ma nabywcy ani płatności, więc w formularzu nie
ma klienta, metody płatności ani rachunku. To osobny zasób, a nie typ faktury, bo ma własną kolekcję
i własny zestaw operacji.

**Transaction Kind** jest wymagany i pochodzi z zamkniętej listy pięciu wartości: nieodpłatne
przekazanie towarów, sprzedaż bezrachunkowa, spis z natury dla celów VAT, zwrot ulgi na kasę
fiskalną oraz zakup nowego środka transportu z innego kraju UE. Node je wymienia i odrzuca cokolwiek innego, zanim wyśle
żądanie.

**Pozycja niesie stawkę VAT i wartość pozycji - nic więcej.** Wycenia się ją przez **Net Price**
albo **Gross Price** i każda z nich to wartość *całej* pozycji: resztę inFakt liczy ze stawki.
Celowo nie ma ceny jednostkowej ani ilości. Endpoint odrzuca pozycję wycenioną ceną jednostkową
netto komunikatem `Cena netto musi być różna od zera`, a ilość niczego nie mnoży - pozycja
z ilością 2 i ceną netto 100,00 to pozycja na 100,00. Nazwa, jednostka, PKWiU, GTU i rabat też
przepadają; pozycja wraca jako `BRAK` niezależnie od tego, co wysłano. Node wysyła wyłącznie stawkę
i wartość, więc formularz nie sugeruje niczego innego, i mówi, której pozycji czego brakuje.

| Operacja | Opis |
|---|---|
| Create | Tworzy fakturę wewnętrzną (asynchronicznie; *Wait For Completion* zwraca gotową fakturę) |
| Get Async Status | Zamienia referencję zadania na gotową fakturę |
| Get | Pobiera jedną fakturę wewnętrzną po UUID |
| Get Many | Szuka po numerze, statusie albo zakresie dat wystawienia |
| Update | Zmienia istniejącą fakturę wewnętrzną; pozycje zostają bez zmian |
| Delete | Usuwa fakturę wewnętrzną |
| Get Next Number | Zwraca kolejny numer w serii FW |
| Mark Accounted | Dołącza fakturę do szkicu księgowego |

**Nie ma wyszukiwania po rodzaju transakcji.** `q[transaction_kind_symbol_eq]` jest ignorowany jak
nieznany klucz - zwraca całą kolekcję nawet dla rodzaju, którego nie ma żaden dokument - a żaden
z wypróbowanych wariantów nie zachowuje się inaczej. Wylistuj faktury i odfiltruj po
`transaction_kind_symbol` w workflow.

Dokument zwracany przez inFakt ma ten sam kształt co raport fiskalny: `net_price` i `tax_price`
w nagłówku wynoszą `0`, nawet gdy `gross_price` jest poprawne, więc sumuj pozycje; VAT w pozycji
siedzi pod `vat_price`. PDF, e-mail i płatność dla tej kolekcji nie istnieją - nie ma komu wysłać
dokumentu ani czego opłacić.

### Dowód wewnętrzny (`/internal_evidences`, seria DW)

Dowód wewnętrzny ujmuje przychód w KPiR tam, gdzie nie ma faktury, z której można by go zaksięgować.
Nie ma pozycji: jeden opis, jedna kategoria, jedna kwota.

**Classification Symbol** jest wymagany i domyślnie ustawiony na `sold` (Sprzedaż). inFakt nie
publikuje listy kategorii, a `sold` to jedyna wartość, jaką udało się przez niego przepuścić -
dwadzieścia kilka innych zapisów, angielskich i polskich, wróciło z komunikatem
`Proszę wybrać kategorię dowodu wewnętrznego`. **Service Name** (opis) też jest wymagany.

**Kwota to Quantity x Unit Price, a wynik trafia do Total Price** - dokładnie te trzy wartości
dokument przechowuje. inFakt zapisuje je tak, jak przyszły, i żadnej ceny nie wylicza z drugiej,
więc dowód wysłany z samą ceną jednostkową ma sumę zero. Przy Create node uzupełnia brakującą
cenę z podanej i z ilości. Przy Update nie, bo nie zna ilości zapisanej już w dokumencie: zmieniając
kwotę, wyślij obie ceny. Ceny brutto i netto nie są oferowane - inFakt je przyjmuje i odrzuca,
co również zostawia dowód na zero.

| Operacja | Opis |
|---|---|
| Create | Tworzy dowód wewnętrzny (asynchronicznie; *Wait For Completion* zwraca gotowy dowód) |
| Get Async Status | Zamienia referencję zadania na gotowy dowód |
| Get | Pobiera jeden dowód po UUID |
| Get Many | Szuka po numerze, kategorii albo zakresie dat wystawienia |
| Update | Zmienia istniejący dowód |
| Delete | Usuwa dowód |
| Get PDF | Pobiera dowód jako plik PDF |
| Get Next Number | Zwraca kolejny numer w serii DW |

**Wyszukiwanie po kategorii przyjmuje symbol.** Tak jak rodzaj usługi w OSS,
`q[classification_symbol_eq]` jest kluczowany pozycją kategorii, a nie jej nazwą: `sold` nie trafia
w nic, `7` trafia w dowody sprzedaży. Node tłumaczy `sold`; każdą inną wartość przekazuje bez zmian,
więc znany numer nadal działa. **Nie ma wyszukiwania po statusie** - `q[status_eq]` nie trafiał
w nic dla `draft`, nawet gdy wszystkie dowody były szkicami, a żadna liczba nie wypadła lepiej.

Nie ma e-maila, płatności ani Mark Accounted: inFakt nie udostępnia żadnej z tych operacji dla tej
kolekcji.

### Produkt (`/products`)

Produkt to wpis w katalogu - towar albo usługa, którą fakturujesz często - więc nazwę, jednostkę,
stawkę VAT i cenę wpisuje się raz i później po nią sięga. CRUD jest tu synchroniczny: bez
referencji zadania i bez odpytywania o status.

| Operacja | Opis |
|---|---|
| Create | Tworzy produkt; wymagana jest tylko nazwa |
| Get | Pobiera jeden produkt po UUID |
| Get Many | Szuka po nazwie albo stawce VAT; ze stronicowaniem albo *return all* |
| Update | Aktualizacja częściowa - wysyłane są tylko wypełnione pola |
| Delete | Usuwa produkt |

**Produkty są kluczowane UUID-em**, inaczej niż klienci, którzy mają numeryczne ID. Weź `uuid`
z odpowiedzi Create albo Get Many. Leżące obok `id` też działa - `/products/:id` przyjmuje jedno
i drugie - ale `uuid` jest kluczem udokumentowanym i na nim warto budować przepływ.

**Ceny są w groszach** i odpowiadają pozycji faktury: `unit_net_price` to cena sprzedaży,
`purchase_unit_net_price` cena zakupu. `discount` jest procentem.

**VAT Exemption Reason ID** przyjmuje `id` wpisu z *Dictionary > VAT Exemption Reasons*, a nie
wypisaną podstawę prawną. Tekst inFakt zapisuje bez słowa jako `0`, czyli brak podstawy, więc
node przyjmuje tylko liczbę.

**Get Many dopasowuje nazwę luźno, a stawkę VAT dokładnie** - `q[name_cont]` po nazwie,
`q[tax_symbol_eq]` po stawce - więc *Search By: Name* z `konsult` znajdzie "Konsultacje",
a *Search By: Tax Symbol* oczekuje samego symbolu, na przykład `23` albo `zw`.

**Wyszukiwanie po stawce przyjmuje symbol, a nie liczbę, którą trzyma inFakt.** Tak jak rodzaj
usługi w OSS, `q[tax_symbol_eq]` jest kluczowany pozycją stawki w wyliczeniu inFaktu: `23` nie
trafia w nic, `7` trafia w produkty ze stawką 23%. Node tłumaczy zmapowane symbole - `22`, `7`,
`3`, `0`, `np`, `zw`, `23`, `8`, `5` - a każdą inną wartość przekazuje bez zmian, więc znana
liczba nadal działa. `oo` (odwrotne obciążenie) nie odpowiada żadnej liczbie, więc wyszukiwanie
po nim kończy się komunikatem, a nie pustym wynikiem.

### Stawka VAT (`/vat_rates`)

Stawki VAT, które zna inFakt, jako dane słownikowe. Kolekcję utrzymuje inFakt i jest ona tylko do
odczytu - nie ma tu czego tworzyć, zmieniać ani usuwać.

| Operacja | Opis |
|---|---|
| Get Many | Zwraca stawki VAT; ze stronicowaniem albo *return all* |

Każdy wpis ma `symbol` (`23`, `8`, `zw`, ...), `name`, `rate` jako tekst w rodzaju `"23.0"` oraz
daty `valid_from` i `valid_until`, które go ograniczają. Symbol jest tym, czego pozycje faktury
i produktu oczekują w `tax_symbol`, więc to jest lista do odczytania, gdy stawka ma być wybrana
w przepływie, a nie wpisana ręcznie. Stawki, które wygasły, nadal są na liście, z ustawionym
`valid_until` - filtruj po nim, jeśli chcesz tylko to, co obowiązuje dzisiaj.

### Stawka VAT OSS/MOSS (`/moss_vat_rates`)

Stawki, którymi może być obciążona faktura OSS, po jednym wpisie na kraj i stawkę, w sumie około
osiemdziesiąt w całej Unii. Tylko do odczytu, tak jak lista krajowa.

| Operacja | Opis |
|---|---|
| Get Many | Zwraca stawki OSS/MOSS; ze stronicowaniem albo *return all* |

Każdy wpis ma `country`, `value` jako liczbę oraz `reduced`, które odróżnia stawkę obniżoną od
podstawowej. Faktura OSS przyjmuje `tax_rate` jako liczbę, a nie symbol, więc wartość stąd trafia
wprost na fakturę - o to właśnie chodzi, bo node nie wie, ile w tym roku wynosi stawka w Irlandii,
i nie wie tego także osoba budująca przepływ.

Ta kolekcja czyta się uprawnieniem `api:invoices:read`, a nie własnym.

### Konto Bankowe (`/bank_accounts`)

Konta bankowe w profilu firmy - te, na które faktura płatna przelewem kieruje nabywcę. CRUD jest
tu synchroniczny: bez numeru zadania i bez odpytywania. Klucz potrzebuje osobnych zakresów
`api:sensitive:bank_accounts:read` / `write`.

| Operacja | Opis |
|---|---|
| Create | Dodaje konto; wymagane są `account_number` i `bank_name` |
| Get | Pobiera jedno konto po ID |
| Get Many | Listuje konta albo wyszukuje po nazwie banku lub walucie; ze stronicowaniem albo *return all* |
| Update | Częściowa aktualizacja - wysyłane są tylko wypełnione pola |
| Delete | Usuwa konto |

**Konta bankowe mają numeryczne ID**, tak jak klienci. Weź `id` z odpowiedzi Create albo Get Many;
wyrażenie, które przekazuje je jako liczbę, jest przyjmowane bez zmian.

**Pola opcjonalne** to `swift`, `currency` (ISO 4217, np. `PLN` albo `EUR`), `custom_name` jako
własna etykieta oraz `default`. **Set as Default jest wysyłane wyłącznie jako `true`** -
pozostawienie go wyłączonym przy Update nie odbiera statusu domyślnego kontu, które już go ma.

**Get Many dopasowuje nazwę banku luźno, a walutę dokładnie** - `q[bank_name_cont]` i
`q[currency_eq]` - i przyjmuje opcjonalne **Order**, np. `bank_name asc`.

To właśnie tego konta potrzebuje faktura z `payment_method: transfer`: bez niego w profilu inFakt
odrzuca fakturę przelewową.

### Słownik (kody GTU, kraje, stawki ryczałtu, zwolnienia z VAT)

Listy referencyjne tylko do odczytu, utrzymywane przez inFakt. Najpierw wybierz **Dictionary**,
potem operację.

| Słownik | Operacje | Endpoint |
|---|---|---|
| GTU Codes | Get Many, Get Selected | `/gtus.json`, `/gtus/selected.json` |
| Countries | Get Many | `/countries.json` |
| Flat Rates | Get Many | `/flat_rates.json` |
| VAT Exemption Reasons | Get Many | `/vat_exemptions.json` |

**Get Many** zwraca wszystkie wpisy, ze stronicowaniem albo *return all*. **Get Selected** istnieje
tylko dla kodów GTU i zwraca te włączone na tym koncie - krótką listę, której faktycznie oczekuje
się na pozycji JPK_V7, a nie pełną klasyfikację.

Kraje mają dwuliterowe kody ISO 3166-1, czyli postać, której oczekuje każde pole `country` w tym
node. Stawki ryczałtu to symbole dostępne dla podatnika na ryczałcie. Podstawy zwolnienia z VAT
(`id`, `description`, `legal_basis_rule`, `legal_basis_source`) wskazuje po `id` faktura z
pozycjami `zw`.

Wszystkie cztery czytają się uprawnieniem `api:invoices:read`.

### Koszt (`/documents/costs`)

Pierwszy zasób spoza przychodów: wybierz **Resource: Cost**. Kolekcja
obejmuje wszystko po stronie kosztów - wysłane pliki (`kind: document_scan`), zaksięgowane koszty
i kosztowe dowody wewnętrzne - a Get Many zwraca je wszystkie.

| Operacja | Opis |
|---|---|
| Upload | Wysyła plik z przychodzącego pola binarnego; zwraca nowy dokument z jego `uuid` |
| Get | Pobiera jeden koszt po UUID, razem z `attachments` |
| Get Many | Listuje kolekcję zawężoną przez **Filters** i posortowaną według **Order**; ze stronicowaniem albo *return all* |
| Download File | Zwraca pliki dołączone do kosztu jako dane binarne |

**Upload tworzy plik, a nie zaksięgowany koszt.** Powstaje `document_scan` - załącznik, który
czeka w inFakcie na odczytanie i zaksięgowanie. Wskaż w **Input Binary Field** właściwość, w której
leży plik (`data` po *Read/Write Files from Disk* albo po pobraniu przez *HTTP Request*); wychodzi
pod własną nazwą albo pod **File Name**, jeśli ją podasz. Wynik zawiera `uuid`, gotowe dla Get
albo Download File.

**Upload, którego inFakt nie przyjął, zatrzymuje node.** inFakt odpowiada `201` nawet wtedy, gdy
nie dostał żadnego pliku, zwracając jedynie pustą listę - dlatego node sprawdza tę listę i kończy
się komunikatem, zamiast zgłaszać dokument, który nie istnieje.

**Download File** odczytuje koszt i pobiera każdy dołączony plik: pierwszy trafia do pola
binarnego `data`, kolejne do `data_1`, `data_2`. Koszt bez pliku kończy się błędem, który to
nazywa. Pliki pochodzą z podpisanych linków do magazynu plików, więc klucz API inFaktu nigdy nie
jest do nich dołączany.

**Filtry w Get Many** to te, które inFakt opisuje dla tej kolekcji: wyszukiwanie naraz po
sprzedawcy, NIP-ie, numerze i opisie; fragmenty nazwy sprzedawcy, NIP-u sprzedawcy, numeru, opisu
i kategorii; zakresy dat wystawienia, otrzymania, terminu płatności, utworzenia i zaksięgowania;
granice kwoty netto i brutto w groszach; waluty (lista rozdzielona przecinkami) i jedna kategoria;
status płatności i status księgowy; to, czy koszt ma notatki; oraz to, że ma załączniki. Payment
Status i Accounting Status razem zwracają koszt pasujący do obu - inFakt opisuje którykolwiek, ale
łączy je przez AND. Na wartość filtra, której nie umie odczytać, inFakt odpowiada całą listą, więc
node odrzuca datę w innym formacie niż `YYYY-MM-DD`, zamiast ją wysłać. Z tego samego powodu
odrzuca With Attachments = No, które inFakt pomija, i więcej niż jedną kategorię, na którą inFakt
odpowiada błędem serwera. Filtr ustawiony wyrażeniem jest odczytywany według znaczenia: kwota
jako liczba albo cyfry w tekście (`"5000"`), status jako lista, jeden status albo kilka rozdzielonych
przecinkami, With Notes i With Attachments jako `true`/`false` albo to samo w tekście. Status jest
dopasowywany do wartości z formularza bez względu na wielkość liter (`UNPAID` to `unpaid`). Każda inna
wartość jest odrzucana, a nie pomijana. Rodzaju, typu dokumentu i źródła nie ma:
inFakt opisuje te filtry, ale nie wartości, które przyjmują.

Koszty wymagają własnych uprawnień: `api:costs:read` dla Get, Get Many i Download File oraz
`api:costs:write` dla Upload.

### Księgowość (JPK V7, PIT, ZUS)

Wybierz **Resource: Accounting**, potem **Accounting Type**. To
dokumenty, które księgowość inFaktu tworzy dla konta - node je odczytuje i potrafi oznaczyć jako
opłacone, ale nie może ich wygenerować: inFakt tworzy je według własnego harmonogramu.

| Accounting Type | Endpoint |
|---|---|
| JPK V7 | `/saf_v7_files` |
| PIT (Income Tax) | `/income_taxes` |
| ZUS (Insurance Fee) | `/insurance_fees` |

| Operacja | Opis |
|---|---|
| Get Many | Listuje dokumenty wybranego typu, od najnowszego okresu albo w podanym **Order** (np. `period asc`); ze stronicowaniem albo *return all* |
| Get | Pobiera jeden dokument po numerycznym **Record ID** |
| Mark Paid | Oznacza dokument jako opłacony |

**Mark Paid zmienia prawdziwy stan płatności** - zaliczka PIT albo składka ZUS jest potem widoczna
jako rozliczona - więc podłączaj go do płatności, która faktycznie nastąpiła, a nie do przebiegu
testowego.

**ZUS jest oznaczany jako opłacony w całości.** Node nie wysyła kwot - dokumentacja API nie
podaje dla nich pól - a inFakt oznacza wszystkie składki miesiąca jako
opłacone w pełnej wysokości. Częściowej zapłaty nie da się oznaczyć z node'a. Miesiąc
już opłacony inFakt odrzuca komunikatami *Składka nie może zostać oznaczona jako opłacona.*
i *Proszę podać kwotę przynajmniej jednej składki.* JPK V7 przechodzi bez treści żądania, także
gdy plik jest już opłacony. Obie odpowiedzi są puste, więc node zwraca
`{ recordId, markedPaid: true }`.

**Sekcję trzeba najpierw skonfigurować.** Dopóki dane księgowe konta nie są uzupełnione, inFakt
odrzuca wszystkie trzy typy kodem `403` i komunikatem *Uzupełnij dane księgowe aby zobaczyć
zawartość tej sekcji.* Node przekazuje ten powód, zamiast obwiniać klucz API; po uzupełnieniu
danych w inFakcie ten sam przepływ zaczyna działać.

Uprawnienia: `api:accounting:read` dla Get Many i Get, `api:accounting:write` dla Mark Paid.

### KSeF

Wybierz **Resource: KSeF**. Te operacje dotyczą integracji konta z KSeF
2.0 jako całości; wysyłka pojedynczej faktury i pobranie jej XML zostają przy zasobie Invoice.
Trasy KSeF 1.0 pod `/ksef` są wyłączone - odpowiadają `410` - więc node korzysta wyłącznie z
`/ksef2`.

| Operacja | Endpoint | Opis |
|---|---|---|
| Check Integration | `GET /ksef2/integration.json` | Czy konto jest zintegrowane z KSeF i kiedy ostatnio pobrano faktury: `{ active, incomes_last_fetched_at, costs_last_fetched_at, last_check_at }` |
| Import Incomes | `GET /ksef2/import/incomes.json` | Listuje faktury w KSeF, w których konto jest sprzedawcą |
| Import Costs | `GET /ksef2/import/costs.json` | Listuje faktury w KSeF, w których konto jest nabywcą |
| Import by KSeF Number | `GET /ksef2/import/{ksefNumber}.json` | Jedna faktura po numerze KSeF, jako tekst XML lub HTML albo binarny PDF |
| Get Document Status | `GET /ksef2/documents/{uuid}/status.json` | Status wysyłki faktury z inFaktu do KSeF: `pending`, `sent`, `success` (z `ksef_number`) albo `error` |
| Send Batch | `POST /ksef2/documents/send.json` | Wysyła kilka faktur z inFaktu w jednym zapytaniu |

**Konto trzeba najpierw zintegrować z KSeF** - certyfikatem, w aplikacji inFakt; API tego nie
zrobi. Do tego czasu każda operacja poza Check Integration kończy się odmową *Brak aktywnej
integracji z KSeF na koncie użytkownika.* albo *Integracja z KSeF nie jest aktywna.*, którą node
przekazuje dalej.

**Import listuje, nie importuje.** Mimo nazwy Import Incomes i Import Costs tylko listują to, co
jest w KSeF - metadane, takie jak `ksef_number`, numer, strony i kwoty - i niczego nie tworzą w
inFakcie. Samą fakturę daje *Import by KSeF Number* i nie musi ona istnieć w inFakcie. Kwoty są tu
napisami dziesiętnymi (`"3745.00"`), nie groszami.

**Listowanie importu wymaga zakresu dat i kolejności.** inFakt odrzuca listę bez *Invoice Date
From*, *Invoice Date To* i kolejności, choć dokumentacja opisuje je jako opcjonalne, więc node
wymaga wszystkich trzech. Daty w formacie `YYYY-MM-DD`; znacznik czasu ISO z wyrażenia też działa.

**Sześć zapytań importu na godzinę.** inFakt pozwala na sześć zapytań na godzinę łącznie dla
Import Incomes i Import Costs. *Return All* pobiera po 250 faktur na zapytanie, żeby zużyć ich jak
najmniej. Node liczy własne zapytania i po wyczerpaniu limitu od razu kończy się błędem z
informacją, za ile zwolni się miejsce - zamiast czekać, co mogłoby trwać godzinę. Licznik jest
osobny dla każdej instancji n8n; inFakt liczy wszystkich klientów korzystających z konta, więc jego
odmowa może przyjść wcześniej. Import by KSeF Number nie wlicza się do tych sześciu, ale każde
wywołanie pobiera plik z KSeF, który ma własne limity (8 na sekundę, 16 na minutę, 64 na godzinę).

**Send Batch odpowiada osobno dla każdego dokumentu.** Odpowiedź ma kod `207` i listę `entities`,
po jednym wpisie na fakturę, każdy z własnym `status` - dokument, którego KSeF nie przyjmie, ma
status `rejected` i nie przerywa node'a. Rozgałęź workflow po tych wpisach.

**Cancel Export nie jest dostępny.** `POST /ksef2/cancel_export.json` istnieje, ale nie ma go w
dokumentacji inFaktu, a klucze API dostają `403 Nie masz uprawnień do wykonania tej operacji.`

**Import by KSeF Number nietypowo zgłasza brak integracji.** Tam, gdzie inne trasy dają zwykły
komunikat, ta odpowiada jednoelementową tablicą z błędem zapisanym jako wydruk hasha Ruby. Node
pokazuje go tak, jak przyszedł; powód - *Brak aktywnej integracji z KSeF* - jest na jego początku.

Uprawnienia: `api:invoices:read` dla Check Integration, importów i Get Document Status,
`api:invoices:write` dla Send Batch.

## Wyzwalacze

Pakiet zawiera węzły wyzwalające, obok węzła akcji `inFakt`.

### inFakt Trigger (webhook)

Uruchamia przepływ, gdy inFakt wyśle zdarzenie webhooka. inFakt nie ma API do rejestrowania
webhooków, więc adres wpisuje się ręcznie:

1. Dodaj **inFakt Trigger** do przepływu i aktywuj przepływ. n8n pokaże Production URL.
2. W inFakt otwórz *Ustawienia - Inne opcje - Webhooki* (`app.infakt.pl/app/webhooki`), dodaj
   webhook z tym adresem i wybierz zdarzenia.
3. Kliknij **Zweryfikuj**. inFakt wysyła losowy `verification_code` i aktywuje webhook, gdy ten sam
   kod wróci w odpowiedzi - węzeł odpowiada na to sam, bez uruchamiania przepływu.

Adres nie zmienia się przy edycji i zapisie przepływu w edytorze. Usunięcie i ponowne dodanie węzła,
jego skopiowanie albo import przepływu daje nowy adres, a stary w inFakt odpowiada 404 - wpisz
tam nowy.

| Zdarzenie | Kiedy |
|---|---|
| `draft_invoice_created` | Utworzono fakturę (szkic) |
| `invoice_paid` | Fakturę oznaczono jako zapłaconą |
| `invoice_deleted` | Usunięto fakturę |
| `async_invoice_creation_success` | Utworzono fakturę zleconą przez API asynchroniczne |
| `async_invoice_paid_success` | Mark Paid przez API asynchroniczne się powiódł - inFakt to wysyła, choć nie ma tego na liście |
| `async_invoice_creation_error` | API asynchroniczne nie utworzyło faktury |
| `send_to_ksef_success` | Faktura trafiła do KSeF |
| `send_to_ksef_error` | Wysyłka faktury do KSeF nie powiodła się |

**Events** zawęża, co uruchamia przepływ, po dokładnej nazwie; puste przyjmuje wszystko, co wyśle
inFakt. Zdarzenie pominięte i tak dostaje odpowiedź 200 - inFakt ponawia wysyłkę do skutku (200 lub
201), po 6 nieudanych próbach wysyła e-mail do konta, a po 11 wyłącza webhook.

Każde zdarzenie to jeden element, w postaci od inFaktu: `event` (`name`, `uuid`, `created_at`,
`retry_counter`) i `resource`. Przy opcji *bez danych poufnych* w inFakt `resource` zawiera tylko
`uuid` dokumentu - resztę pobierz węzłem akcji.

**Sekret podpisu** (wymagany dla zdarzeń): sekretny klucz ze szczegółów webhooka w inFakt -
gdy webhook już tam istnieje, skopiuj go do poświadczenia **inFakt Webhook API** i wybierz je
w węźle. n8n szyfruje go jak każde poświadczenie. inFakt podpisuje każdą wysyłkę nagłówkiem
`X-Infakt-Signature`, czyli szesnastkowym HMAC-SHA256 surowej treści
([pomoc inFakt](https://pomoc.infakt.pl/hc/pl/articles/14603458812818-Jak-aktywowa%C4%87-dodany-webhook)). Dopóki poświadczenie nie
jest ustawione, każde zdarzenie dostaje 401 i niczego nie uruchamia, a weryfikacja (Zweryfikuj)
nadal dostaje odpowiedź, żeby dało się skonfigurować webhook; żądanie z niezgodnym podpisem jest
odrzucane tak samo. Spacje i znak nowej linii wklejone wokół sekretu są pomijane. Zdarzenie,
którego `event.uuid` było już przyjęte w ostatnich 7 dniach - powtórzona wysyłka - dostaje 200
i niczego nie uruchamia; tak samo zdarzenie, którego `event.created_at` jest starsze, bo węzeł nie
umie już stwierdzić, czy było obsłużone. Gdyby zdarzenie przyszło bez `event.uuid`, węzeł rozpozna
jego ponowienia po treści. Lista obejmuje ostatnie 1000 zdarzeń; na koncie z większą liczbą w 7 dni
powtórka starszego uruchomiłaby workflow ponownie. n8n trzyma listę w pamięci; restart może
zapomnieć zdarzenia przyjęte tuż przed nim, a przy kilku procesach webhooków (queue mode) każdy ma
własną. Tam, gdzie
powtórzone zdarzenie szkodzi - drugi e-mail, drugie księgowanie - niech krok po triggerze też
sprawdza `event.uuid`.

**Przejście z wersji 1.** Pierwsza wersja węzła trzymała sekret w polu **Signing Secret** węzła,
które n8n zapisuje bez szyfrowania razem z przepływem i dołącza do każdego eksportu. Przepływy
zbudowane na niej działają dalej i pokazują komunikat. Żeby przejść: utwórz poświadczenie inFakt
Webhook API z tym samym sekretem, dodaj nowy węzeł inFakt Trigger, wybierz poświadczenie, podłącz
go w miejsce starego i usuń stary węzeł. Nowy węzeł ma nowy adres, więc wpisz go w inFakt i kliknij
ponownie Zweryfikuj. Jeśli stare eksporty mogły trafić do innych osób, wygeneruj w inFakt nowy
sekret.
inFakt publikuje też adresy IP, z których wysyła webhooki, do filtrowania na poziomie sieci.

### inFakt Polling Trigger

Odpytuje `/invoices.json` według harmonogramu ustawionego w n8n i emituje każdą fakturę utworzoną
od poprzedniego odpytania, od najstarszej. Sortuje po `id`, nie po domyślnej dacie wystawienia:
fakturę można wystawić z datą wsteczną, a identyfikatory tylko rosną.

- **Pierwsza aktywacja** zapamiętuje najnowszą fakturę jako punkt startowy i nic nie emituje -
  historia nie jest odtwarzana.
- **Każda strona zaczyna się po ostatniej odczytanej fakturze** (`q[id_gt]`, od najstarszej), więc
  faktura utworzona w trakcie przeglądania nie zostanie wyemitowana dwa razy ani pominięta. Jedno
  odpytanie czyta do 2000 faktur; większa zaległość wychodzi w kolejnych odpytaniach, a punkt
  startowy przesuwa się tylko za to, co zostało wyemitowane.
- **Tylko nowe faktury.** inFakt nie oferuje filtra `updated_at`, więc zapłata, usunięcie czy wynik
  KSeF dla istniejącej faktury nie zostaną zauważone - do tego służy wyzwalacz webhookowy.
- Ręczne uruchomienie w edytorze pokazuje najnowszą fakturę jako próbkę i nie przesuwa punktu
  startowego.

Zakres: `api:invoices:read`.

## Przykładowe Workflow

Gotowe do zaimportowania workflow są w [`n8n_example/`](../n8n_example/) (n8n → *Import from File*).
Każdy zaczyna się notatką z opisem, co robi i co zmienić; po imporcie wybierz poświadczenie
**inFakt API** w każdym węźle inFakt. Wszystkie zostały uruchomione na sandboksie inFaktu na
fikcyjnych danych.

| Workflow | Co robi |
|---|---|
| VAT invoice with PDF by email | Wystawia fakturę VAT i zleca inFaktowi wysłanie jej klientowi e-mailem, z gałęziami błędu dla wystawienia i dla wysyłki |
| Client upsert by NIP | Szuka klienta po NIP i aktualizuje jego dane albo zakłada nowego, gdy go nie ma |
| New invoice notification (webhook) | Startuje z webhooka `draft_invoice_created`, pobiera fakturę i składa powiadomienie |
| Advance invoice issued and sent | Wystawia fakturę zaliczkową i zleca inFaktowi wysłanie jej e-mailem |
| Mark invoice paid by number | Znajduje fakturę VAT po numerze z wyciągu bankowego i oznacza ją jako zapłaconą; Mark Paid zwraca fakturę ze statusem `paid` |
| Send to KSeF with integration check | Wysyła fakturę do KSeF, gdy konto ma aktywną integrację, a gdy nie ma - kończy się czytelnym komunikatem |
| Cost document upload | Wgrywa dokument kosztowy jako plik i odczytuje utworzony koszt |
| Invoice with items from Services JSON | Buduje pozycje w węźle Code, wystawia fakturę i porównuje sumę netto z zapisaną przez inFakt |

Dwie ścieżki nie zostały uruchomione na sandboxie. Gałąź wysyłki do KSeF wymaga aktywnej
integracji KSeF: dokumentacja inFaktu mówi, że sandbox wysyła faktury do testowego KSeF, ale konto
sandboxowe, na którym uruchamiano te przepływy, zwraca z Check Integration `active: false`
(2026-11-16). Płatność przelewem wymaga konta bankowego na profilu firmy.

## Bezpieczeństwo

Co node gwarantuje i dwa ustawienia, których nie może zrobić za ciebie.

- **Klucz API trafia wyłącznie do nagłówka `X-inFakt-ApiKey`**, nigdy do adresu ani parametrów
  zapytania, a pole poświadczenia jest maskowane w UI n8n.
- **Klucz dostają tylko dwa hosty**: `https://api.infakt.pl` i `https://api.sandbox-infakt.pl`,
  zależnie od pola Environment w poświadczeniu. Każde żądanie node'a jest z nimi porównywane,
  zanim zostanie dołączone poświadczenie; wszystko inne - inny host, zwykłe `http`, podobnie
  wyglądająca nazwa - jest odrzucane. Pliki kosztów są pobierane z linków pre-signed bez klucza i tylko
  z publicznego hosta `https` - nigdy z adresu IP ani nazwy lokalnej.
- **Identyfikator nie zmieni wywoływanego endpointu.** Id, UUID, numery KSeF i referencje zadań
  mogą zawierać tylko litery, cyfry, `-` i `_`; wszystko inne (`../clients/1`, `abc/paid`) jest
  odrzucane, zanim żądanie wyjdzie. To ważne zwłaszcza wtedy, gdy pola wypełnia agent AI.
- **Komunikaty błędów nie zawierają danych osobowych, które node umie rozpoznać.** Adresy e-mail,
  NIP i unijne numery VAT, PESEL, numery telefonów i kont bankowych (także zagraniczne IBAN-y) są
  maskowane; gdy node pokazuje surową odpowiedź inFaktu, wartości pól z danymi osobowymi są
  usuwane, a zostają tylko ich nazwy. Wartość z Twoich danych, którą node cytuje w komunikacie,
  jest maskowana i skracana do 20 znaków. Imion, nazwisk i adresów w wolnym tekście komunikatów
  inFaktu nie da się znaleźć wzorcem i nie są maskowane. Odpowiedź API nie jest dołączana do
  błędu node'a. Jedyne wpisy w logu, jakie node robi, to wpisy Polling Triggera
  o zaległości zostawionej na kolejne odpytanie albo o filtrze id, którego inFakt nie zastosował,
  bez żadnych danych.
- **Trigger webhooka startuje tylko na podpisanych zdarzeniach.** Dopóki poświadczenie inFakt Webhook API nie
  jest ustawiony, każde zdarzenie dostaje 401; odpowiedź dostaje tylko weryfikacja (Zweryfikuj).
- **Paczka nie ma zależności runtime.**

**Do ustawienia na instancji n8n:**

1. **Allowed HTTP Request Domains** na poświadczeniu inFakt API. n8n dodaje operację *Custom API
   Call*, która otwiera jego własny węzeł HTTP Request z tym poświadczeniem - takie żądanie nie
   przechodzi przez kod node'a, więc opisane wyżej sprawdzanie hosta go nie zatrzyma, a klucz
   trafi pod dowolny wpisany tam adres. Ustaw w poświadczeniu **Specific Domains:
   `api.infakt.pl, api.sandbox-infakt.pl`** albo **None**, jeśli nikt nie potrzebuje Custom API Call.
2. **Retencja danych wykonań.** n8n zapisuje dane wejściowe i wyjściowe każdego wykonania -
   faktury, klientów, adresy. Jak długo je trzyma, ustawia się na instancji
   (`EXECUTIONS_DATA_PRUNE`, `EXECUTIONS_DATA_MAX_AGE`) i w workflow (*Save successful production
   executions*). Przechowuj tylko tyle, ile pozwala twoja polityka ochrony danych.

## Znane Ograniczenia

Czego node nie potrafi, zebrane w jednym miejscu. Większość punktów jest wyjaśniona w sekcji
zasobu, którego dotyczą; ta lista służy do sprawdzenia, zanim workflow zostanie zbudowany wokół operacji.

**Nieoferowane przez API inFakt** - node je pomija, zamiast oferować operację, która nie może się
udać:

| Zasób | Brakuje | Zamiast tego |
|---|---|---|
| Faktura OSS | Update, Mark Paid, Mark Accounted | Usuń i wystaw ponownie |
| Raport fiskalny | PDF, e-maila, płatności, korekt | Usuń i wystaw ponownie |
| Faktura wewnętrzna | PDF, e-maila, płatności, korekt | Usuń i wystaw ponownie |
| Dowód wewnętrzny | E-maila, płatności, Mark Accounted | - |
| Księgowość | Generowania JPK V7, PIT i ZUS | inFakt tworzy je według własnego harmonogramu |
| KSeF | Cancel Export - nieudokumentowany i odrzucany dla kluczy API | - |

**Opisane przez inFakt, jeszcze nieobsługiwane przez node:**

| Zasób | Brakuje | Zamiast tego |
|---|---|---|
| Faktura OSS | Korekt (`/corrective_oss_invoices`) | Usuń i wystaw ponownie |
| Utargi dzienne | Wszystkich operacji (`/daily_revenues`) | *Custom API Call* z poświadczeniem inFakt API |
| Konto | Danych konta (`GET /account/details.json`) - node wywołuje je tylko przy teście poświadczenia | *Custom API Call* z poświadczeniem inFakt API |

**Poza zakresem** - opisane przez inFakt i świadomie pominięte; dostępne przez *Custom API Call*
albo w aplikacji inFakt:

| Obszar | Operacje |
|---|---|
| Zaliczka marża, końcowa marża i korekta marży | Wszystkie operacje `/margin_advance_invoices`, `/margin_final_invoices` i `/corrective_margin_invoices` - podstawowa faktura marża jest obsługiwana |
| Podatki | Podatek VAT, VAT UE i ujednolicony VAT, KPiR, oznaczenie pliku JPK V7 jako wysłanego |
| Operacje zbiorcze na kosztach | Opłacenie, cofnięcie opłacenia i usunięcie wielu kosztów, notatki, kategoria dla wielu, nazwa pliku, pobranie wielu |
| Drobne | Zbiorczy PDF, potwierdzenie odbioru korekty, załączniki faktury końcowej i marży, słowniki rodzajów transakcji i oznaczeń dokumentów przychodowych, pojedyncze wpisy słowników (kraj, kod GTU albo podstawa zwolnienia po ID) oraz stawki VAT i podstawy zwolnienia z VAT wybrane na koncie |

**Oferowane, ale odrzucane przez inFakt:**

- **Mark Accounted** jest odrzucany na opłaconej fakturze oraz na już zaksięgowanej proformie
  albo marży. Marża odpowiada kodem HTTP 200 i `success: false`, co node zamienia na błąd z numerem
  dokumentu; rodzina VAT odpowiada błędem tłumaczenia po stronie inFaktu, który ukrywa powód.
- **Quick Payment Create** na fakturze VAT odrzuca konto.
- **Update raportu fiskalnego** z pozycjami: inFakt odrzuca każdą wysłaną pozycję, więc node
  zmienia tylko datę i uwagi.
- **Mark Paid** na proformie: inFakt odpowiada 404, jakby faktury nie było. Node sprawdza
  dokument i mówi, że proformy nie oznacza się jako opłaconej.
- **Mark Paid dla ZUS** oznacza cały miesiąc jako opłacony w pełnej wysokości; dokumentacja API
  nie opisuje pól do częściowej zapłaty. Miesiąc już opłacony inFakt odrzuca. Mark Paid dla
  JPK V7 działa.

**Warunki po stronie konta:**

- **Księgowość** odpowiada `403`, dopóki dane księgowe konta nie są uzupełnione.
- **KSeF** wymaga aktywnej integracji z KSeF na koncie; bez niej wysyłka jest odrzucana z powodem
  podanym przez inFakt. Pobranie XML KSeF działa niezależnie od tego.
- **Importy KSeF** są ograniczone do sześciu żądań na godzinę; po przekroczeniu node od razu
  kończy się błędem z liczbą minut do odczekania, zamiast czekać.
- **Send Email** wysyła przez inFakt, który wysyła najwyżej 3000 e-maili dziennie z konta płatnego
  i 20 z bezpłatnego. Workflow wysyłający faktury hurtowo powinien zmieścić się w tym limicie.

## Obsługa Błędów

| Status HTTP | Komunikat                                                                      |
| ----------- | ------------------------------------------------------------------------------ |
| 400         | Nieprawidłowe żądanie, ze szczegółem zwróconym przez API.                      |
| 401         | Brakujący zakres klucza, gdy inFakt go podaje; inaczej zły klucz API albo brak zakresu. |
| 402         | Plan konta inFakt nie obejmuje tego żądania.                                   |
| 403         | Powód podany przez inFakt, a gdy go brak - klucz API nie ma wymaganego zakresu. |
| 404         | `<Zasób>` nie znaleziono (Klient, Faktura, Załącznik).                         |
| 406         | inFakt odrzucił żądany format odpowiedzi.                                      |
| 422         | Błąd walidacji, ze szczegółem zwróconym przez API.                             |
| 423         | `<Zasób>` jest zablokowany i nie można go zmienić.                             |
| 429         | Przekroczony limit zapytań - node już ponawiał, odczekaj przed kolejnym uruchomieniem. |
| 5xx         | Błąd API inFakt. Spróbuj ponownie później.                                     |

**Ponawianie.** 429 jest ponawiany do czterech razy, a 500/502/503/504 do dwóch, z wykładniczym
backoffem i pełnym jitterem, z uwzględnieniem nagłówka `Retry-After` (sekundy albo data), gdy API
go przyśle. Na `Retry-After` dłuższy niż 30 s węzeł nie czeka: kończy się od razu komunikatem 429.
Jedno uruchomienie węzła wyda najwyżej 10 ponowień na wszystkie elementy. 400 i 422 nie są
ponawiane nigdy - dane są błędne i wysłanie ich ponownie tego nie zmieni. 429 trafia więc do
przepływu dopiero po wyczerpaniu ponowień i właśnie o tym mówi jego komunikat.

Żądanie, które coś tworzy albo wysyła (POST: Create, Mark Paid, Send Email, Upload, Send to KSeF),
jest ponawiane tylko po 429 albo gdy połączenie w ogóle nie powstało. Po 5xx, przekroczeniu czasu
albo zerwanym połączeniu inFakt mógł już wykonać pracę, a drugie żądanie wystawiłoby drugą
fakturę. Każde żądanie ma limit 30 s (2 min dla wysyłki i pobrania pliku).

**Return All** kończy się błędem, gdy inFakt dwa razy poda tę samą stronę, i po 50 000 rekordów.
Polling Trigger czyta najwyżej 2000 faktur na jedno sprawdzenie; reszta wychodzi w kolejnych
sprawdzeniach.

**Nie włączaj Retry On Fail w węźle, który tworzy dokumenty.** n8n ponawia cały węzeł ze
wszystkimi elementami, nie tylko ten, który się nie udał. Przy dwóch elementach, jednym
przyjętym i jednym odrzuconym, trzy próby wystawiły przyjętą fakturę trzy razy (sandbox,
2026-11-05). Węzeł sam ponawia to, co może się udać za drugim razem. Żeby obsłużyć odmowy
per element, użyj On Error -> Continue (using error output): przyjęte elementy idą dalej,
a każdy odrzucony wychodzi ze swoim `error`.

**Operacje asynchroniczne.** Zadanie przyjęte przez `POST /async/...` zgłasza swój wynik wewnątrz
ładunku, a nie w statusie HTTP - każde żądanie w tej wymianie kończy się powodzeniem, nawet gdy
dokument zostaje odrzucony. Przy włączonym `Wait For Completion` status terminalny z niepustym
`invoice_errors` albo z `processing_code` równym 400 lub większym kończy się więc błędem węzła,
cytującym API, zamiast udanym elementem opisującym fakturę, która nigdy nie powstała. Węzeł czeka
do 60 sekund. Upływ czasu nie jest porażką: zadanie może się jeszcze udać, więc węzeł zwraca
ostatni status z `completed: false` i `message` z ostrzeżeniem, żeby nie uruchamiać tworzenia
ponownie - powstałby drugi dokument. Tak samo jest, gdy statusu nie da się odczytać - inFakt nie
odpowiada albo połączenie zerwało się po przyjęciu zadania: węzeł sprawdza dalej do upływu 60
sekund, a potem zwraca numer referencyjny z `completed: false` i `status_unknown: true` zamiast
błędu, żeby ponowne uruchomienie nie wystawiło dokumentu drugi raz. Numer referencyjny nadal
nadaje się do `Get Async Status`,
który raportuje stan i nigdy nie przerywa przepływu z powodu treści. Gdy zadanie się powiedzie,
węzeł pobiera nowy dokument i zwraca go - z numerem, kwotami i nabywcą - a pola zadania
(`invoice_uuid`, `processing_code`, ...) zostają na wierzchu, więc osobny `Get` nie jest potrzebny.
Jeśli to pobranie się nie uda, węzeł i tak zwraca status, z `message` odsyłającym do `Get`. Tę samą
opcję mają faktura wewnętrzna i dowód wewnętrzny; z nią odrzucony dowód (np. z nieznanym symbolem
klasyfikacji) zatrzymuje węzeł, zamiast zgłaszać przyjęte zadanie.

**Co może zawierać komunikat.** Komunikaty powstają z odpowiedzi API, więc przechodzą najpierw
przez maskowanie: adresy e-mail, NIP i unijne numery VAT, PESEL, numery telefonu i numery
rachunków (także zagraniczne IBAN-y) są zastępowane. Tak samo komunikat, z którym element idzie
dalej przy Continue On Fail, i Twoja wartość cytowana przez node - ta jest też skracana do 20 znaków.
Gdy inFakt odpowie kształtem, którego node nie rozpoznaje, wypisywane jest całe ciało odpowiedzi -
i wtedy wartości pól z danymi osobowymi (`first_name`, `email`, `street`, `bank_account`, ...) są
usuwane, a nazwy pól zostają, więc z komunikatu nadal wiadomo, o które pole chodzi. Sama odpowiedź
API nie trafia do wyjścia błędu w node.

## Rozwój

Użyj Node.js 24 (`.nvmrc`) i zainstaluj zależności poleceniem `npm ci --ignore-scripts`.
Ta opcja pomija skrypt jednej z zależności lintera, który wymaga pnpm.

```bash
npm run dev      # Uruchom lokalną instancję n8n z node’em
npm run lint     # ESLint przez @n8n/node-cli
npm run build    # TypeScript → dist/ (n8n ładuje z dist/)
npm test         # testy jednostkowe Jest
npm run scan     # skaner paczek społeczności n8n, ta sama kontrola, którą n8n robi przy weryfikacji
```

Testy integracyjne działają na sandboksie inFaktu i wymagają klucza API sandboksa. Bez niego
wszystkie zestawy są pomijane, więc `npm test` nigdy nie łączy się z siecią.

```bash
INFAKT_KEY=twoj-klucz-sandboksa npm run test:integration             # Linux / macOS
$env:INFAKT_KEY="twoj-klucz-sandboksa"; npm run test:integration     # PowerShell
```

## Licencja

[MIT](../LICENSE.md). Copyright 2026, inFakt Sp. z o.o., ul. Szlak 49, 31-153 Kraków, Poland.

inFakt i logo inFakt są zarejestrowanymi znakami towarowymi. Udostępnienie kodu na licencji MIT
nie daje prawa do używania znaków towarowych inFakt w projektach pochodnych. Zobacz
[NOTICE](../NOTICE).
