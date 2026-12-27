<p align="center">
  <img src="docs/banner.svg" width="860" alt="WebScrap">
</p>

<h3 align="center">Click one thing on a web page. Get all of them in a file.</h3>

<p align="center">
  A Chrome extension that turns the page you have open into rows and columns,<br>
  then saves them as CSV, Excel, PDF, Markdown, JSON, text or HTML.
</p>

<p align="center">
  <a href="../../archive/refs/heads/main.zip"><img src="docs/download.svg" height="54" alt="Download WebScrap"></a>
</p>

<p align="center">
  <a href="#install">Install</a> &nbsp;·&nbsp;
  <a href="#use-it">Use it</a> &nbsp;·&nbsp;
  <a href="#add-the-python-backup">Python backup</a> &nbsp;·&nbsp;
  <a href="#limits">Limits</a> &nbsp;·&nbsp;
  <a href="#privacy">Privacy</a>
</p>

<br>

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pick-dark.png">
  <img src="docs/pick-light.png" alt="A demo plant shop with every plant name outlined. Beside it, the WebScrap panel lists four picked columns: title, size, image and price, with 24 matches each.">
</picture>
</p>

## Click one, get them all

Click a product name and WebScrap finds every other name on the page. Click a price and it becomes the next column. Each product ends up as one row, even when some of them have no price or photo.

Don't want to pick? It finds the main list on the page by itself, so you can just press **Scrape**.

## Check it before you save it

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/table-dark.png">
  <img src="docs/table-light.png" alt="The data page showing 7 of 24 rows that contain the word plant, sorted by price from high to low.">
</picture>
</p>

Search the rows, sort them and hide the columns you don't need. Your file holds only what you kept. You can also copy the rows straight into Excel or Google Sheets.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/cards-dark.png">
  <img src="docs/cards-light.png" alt="The same data as cards, each with a photo, name, size and price.">
</picture>
</p>

If your data has photos, switch to cards to look through them.

## When one way fails, it tries the next

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/backup-dark.png">
  <img src="docs/backup-light.png" alt="Left: reading the page and its background data found nothing, so the Python backup is running. Right: 15 rows saved from the same page.">
</picture>
</p>

The page here is a price list drawn as an image, so it has no text to copy. WebScrap still got every line. It works through four ways of reading a page and stops at the first one that finds something:

1. **The page itself.** It scrolls to the end, presses "Load more" and can follow "Next" pages.
2. **Background data.** It looks through what the page downloads to build itself.
3. **The Python backup.** It opens the page again in its own Chrome window.
4. **The words on screen.** It takes screenshots and reads the text in them.

The first two work straight away. The other two need the [Python backup](#add-the-python-backup).

## What it can collect

| Choose | You get |
|---|---|
| **Items** | Products, posts, search results and other lists, one row each |
| **Pick from page** | What you click, and everything like it |
| **Tables** | Every table, with merged cells filled in |
| **Page text** and **Headings** | The words of the page, without its menus |
| **Links** and **Image links** | Their text and full addresses |
| **Emails, phones** | The contact details shown on the page |
| **Page details** | Title, author, date and price |
| **Background data** | The data that the page downloads |
| **Text in images** | The words in pictures (needs the Python backup, English only) |

## Install

1. [Download the project](../../archive/refs/heads/main.zip) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the **`webscrap-extension`** folder. It's inside the folder you unzipped.
4. Click the puzzle piece in Chrome's toolbar and pin WebScrap.

Keep the folder afterwards, because Chrome runs the extension from it. It works in Microsoft Edge too: use `edge://extensions` instead.

> [!TIP]
> If Chrome says **Manifest file is missing**, you chose the outer folder. Go one level deeper and choose `webscrap-extension`.

## Use it

1. Open a web page and click the WebScrap icon.
2. Tick what you want, or press **Pick from page** and click the data you need.
3. Choose how much to read and the file type.
4. Press **Scrape**, and keep the tab in front until it finishes.

## Add the Python backup

This part is optional and works on Windows only.

1. Install [Python](https://www.python.org/downloads/) 3.9 or newer.
2. Double-click `install.bat` in the `webscrap-python` folder. Windows may ask you to confirm, because the file came from the internet.
3. In WebScrap, press **Check again** under **Python backup**.

This copies the backup to a `.webscrap` folder in your user folder and registers it with Chrome and Edge. To remove it, run `uninstall.bat`.

<details>
<summary><b>Run the backup without the extension</b></summary>

<br>

```
python webscrap-python/webscrap.py https://quotes.toscrape.com --get items --as csv
```

Add `--help` to see every option. Text in images only works in the copy that `install.bat` sets up, because Windows blocks part of a freshly downloaded one.

</details>

## Limits

- **No scraper works on every website.** If a site refuses to show a page, WebScrap stops and tells you.
- **Sign-ins and "are you human?" checks are yours to do.** WebScrap doesn't get around them.
- **Very long pages stop after 4 minutes.** WebScrap keeps what it found and tells you that there may be more.
- **You are responsible for what you collect.** Check a website's terms first, and take care with personal data and copyrighted content.

## Privacy

Your data stays on your computer. WebScrap has no account, no tracking and no server.

It needs access to all websites so that it can work on any page. While its panel is open, it reads the page in front to show what it found. Photos on the data page load from the website they came from.

## How it's built

Plain JavaScript and Python, with no other packages to install. The extension and the backup share the same code for reading pages.

| File | What it does |
|---|---|
| [`engine.js`](webscrap-extension/engine.js) | Finds the lists, tables and text in a page |
| [`picker.js`](webscrap-extension/picker.js) | Turns one click into a whole column |
| [`capture.js`](webscrap-extension/capture.js) | Keeps the data that a page downloads |
| [`scraper.js`](webscrap-extension/scraper.js) | Tries the four ways in order |
| [`panel.js`](webscrap-extension/panel.js) and [`results.js`](webscrap-extension/results.js) | The side panel and the data page |
| [`formats.js`](webscrap-extension/formats.js) | Writes the seven file types |
| [`webscrap-python/`](webscrap-python) | The backup, which also works by itself |

<br>

<p align="center"><sub>The shop in these pictures is a demo made for this page.</sub></p>
