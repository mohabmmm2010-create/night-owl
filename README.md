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

## Profiles, photos and tasks in rooms
Run `supabase/update_v2.sql` once in Supabase > SQL Editor (adds profile photo and bio columns). Click any avatar to open that person's profile; click your own (top bar, sidebar or in a room) to change your photo.

## Voice calls in rooms
Tap the 📞 button in a room to join the voice call (up to 6 people, peer to peer). It needs HTTPS (Netlify provides this) and microphone permission. Calls use free public STUN servers. If someone sits behind a strict network and cannot connect, add a TURN server to the `ICE` list at the top of `call.js`.

## Private rooms
Run `nightowl_private_rooms.sql` once in Supabase > SQL Editor (safe to run again). Then switch on **Private room** when creating a room, or later in the room's settings (⚙).

| Who | Private room |
|---|---|
| Regular user | Cannot see it, open it, read its chat or write to it |
| Creator | Sees it, joins it, edits it |
| Co-admin | Sees it marked **Private · View only**, cannot join |
| Admin | Sees it and joins it |

Private rooms have no invite link. The rules are enforced by the database (row level security on `rooms` and `room_messages`), not only by the page. The live presence and voice channels are still client-side, but they are keyed by an unguessable room id that is never shown to anyone who can't see the room.

## Login page
The sign-in screen is a dark card over a light header on phones and a split screen on desktop (width 900px and up). **Remember me** on keeps you signed in after the browser closes; off keeps the session in this tab only.

## Login with Google, Facebook and Discord
The login screen has Google, Facebook and Discord buttons. They only work after you switch each provider on in Supabase. A button for a provider that is not enabled shows a Supabase error page.

**Your callback URL** (the same for every provider):
`https://fqrfwzowvcvyrvpaains.supabase.co/auth/v1/callback`

### Once: tell Supabase where your site lives
Supabase > Authentication > URL Configuration: set **Site URL** to your deployed address (for example `https://your-site.netlify.app`) and add the same address under **Redirect URLs**. Login returns to this address.

### Google
1. console.cloud.google.com: create or pick a project.
2. Google Auth Platform (or APIs & Services > OAuth consent screen): fill in the app name and your email, audience External.
3. Clients (or Credentials) > Create client > **Web application**.
   - Authorized JavaScript origins: your site address.
   - Authorized redirect URIs: the callback URL above.
4. Copy the **Client ID** and **Client secret**.
5. Supabase > Authentication > Sign In / Providers > Google: switch on, paste both, Save.

### Facebook
1. developers.facebook.com > My Apps > Create App. Choose the use case "Authenticate and request data from users with Facebook Login".
2. Facebook Login > Settings: paste the callback URL into **Valid OAuth Redirect URIs**, Save.
3. Use Cases > Authentication and Account Creation > Edit: check that `public_profile` and `email` both say **Ready for testing** (click Add next to `email` if it is missing).
4. App settings > Basic: copy the **App ID** and **App Secret**.
5. Supabase > Authentication > Sign In / Providers > Facebook: switch on, paste both, Save.
6. A new Facebook app starts in Development mode: only people with a role on the app (admin, developer, tester) can log in, and everyone else sees "App not setup". Add testers, or publish the app (Live mode) for everyone.

### Discord
1. discord.com/developers/applications > New Application.
2. OAuth2: add the callback URL under **Redirects**, Save. Copy the **Client ID** and **Client Secret** (Reset Secret shows it).
3. Supabase > Authentication > Sign In / Providers > Discord: switch on, paste both, Save.

### Common errors
- *redirect_uri_mismatch / Redirect URI mismatch*: the redirect URI at the provider is not exactly the callback URL above (no trailing slash, no typos).
- *Unsupported provider: provider is not enabled*: switch the provider on in Supabase and Save.
- *App not setup* (Facebook): the app is in Development mode and the person is not a tester.
- Signed in but no email (Facebook): the `email` permission is not ready, or the person's Facebook account has no confirmed email.
- Back on the login screen after the provider: the site address is missing from Redirect URLs in Supabase.

Dashboard menu names change from time to time, so a label may differ a little from the text above.

To add another provider (GitHub, Apple, X, ...), add one more `<button class="lg-oauth" data-provider="github">` in `index.html` with its logo. The name must match the provider id in Supabase.

## Profile frames, plans and weekly champions
Run `nightowl_frames_plans.sql` once in Supabase > SQL Editor (safe to run again). Upload `frames.js`, `frames.css` and the `frames/` folder with the rest of the site.

| Frame | Who gets it |
|---|---|
| Moon Spirit, Butterfly Crescent | Pro, Pro+, Ultra |
| Thorn Roses, Vampire Fangs | Pro+, Ultra |
| Rage, Dawn Clouds | Ultra |
| Dark Wings | Admins (automatic) |
| Gold / Silver / Bronze | Top 3 by focus minutes of the last full week (Mon to Sun, UTC), until the next Monday. Automatic, no scheduler needed |

Plans: Pro 59 EGP, Pro+ 89 EGP, Ultra 99 EGP per month. Until payments are connected, activate a plan with `select admin_set_plan('USER-UUID', 'pro', 30);` (use `'none'` to remove). To connect payments, paste a payment link per plan into `PAY` at the top of `frames.js`; your payment webhook then writes to `subscriptions` with the service role.
If your admin role is not stored in `profiles.role` or `user_roles`, add admins with `insert into frame_admins values ('USER-UUID');`.
