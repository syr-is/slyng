# Dashboard

A website that belongs to a [Slyng](https://github.com/syr-is/slyng) bot and opens inside the app. It counts how often each person clicked, without learning who they are unless they tell it.

| File                 | What it does                                                               |
| -------------------- | -------------------------------------------------------------------------- |
| `server.js`          | Checks what the site says about whoever opened it, and keeps the counts    |
| `slyng-dashboard.js` | Talks to the app around the page. You can copy it into a dashboard of yours |
| `page.html`, `page.js` | The page itself                                                          |

## Run it

You need [Node.js](https://nodejs.org) 22 or later, and a domain with `https` that isn't the one of your Slyng site.

1. Copy this folder, and in it run `npm install`.
2. Copy `.env.example` to `.env` and fill it in.
3. Run `npm start`, and let your web server pass the domain on to it.
4. Open `/developers` on your Slyng site, choose your bot, then **Dashboard**. Enter `https://your-domain/slyng` and choose where it opens.

If you run Slyng itself on your own computer, `http://localhost:3000` works too.

The counts are gone when it stops. A real dashboard would keep them, and its sessions, in a database.
