# Ping bot

Answers `/ping`, with a button to go again.

1. Copy `.env.example` to `.env` and fill in the token from `/developers` on your Slyng site.
2. Run `npm install`, then `npm start`.

## Write as someone

With a key of its own, the bot also has `/say`, which writes something in your name after you allowed it. Run `npm run key`, put the result into `.env` as `SLYNG_KEY`, and start the bot again.

What people allowed is in `grants.json`. Keep that file as safe as the token.
