# True Crime Radar

Een dashboard met het **actuele aanbod true crime documentaires en docuseries** op alle
streamingdiensten in Nederland (Netflix, Prime Video, Disney+, HBO Max, Videoland,
SkyShowtime, Apple TV+, NPO Start en meer), met een aparte weergave voor wat
**recent is toegevoegd**. Ook het aanbod in het **Verenigd Koninkrijk** en de
**Verenigde Staten** is te bekijken (landkeuze bovenin); per titel zie je in welke andere
landen en bij welke diensten hij te zien is.

## Wat zie je

- **Recent toegevoegd**: nieuwe docu's en nieuwe seizoenen van de afgelopen 60 dagen,
  gegroepeerd per periode.
- **Alle docu's**: het volledige true-crime-docu-aanbod, te sorteren op toevoegdatum,
  populariteit, IMDb-score, releasejaar of titel.
- **Filters**: per streamingdienst, film/serie, minimale IMDb-score, releaseperiode en zoeken
  op onderwerp (bv. "sekte", "oplichter", "cold case").
- **Per titel**: poster, omschrijving, IMDb (met aantal stemmen), Rotten Tomatoes, TMDB,
  populariteit in NL, speelduur of seizoenen/afleveringen, leeftijdsadvies, en per dienst
  een directe kijklink met de datum waarop hij is toegevoegd.
- **Mijn lijst en gezien**: bewaar docu's of markeer ze als gezien (opgeslagen in je browser).

Alleen documentaires tellen mee, geen fictie. Een docu is "true crime" als JustWatch hem
als documentaire én misdaad labelt, of als titel/omschrijving duidelijke true-crime-onderwerpen
noemt (moord, cold case, oplichting, sekte, …). Zie `scripts/truecrime.mjs`.
Alleen abonnementen en gratis diensten; huren en kopen worden weggelaten.

## Data ophalen

De data komt van [JustWatch](https://www.justwatch.com/nl) (via hun publieke, onofficiële
GraphQL-API, geen API-sleutel nodig).

Lokaal (Node 18 of nieuwer):

```bash
npm run fetch      # schrijft data/titles-<land>.json/.js en data/countries.js
TC_COUNTRIES=NL npm run fetch   # alleen Nederland
open index.html    # of dubbelklik index.html
```

### Dagelijks automatisch verversen (GitHub Actions)

Het workflowbestand staat in `setup/update-data.yml`. Kopieer het naar
`.github/workflows/update-data.yml` (kan direct op GitHub via *Add file → Create new file*).
Daarna haalt GitHub elke ochtend het nieuwste aanbod op en commit het in `data/`.
Je kunt hem ook handmatig starten via het tabblad *Actions → Data verversen → Run workflow*.

### Online bekijken (GitHub Pages)

1. *Settings → Pages* → bij **Source** kies *Deploy from a branch*, branch **main**, map **/ (root)** → *Save*.
2. Na een minuut staat het dashboard op `https://wietsekraakman-coder.github.io/True-crime-tool/`.

Let op: GitHub Pages voor een privé-repository vereist GitHub Pro. Met een gratis account
moet de repository openbaar zijn (*Settings → General → Danger Zone → Change visibility*).

### Als app op je iPhone

Open de Pages-link in **Safari** → deelknop → **Zet op beginscherm**. Je krijgt een eigen
icoon en de app opent schermvullend, zonder adresbalk. Hij werkt ook offline met de laatst
opgehaalde data. "Mijn lijst" en "gezien" worden op de telefoon zelf bewaard.

## Hoe "recent toegevoegd" werkt

1. JustWatch' lijst met nieuwe titels per dag (laatste 45 dagen) levert de exacte
   toevoegdatum per dienst.
2. Daarnaast houdt `data/history.json` bij wanneer een titel voor het eerst bij een dienst
   werd gezien. Zo blijft "nieuw" werken, ook als de JustWatch-lijst iets mist.

## Ontwikkelen

```bash
npm test
```
