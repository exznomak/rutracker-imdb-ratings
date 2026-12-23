# RuTracker IMDb Ratings

A Chrome extension that makes film and series lists on rutracker.org easier to read:

- The **IMDb rating** next to each title
- **Posters**, genres and a Cinema Mode that puts all releases of one film together
- **Filters** for year, rating, quality, size and more
- **Short titles** without the long Russian text (hover to see the full title)
- A button that sends a torrent to **your own** qBittorrent or Transmission

It hosts nothing, and you need your own RuTracker account. Only download what you have the right to.

## Quick start

You need Chrome on a computer. Steps 1 and 2 take about 5 minutes. Steps 3 and 4 are optional.

### 1. Install the extension

1. On this page click the green **Code** button, then **Download ZIP**.
2. Unzip the file and move the folder somewhere you will keep it, such as Documents. If you delete it later, the
   extension stops working.
3. In Chrome type `chrome://extensions` in the address bar and press Enter.
4. Turn on **Developer mode** at the top right.
5. Click **Load unpacked**, open the unzipped folder and pick the folder named **`extension`** inside it.

An options page opens. Keep it open for the next step. To open it again later, click the extension's star icon. Chrome
may hide it behind the puzzle piece icon.

### 2. Get a free key for the ratings

Ratings come from a website called OMDb. **Without a key you see no ratings and no posters.**

1. Open [omdbapi.com/apikey.aspx](https://www.omdbapi.com/apikey.aspx), choose **FREE** and enter your email address.
2. Open the email from OMDb and **click the activation link**. The key does not work before that.
3. Copy the key from the email into **OMDb key** on the options page and click **Save**.
4. Open RuTracker, or reload it, and look at a list of films. Ratings appear next to the titles.

The free key allows 1,000 lookups a day. Ratings are remembered for 30 days, so that is enough for normal browsing.

### 3. Optional: connect your torrent program

This adds a **⇩** button to each film. Without it, everything else still works.

**First, turn on remote control in your torrent program:**

- **qBittorrent:** open **Tools > Options > Web UI** and tick **Web User Interface (Remote control)**. Choose a user name
  and password there and click **OK**. The address is normally `http://localhost:8080`.
- **Transmission:** open **Preferences > Remote** and tick **Allow remote access**. The address is normally
  `http://localhost:9091`.

`localhost` means "this computer". If the program runs on another computer, use that computer's address, such as
`http://192.168.1.20:8080`.

**Then connect the extension:**

1. On the options page choose your program under **Client**.
2. Enter the address, user name and password.
3. Click **Save and test**. Chrome asks whether the extension may contact that address. Click **Allow**.
4. Wait for **Saved. Connected to…**, then reload RuTracker.

Click **⇩** in a list, or **Send to…** on a film's page. Films go to the category "Movies" and series to "TV". You can
change those names in the options. Hold Shift while you click ⇩ to use the other category.

### 4. Optional: better ratings with the helper

OMDb does not know Russian titles. The **helper** is a small program that you run on your own computer. It knows Russian
titles, has no daily limit, and can mark films that you already have in Kodi. Skip this if step 2 is good enough.

1. Install [Python](https://www.python.org/downloads/). On Windows, tick **Add python.exe to PATH** in the installer.
2. Open the `helper` folder from the ZIP in a terminal. On Windows, open the folder, click the address bar, type
   `powershell` and press Enter.
3. Run these lines one at a time. The third one downloads several hundred MB from IMDb and takes several minutes.

   Windows:

   ```powershell
   python -m venv venv
   venv\Scripts\python -m pip install -r requirements.txt
   venv\Scripts\python build_index.py
   venv\Scripts\python app.py
   ```

   Mac and Linux:

   ```sh
   python3 -m venv venv
   venv/bin/python -m pip install -r requirements.txt
   venv/bin/python build_index.py
   venv/bin/python app.py
   ```

4. The last line prints nothing and keeps running. That is right. **Leave the window open.**
5. On the options page enter `http://localhost:8775` as the **Helper address** and click **Save**. Chrome asks for
   permission. You should then see **Connected**.

After you restart the computer, open the folder again and run only the last line. To get newer ratings, run the
`build_index.py` line again. When the helper is off, the extension uses OMDb.

**Kodi marks** work if Kodi is on the same computer. On Windows, run this in the same window before you start `app.py`:
`$env:RTH_KODI_DB = "$env:APPDATA\Kodi\userdata\Database"`

IMDb allows its data for personal, non-commercial use only. More settings are in the [technical details](docs/DETAILS.md).

## Problems

| What you see | What to do |
|---|---|
| Chrome says the manifest is missing | Pick the folder named `extension`, not the one above it |
| No ratings at all | Check that you clicked the link in the OMDb email and saved the key, then reload RuTracker |
| Some films have no rating | OMDb cannot find titles that are only in Russian. The helper can. |
| Ratings stopped during the day | You used the 1,000 free lookups. They come back the next day. |
| No ⇩ button | Do step 3, then reload RuTracker |
| `... is not reachable` | Check that the torrent program is open, that remote control is on, and the address |
| `... refused the login` | Check the user name and password |
| Helper: `Not reachable: using OMDb.` | Check that the window with `app.py` is still open |
| You want the normal RuTracker look | Click **Classic view**, or turn off the Cinema options on the options page |

If you are stuck, [open an issue](../../issues) and say which program and version you use. Never post your password or key.

## Privacy

- Your torrent program's address and login stay in this Chrome profile, unencrypted, and go only to that program. If it is
  not on your own network, use an `https://` address.
- Film titles go to OMDb with your key, or to your own helper. Matched films are looked up at Cinemeta, and posters come from
  MetaHub.
- There is no tracking, and nothing is sent to the author.

## Update or remove

**Update:** download the ZIP again, replace the files in your folder, and click the round arrow on the extension in
`chrome://extensions`.

**Remove:** click **Remove** in `chrome://extensions`, then delete the folder.

## More

[Technical details and tests](docs/DETAILS.md). MIT license, see [LICENSE](LICENSE). Not affiliated with RuTracker, IMDb,
OMDb, qBittorrent or Transmission.
