# NightOwl — Study & Focus

Responsive dark study platform MVP with optional Supabase cloud backend.

## Run the front-end
Open `index.html` in a modern browser. The local-only dashboard, Pomodoro timer, task list, and statistics work without an account.

## Enable accounts, cloud sync, and live study rooms
1. Create a free Supabase project at https://supabase.com.
2. In Supabase > SQL Editor, run the complete `supabase/schema.sql` script.
3. Open `supabase-config.js` and replace the two placeholders:
   - `YOUR_SUPABASE_PROJECT_URL`
   - `YOUR_SUPABASE_ANON_KEY` (the public/anon key only)
4. In Supabase > Authentication > URL Configuration, add your local development URL and your deployed website URL to the allowed redirect URLs.
5. In Supabase > Database > Replication / Publications, ensure `room_messages` is enabled for `supabase_realtime`.
6. Serve the folder from a local web server (recommended) or deploy it to a static host such as Netlify or Vercel.

### Local server
If Python is installed, run this command in the project folder:
```bash
python -m http.server 8000
```
Then open `http://localhost:8000`.

## Included cloud features
- Email/password sign-up and sign-in through Supabase Auth
- User profiles created automatically on sign-up
- Cloud task sync and focus-session history
- Create and list study rooms
- Realtime room chat
- Realtime participant presence
- Shared focus timer broadcast within a room
- Row Level Security policies in the SQL setup

## Important notes
- The browser must contain only the Supabase project URL and public anon key. Never expose a `service_role` key.
- Supabase is not connected until you add your own project URL and anon key.
- Email confirmation settings may require a user to confirm their email before the first sign-in.
- This is a functional starter, not yet a production-hardened service. Before public launch, add moderation/reporting, rate limits, room membership rules, stronger server-side validation, privacy/retention policy, tests, and deployment configuration.
- Cloud sync is used when signed in. If not signed in, the basic MVP continues to save data locally in the browser.

## Put it online (real rooms, real people)
1. Create the Supabase project and run `supabase/schema.sql` (steps above), then paste your URL + anon key into `supabase-config.js`.
2. Deploy this folder to a static host. Easiest: drag the whole folder onto https://app.netlify.com/drop (or use Vercel / GitHub Pages).
3. Add the deployed site URL in Supabase > Authentication > URL Configuration (Site URL + Redirect URLs).
4. Share the link. Everyone who signs up sees the same rooms and chats live.

## Sahar button
The "Sahar?" button in the top bar asks "Sahar?" with Yes / No. Yes asks for a password; the right one asks "Do you love me ?" (No runs away and Yes keeps growing) and Yes shows the love screen, any other flashes a red screen. No flashes a red screen with "get outttttttttt !!" and sends the user back to the home page (Overview).

## Profiles, photos and tasks in rooms
Run `supabase/update_v2.sql` once in Supabase > SQL Editor (adds profile photo and bio columns). Click any avatar to open that person's profile; click your own (top bar, sidebar or in a room) to change your photo.

## Voice calls in rooms
Tap the 📞 button in a room to join the voice call (up to 6 people, peer to peer). It needs HTTPS (Netlify provides this) and microphone permission. Calls use free public STUN servers. If someone sits behind a strict network and cannot connect, add a TURN server to the `ICE` list at the top of `call.js`.
