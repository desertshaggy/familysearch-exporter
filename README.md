# FamilySearch Exporter

A Chrome extension (Manifest V3) that exports ancestors and their attached sources straight from [FamilySearch](https://www.familysearch.org), using your **already signed-in browser session**. No FamilySearch developer API key is needed.

Pick any person and pull up to 12 generations of ancestors, including:

- Vital details (birth, christening, death, burial) and marriages
- Source citations, source URLs, and notes
- Memories metadata (titles, descriptions, and FamilySearch URLs; the files themselves are not downloaded)
- Flagged **research gaps**: ancestors missing parents, vital dates or places, or attached sources

## Screenshots

| Setup | Export complete |
| --- | --- |
| ![Setup view of the FamilySearch Exporter dropdown](docs/dropdown-setup.png) | ![Completed export with download buttons](docs/dropdown-export.png) |

## Download

Get the latest ZIP from the [Releases page](https://github.com/desertshaggy/familysearch-exporter/releases), or use **Code → Download ZIP** on this repository. Either way, the unzipped folder that contains `manifest.json` is the one to load.

## Install in Chrome (4 steps)

1. **Download and unzip** the extension ZIP.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the unzipped folder that contains `manifest.json`.

Pin **FamilySearch Ancestry Exporter** from the puzzle-piece menu to keep it on the toolbar. No build step is required.

## Use

1. Sign in at [https://www.familysearch.org](https://www.familysearch.org) in the same Chrome profile.
2. Open a person page, for example `https://www.familysearch.org/tree/person/details/XXXX-XXX`.
3. Click the extension icon.
4. Confirm the detected Person ID, or paste a PID yourself.
5. Choose how many ancestor generations to fetch (1–12). This includes the starting person plus that many generations of ancestors.
6. Leave **Direct ancestors only** on, or turn it off to include spouses and children.
7. Leave **Include memories metadata** on if you want photo and story titles and URLs.
8. Click **Start export**. Watch generation, people, sources, and retries. Use **Pause**, **Resume**, or **Cancel**. A cancelled run can still be exported.
9. Download your results in any of three formats:
   - **Structured JSON**: ready for AI genealogy workflows such as an Ancestry Researcher assistant
   - **Markdown dossier**: a generation-by-generation reading copy
   - **GEDCOM 5.5.1**: standard genealogy file with `SOUR` records

If the popup says you are not signed in, sign in on FamilySearch and click **Detect**.

## Tips

- Keep a FamilySearch tab open while the export runs. The extension reads tree and source data through that signed-in session.
- Large pedigrees (9–12 generations) take a while because the extension paces requests and backs off when FamilySearch returns HTTP 429 or 503.
- Pedigree collapse is handled automatically: a person who appears on more than one line is fetched once, and every Ahnentafel number is kept.
- Living people are exported only with the limited details FamilySearch returns for the signed-in user.

## Privacy

The extension talks only to FamilySearch, using the session of the browser you are signed in with. Exports are saved to your own computer through Chrome's downloads. Nothing is sent anywhere else.

## Project layout

- `manifest.json`, `popup.*`, `background.js`, `content.js`: extension entry points
- `lib/endpoints.js`: FamilySearch URL builders
- `lib/parsers.js`: GEDCOM X response parsers
- `lib/export-json.js`, `lib/export-markdown.js`, `lib/export-gedcom.js`: export formats
- `lib/research-gaps.js`: research gap detection
- `docs/`: screenshots
