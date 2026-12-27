<p align="center">
  <img src="docs/banner.svg" width="860" alt="WebScrap. Click it, snip it, keep it.">
</p>

<p align="center">
  <b>hi, i'm WebScrap.</b> i live in Chrome and i turn websites into spreadsheets, PDFs and folders full of pics.<br>
  click one thing you want and i snip every single one like it. no code, no copy-paste, no sign-up.
</p>

<p align="center">
  <a href="../../archive/refs/heads/main.zip"><img src="docs/download.svg" alt="download me"></a>
</p>

<p align="center">
  <a href="#install-me"><img src="docs/h-install.svg" height="42" alt="install me"></a>
  <a href="#how-to-scrape"><img src="docs/h-scrape.svg" height="42" alt="how to scrape"></a>
  <a href="#python-backup"><img src="docs/h-python.svg" height="42" alt="my python backup"></a><br>
  <a href="#cant-do"><img src="docs/h-limits.svg" height="42" alt="stuff i can't do"></a>
  <a href="#your-data"><img src="docs/h-privacy.svg" height="42" alt="your data stays yours"></a>
</p>

<br>

<p align="center">
  <img src="docs/demo.gif" alt="A stop-motion demo on a plant shop page. One click on a plant name marks all 24 names, the next clicks mark every price and photo, and WebScrap turns them into a table with 24 rows.">
</p>

<h3><a name="click-one"></a><img src="docs/h-click-one.svg" alt="click one. get them all."></h3>

you click **one** plant name, i find all 24. you click a price, and that's your next column. every product gets its own row, even the messy ones with no price or no photo.

can't be bothered to click? fair. i spot the main list on the page by myself, so just hit **scrape it**.

<br>

<h3><a name="the-haul"></a><img src="docs/h-haul.svg" alt="check the haul"></h3>

<p align="center">
  <img src="docs/haul.png" alt="Two pictures of the data page. In the table, a search for plant shows 7 of 24 rows, sorted by price. In the photo dump, each plant is an instant photo with its name, price and size.">
</p>

search it, sort it, hide the columns you don't need. your file gets only what you kept. or copy the rows and paste them straight into Excel or Google Sheets.

got photos? switch to **photo dump** and scroll through them.

then take it home as CSV, Excel, PDF, Markdown, JSON, text or HTML. or take just the pics.

<br>

<h3><a name="scrapbook-pdf"></a><img src="docs/h-pdf.svg" alt="it's giving scrapbook"></h3>

<p align="center">
  <img src="docs/pdf.png" alt="Three pages of real PDFs on an orange cutting mat. One is a table with coloured column names and small photos. The other two are a photo dump, with every plant on its own instant photo.">
</p>

save as **PDF** and you get a whole scrapbook, not a sad printout. same paper, same tape, same me. the words are real text, so you can search them, copy them and click the links.

it saves what you're looking at: the table, or the photo dump. **HTML** gets the same look, and opens without internet.

<br>

<h3><a name="the-pics"></a><img src="docs/h-pics.svg" alt="pics or it didn't happen"></h3>

<p align="center">
  <img src="docs/pics.png" alt="WebScrap says 24 images secured. Next to it are six of the saved photos with their file names, such as 01 Monstera Deliciosa, and a list with the name, size and link of each one.">
</p>

tick **images** and i bring back the actual files, not just links. all in one ZIP:

- the biggest version of each pic that the page knows about.
- names that make sense, like `01 Monstera Deliciosa`. they come from the words on the page.
- a `list.csv` with the name, size and link of every one.
- no doubles, and tiny icons go in their own folder.

grabbed something else? hit **save the images too** when i'm done. just want one? open its row on the data page and hit **save image**.

<br>

<h3><a name="hard-to-get"></a><img src="docs/h-plans.svg" alt="when a site plays hard to get"></h3>

<p align="center">
  <img src="docs/plans.png" alt="A price list that is one big picture. Plan A and plan B found nothing in it, so plan C, the Python backup, is running. At the end, WebScrap has read 15 lines from it.">
</p>

that price list? one big picture. zero words to copy. i still got every line, no cap.

because i always have a plan b. and a plan c. and a plan d:

| my plan | what i do |
|---|---|
| ![plan a](docs/labels/plan-a.svg) | i read the page. i scroll to the end, press "load more" and can follow the "next" pages. |
| ![plan b](docs/labels/plan-b.svg) | i check the data the site loads in the background. |
| ![plan c](docs/labels/plan-c.svg) | i call my [python backup](#python-backup), and it opens the page in its own Chrome window. |
| ![plan d](docs/labels/plan-d.svg) | i take screenshots and read the words in them. |

i stop at the first plan that finds something. a and b work straight away. c and d need the [python backup](#python-backup).

<br>

<h3><a name="stuff-i-grab"></a><img src="docs/h-grab.svg" alt="stuff i grab"></h3>

| you pick | you get |
|---|---|
| ![items](docs/labels/items.svg) | products, posts, search results and other lists, one row each |
| ![snip from page](docs/labels/snip-from-page.svg) | whatever you click, plus everything like it |
| ![tables](docs/labels/tables.svg) | every table, with merged cells filled in |
| ![page text](docs/labels/page-text.svg) ![headings](docs/labels/headings.svg) | the words on the page, minus its menus |
| ![links](docs/labels/links.svg) | their text and full addresses |
| ![images](docs/labels/images.svg) | the real files in a ZIP, or their links in a table |
| ![contacts](docs/labels/contacts.svg) | the emails and phone numbers shown on the page |
| ![page details](docs/labels/page-details.svg) | title, author, date and price |
| ![background data](docs/labels/background-data.svg) | what the site loads behind the scenes |
| ![text in images](docs/labels/text-in-images.svg) | the words in every pic on the page. or in just one that you click, upload or paste. needs the python backup, English only |

<br>

<h3><a name="install-me"></a><img src="docs/h-install.svg" alt="install me"></h3>

1. [download me](../../archive/refs/heads/main.zip) and unzip the file.
2. open `chrome://extensions` and switch on **Developer mode**.
3. click **Load unpacked** and pick the **`webscrap-extension`** folder. it's inside the folder you unzipped.
4. click the puzzle piece in Chrome's toolbar and pin me.

keep that folder, because Chrome runs me from it. i work in Microsoft Edge too: go to `edge://extensions` instead.

> [!TIP]
> Chrome says **Manifest file is missing**? you picked the outer folder. go one level deeper and pick `webscrap-extension`.

<br>

<h3><a name="how-to-scrape"></a><img src="docs/h-scrape.svg" alt="how to scrape"></h3>

1. open a website and click my icon.
2. tick what you want, or hit **snip from page** and click the stuff you need.
3. choose how deep to go, and the file type.
4. hit **scrape it**, and stay on that tab until i'm done.

going for a PDF? Chrome's print window opens. pick **Save as PDF** there.

words stuck in a pic? go to **read the words in a pic**, then click an image on the page, choose a file or paste one. hit **copy the words** when i'm done.

light or dark? i match your browser. change it with the button at the top right.

<br>

<h3><a name="python-backup"></a><img src="docs/h-python.svg" alt="my python backup"></h3>

this one's optional, and Windows only. it's how i do plan c and plan d.

1. get [Python](https://www.python.org/downloads/) 3.9 or newer.
2. double-click `install.bat` in the `webscrap-python` folder. Windows may ask you to confirm, because the file came from the internet.
3. open me and hit **check again** under **python's got your back**.

it copies itself to a `.webscrap` folder in your user folder and registers itself with Chrome and Edge. changed your mind? run `uninstall.bat`.

<details>
<summary><b>run it without the extension</b></summary>

<br>

```
python webscrap-python/webscrap.py https://quotes.toscrape.com --get items --as csv
```

add `--help` to see every option. PDFs made this way are plain, because the scrapbook lives in the extension. reading text in images only works in the copy that `install.bat` sets up, because Windows blocks part of a freshly downloaded one.

</details>

<br>

<h3><a name="cant-do"></a><img src="docs/h-limits.svg" alt="stuff i can't do"></h3>

keeping it real with you:

- **no scraper works on every website.** if a site won't show me a page, i stop and tell you.
- **sign-ins and "are you human?" checks are yours to do.** i don't sneak past them.
- **super long pages stop after 4 minutes.** you keep everything i found, and i tell you there may be more.
- **you're responsible for what you grab.** check the website's terms first, and be careful with personal info and copyrighted stuff. photos usually belong to someone.

<br>

<h3><a name="your-data"></a><img src="docs/h-privacy.svg" alt="your data stays yours"></h3>

it all stays on your computer. no account, no tracking, no server.

i do need access to all websites, so i can work on whichever page you open. while my panel is open, i read the page in front to show you what's on it. photos come straight from the website they're on. when i ask for them, i say its own page sent me, because lots of sites only give photos to their own pages.

<br>

<h3><a name="made-of"></a><img src="docs/h-made-of.svg" alt="what i'm made of"></h3>

plain JavaScript and Python, with nothing else to install. even my font is homemade.

| file | what it does |
|---|---|
| [`engine.js`](webscrap-extension/engine.js) | finds the lists, tables and text in a page |
| [`picker.js`](webscrap-extension/picker.js) | turns one click into a whole column |
| [`capture.js`](webscrap-extension/capture.js) | keeps the data that a page downloads |
| [`scraper.js`](webscrap-extension/scraper.js) | runs plan a to plan d, in order |
| [`images.js`](webscrap-extension/images.js) | finds the pics, gets the real files and packs the ZIP |
| [`reader.js`](webscrap-extension/reader.js) | sends one pic to the python backup and brings back its words |
| [`theme.js`](webscrap-extension/theme.js) | light, dark, or same as your browser |
| [`paper.js`](webscrap-extension/paper.js) and [`paper.css`](webscrap-extension/paper.css) | turn your data into a scrapbook, for PDF and HTML |
| [`panel.js`](webscrap-extension/panel.js) and [`results.js`](webscrap-extension/results.js) | the side panel and the data page |
| [`ui.css`](webscrap-extension/ui.css), [`brand.svg`](webscrap-extension/brand.svg) and [`fonts/`](webscrap-extension/fonts) | the paper, the stickers and my handwriting |
| [`formats.js`](webscrap-extension/formats.js) | writes the spreadsheets and the other plain files |
| [`webscrap-python/`](webscrap-python) | the backup, which also works by itself |

i'm free to use, change and share under the [MIT license](LICENSE). just keep the license and copyright note with me.

<br>

<p align="center">
  <img src="docs/bye.svg" width="860" alt="Thanks for scraping">
</p>

<p align="center"><sub>the plant shop in these pictures is a demo. please don't try to order the monstera.</sub></p>
