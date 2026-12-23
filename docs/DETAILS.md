# Technical details

For installing and using the extension, see the [README](../README.md).

## Helper settings

| Setting (environment variable) | Default | Meaning |
|---|---|---|
| `RTH_HOST`, `RTH_PORT` | `127.0.0.1`, `8775` | Where it listens. `0.0.0.0` for your whole network |
| `RTH_ALLOW` | this computer only | Networks that may connect, for example `192.168.1.0/24,127.0.0.0/8` |
| `RTH_INDEX` | `~/rutracker-helper-data/imdb-index.db` | IMDb index file |
| `RTH_KODI_DB` | `~/.kodi/userdata/Database` | Folder with Kodi's `MyVideos*.db` (only read) |

The helper has no login. Keep it on your own network. `build_index.py` refreshes only the ratings while the index is less
than 7 days old. After that it also downloads the titles again. `--full` forces a full build.

## Tests

```sh
cd extension && node --test tests/extension.test.cjs tests/clients.test.cjs tests/imdb.test.cjs tests/paging.test.cjs
CHROME=/usr/bin/google-chrome node tests/browser.cjs      # real Chrome, made-up page, pretend qBittorrent
cd ../helper && python -m unittest discover -s tests
```

The client code is tested against stand-in servers, not yet against every real qBittorrent and Transmission version.
