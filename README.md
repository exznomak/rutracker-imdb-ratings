# RuTracker IMDb Ratings

A Chrome extension that makes film and series lists on rutracker.org easier to read, and sends a torrent to
**your own** qBittorrent or Transmission with one click.

- IMDb rating and votes next to each title, with a link to IMDb
- Posters, genres and a Cinema Mode that groups releases of the same film
- Filters for year, rating, quality, HDR, size and seeders, and sorting by rating
- Short titles: hides the Russian name and dub list (full title on hover)
- Next page loads as you scroll, and a dark or light look for the whole site
- "Search on RuTracker" link on IMDb title pages

It hosts and indexes nothing, and it needs your own RuTracker account. Only download what you have the right to.

## Install

1. Download this repository and unzip it to a folder you will keep.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick the `extension` folder.
3. The options page opens. Enter a free [OMDb key](https://www.omdbapi.com/apikey.aspx) for ratings (1,000 lookups a day).

## Connect your torrent client

Without a client there are no send buttons, and everything else works.

1. Turn on the web interface of your client:
   - **qBittorrent:** Options > Web UI > Web User Interface (Remote control). Usual address: `http://localhost:8080`
   - **Transmission:** Preferences > Remote > Allow remote access. Usual address: `http://localhost:9091`
2. In the extension options pick the client, enter its address and login, and press **Save and test**.
3. Chrome asks for access to that one address. Allow it.

Then press **⇩** in a list, or **Send** on a topic page. Films and series go to two categories (labels in Transmission 4)
whose names you choose. In a list, Shift-click uses the other category.

Reload open RuTracker tabs after you change the client. If your client is not on your own network, use `https://`.

## Privacy

- The client address and login are stored unencrypted in this Chrome profile, are not synced, and go only to that address.
- Titles go to OMDb (with your key) or to your own helper. Matched IMDb IDs go to Cinemeta, and posters load from MetaHub.
- There is no tracking and no server of ours.

## Optional: ratings helper

`helper/` is a small Python server you can run yourself. It finds films by Russian title, has no daily limit, and marks
films that are already in your Kodi library.

```sh
cd helper
python -m venv venv
venv/bin/pip install -r requirements.txt     # Windows: venv\Scripts\pip
venv/bin/python build_index.py               # downloads IMDb's datasets, takes several minutes
venv/bin/python app.py
```

Enter `http://localhost:8775` as the helper address in the options. Run `build_index.py` again when you want newer ratings.

| Setting (environment variable) | Default | Meaning |
|---|---|---|
| `RTH_HOST`, `RTH_PORT` | `127.0.0.1`, `8775` | Where it listens. `0.0.0.0` for your whole network |
| `RTH_ALLOW` | this computer only | Networks that may connect, for example `192.168.1.0/24,127.0.0.0/8` |
| `RTH_INDEX` | `~/rutracker-helper-data/imdb-index.db` | IMDb index file |
| `RTH_KODI_DB` | `~/.kodi/userdata/Database` | Folder with Kodi's `MyVideos*.db` (only read) |

The helper has no login. Keep it on your own network. IMDb allows its datasets for personal, non-commercial use only.

## Tests

```sh
cd extension && node --test tests/extension.test.cjs tests/clients.test.cjs tests/imdb.test.cjs tests/paging.test.cjs
CHROME=/usr/bin/google-chrome node tests/browser.cjs      # real Chrome, made-up page, pretend qBittorrent
cd ../helper && python -m unittest discover -s tests
```

The client code is tested against stand-in servers, not yet against every real qBittorrent and Transmission version.
Please open an issue with your version if sending fails.

Not affiliated with RuTracker, IMDb, OMDb, qBittorrent or Transmission. MIT license, see [LICENSE](LICENSE).
