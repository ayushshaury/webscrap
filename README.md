# WebScrap

A Chrome extension that collects the data you choose from the page you have open and saves it as CSV, Excel, PDF, Markdown, JSON, text or HTML. If the extension can't read a page, an optional Python backup tries again in its own Chrome window.

## What it can collect

- Lists of products, posts, search results and similar items, one row each
- Exact data that you pick by clicking it on the page
- Tables, page text, headings, links and image links
- Emails and phone numbers
- Data that the page downloads in the background
- Text in images (needs the Python backup, English only)

It scrolls long pages, presses "Load more" and can follow "Next" pages.

## Install the extension

1. Download this project: click **Code**, then **Download ZIP**, and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `webscrap-extension` folder.

Keep the folder afterwards, because Chrome runs the extension from it. In Microsoft Edge, use `edge://extensions` instead.

## Add the Python backup (optional, Windows only)

1. Install [Python](https://www.python.org/downloads/) 3.9 or newer.
2. Double-click `install.bat` in the `webscrap-python` folder. Windows may ask you to confirm, because the file came from the internet.
3. In WebScrap, press **Check again** under **Python backup**.

This copies the backup to a `.webscrap` folder in your user folder and registers it with Chrome and Edge. To remove it, run `uninstall.bat`.

## Use it

1. Open a web page and click the WebScrap icon.
2. Tick what you want to collect, or press **Pick from page** and click the data you need.
3. Choose how much to read and the file type.
4. Press **Scrape**, and keep the tab in front until it finishes.

The backup can also run without the extension:

```
python webscrap-python/webscrap.py https://quotes.toscrape.com --get items --as csv
```

Add `--help` to see every option. Text in images only works in the copy that `install.bat` sets up, because Windows blocks part of a freshly downloaded one.

## Limits

- No scraper works on every website. If a site refuses to show a page, WebScrap stops and tells you.
- You do sign-ins and "are you human?" checks yourself. WebScrap doesn't get around them.
- It stops reading a very long page after 4 minutes and tells you that there may be more.
- Check a website's terms before you scrape it, and take care with personal data and copyrighted content.

## Privacy

WebScrap needs access to all websites so that it can work on any page. While its panel is open, it reads the page in front to show what it found. The data stays on your computer.
