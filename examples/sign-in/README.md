# Sign in with Slyng

A website that people sign in to with their account on a [Slyng](https://github.com/syr-is/slyng) site. It uses [openid-client](https://github.com/panva/openid-client), a library for OpenID Connect, and everything is in `server.js`.

## Run it

You need [Node.js](https://nodejs.org) 22 or later, and a domain with `https` that isn't the one of your Slyng site.

1. Copy this folder, and in it run `npm install`.
2. Open `/developers` on your Slyng site and choose your bot, or make one. It doesn't have to be in a server.
3. Under **Sign-in**, enter `https://your-domain/signed-in` as the address to come back to, and `https://your-domain/signed-out` as the one to tell about removals. Save, and make a secret.
4. Copy `.env.example` to `.env` and fill it in.
5. Run `npm start`, and let your web server pass the domain on to it.

If you run Slyng itself on your own computer, `http://localhost:3000` works too.

Everyone is signed out when it stops. A real website would keep its sessions in a database.
