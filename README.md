# Kasdan Co. Player — Showtime

Interactive branching screenings: operators run the live room from **`/host`**, the wall runs **`/screen`**, and guests join from QR links under **`/join`**.

Stack: [Next.js](https://nextjs.org), Supabase (Postgres + Realtime for multi-device audiences), and a client-side story engine for rehearsal / hybrid flows.

## Getting started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Use **`/admin/story`** to edit beats and branches in the database, **`/host`** for show night, **`/screen`** on the projector machine.

Useful scripts:

- `npm run lint` — ESLint
- `npm run typecheck` — TypeScript (`tsc --noEmit`)
- `npm run build` — production build

---

## Show Night Runbook

**T−60 minutes**

1. Confirm production env vars are set (see [Production Deployment](#production-deployment)).
2. Open **`/host`** on the operator machine; confirm the status bar shows **Live Supabase** (not local-preview-only) if you expect phones on the network.
3. Open **`/screen`** on the projector browser (same site origin as `/host`), full-screen if possible.
4. In **Room setup & diagnostics**, verify **Phone-safe** is **Yes** on the QR test card. If not, fix `NEXT_PUBLIC_JOIN_ORIGIN` and redeploy or restart, then refresh `/host`.
5. In **`/admin/story`**, validate the branch map: opening beat, non-ending beats have questions and both options, next keys resolve.
6. Scan the QR with one real phone; complete a test vote before doors.

**Lobby to film (shows with a pre-show)**

1. Click the projector page once, then go fullscreen. The lobby shows the big QR code.
2. The pre-show starts at its set time, or with **Start pre-show now**. It loops its filler clip until you engage.
3. Hold **Hold to engage the film** for one second. The countdown, opening clips and first scene follow by themselves.
4. If the desk loses its connection, hold **E** for one second on the projector's keyboard.

**During the show**

- Follow operator cues on `/host` (clip filenames match your media bundle).
- Keep `/screen` focused; use **Resync projector** if the surface drifts after a tab sleep or refresh.
- **Close vote** always confirms — intentional for live audiences.

**After the show**

- Use **End show** when the presentation is finished (irreversible for that run).
- To reset the room for another screening without redeploying, use **Reset** from diagnostics when appropriate.

---

## Local Testing

**Operator + projector on one machine**

- `/host` and `/screen` in two tabs work with **local preview** sync (BroadcastChannel). You will see an amber **Local preview mode** banner on `/host`; remote phones will not join reliably without Supabase + join origin.

**Phones on the same LAN (development)**

1. Find the computer’s LAN IP (for example `ipconfig` on Windows).
2. Set `NEXT_PUBLIC_JOIN_ORIGIN=http://YOUR_LAN_IP:3000` in `.env.local`.
3. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. Restart `npm run dev`, allow inbound TCP **3000** through the firewall, ensure phones use the same Wi‑Fi.
5. Refresh `/host` and re-scan the QR.

**Tunnel (when LAN is awkward)**

1. Run the app locally, start a tunnel (for example `npm run tunnel:cf` if configured, or `cloudflared tunnel --url http://localhost:3000`).
2. Set `NEXT_PUBLIC_JOIN_ORIGIN` to the public HTTPS URL (no trailing slash), restart the dev server, refresh `/host`.

**Checks**

- QR test panel must report **Phone-safe: Yes** before inviting guests.
- Manual join path: **`/join`** or `{JOIN_ORIGIN}/join/{EVENT_CODE}`.

---

## Production Deployment

Typical host: Vercel (or any Node-compatible Next.js host).

**Environment variables (client)**

| Variable | Purpose |
| -------- | ------- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL for Realtime and event sync |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key (publishable) |
| `NEXT_PUBLIC_JOIN_ORIGIN` | Canonical base URL for links and QR (no trailing slash), e.g. `https://your-show.vercel.app` |

Set values in the hosting dashboard, redeploy so client bundles pick up `NEXT_PUBLIC_*`.

**Operational checklist**

- Production URL matches `NEXT_PUBLIC_JOIN_ORIGIN`.
- HTTPS in production (phones block mixed content and flaky QR flows).
- Run `npm run build` in CI or locally before promoting a release.

---

## Emergency Recovery

| Symptom | What to try |
| ------- | ----------- |
| Phones cannot load the join page | Fix `NEXT_PUBLIC_JOIN_ORIGIN`, redeploy, hard-refresh `/host`, re-scan QR; verify HTTPS and DNS. |
| Realtime disconnected banner | Use **Retry realtime** in diagnostics; check Supabase status; reload `/host` and `/screen`. |
| Projector black / “paused — media fault” | Confirm clip filenames and media on the projector machine; use **Resync projector** from `/host`. |
| Votes stuck / UI wedged | Confirm operator closed/reveal/advance sequence; avoid duplicate `/screen` tabs competing; refresh projector tab once if needed. |
| Wrong beat after an edit | Finish or reset the night, reload `/host`, then reload `/screen`. |

If the room is corrupted beyond quick fixes, use **Reset** (diagnostics) to return to draft at the opening beat, then reload `/screen`.

---

## Known Limits

- **End show** ends the current run; there is no “un-end” for that session.
- **Local preview** does not replace Supabase for real audiences; it is tabs-only sync.
- **QR codes** encode whatever join URL `/host` computes from env + event code — wrong `JOIN_ORIGIN` cannot be fixed by guests refreshing alone.
- Anonymous quick join and voting fairness assumptions are documented in-app; tighten flags for paid shows if your policy requires named attendees.

---

## Learn more

- [Next.js documentation](https://nextjs.org/docs)
