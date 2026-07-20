# X Music

`X Music` is a React Router music player prototype with a PostgreSQL-backed track library, synced lyrics, and a foundation ready for the future 3D lyrics experience.

The player includes seeking, persistent volume and mute controls, shuffle, repeat off/all/one, an interactive queue, synced lyric seeking, favorites, playlists, play history, resume progress, keyboard shortcuts, and Media Session controls.

## Stack

- React 19
- React Router 8
- Prisma 7
- PostgreSQL
- Tailwind CSS 4

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Copy the database environment file:

```bash
cp .env.example .env
```

Replace `SESSION_SECRET` with a long random value before running the app outside local development.

3. Start PostgreSQL:

```bash
docker compose up -d
```

4. Apply the committed migrations:

```bash
npm run db:migrate
```

5. Seed demo tracks:

```bash
npm run db:seed
```

The local demo account can sign in with either `demo` or `+8613800000000`; its password is `xmusic123`.

The seed also creates the `X Music Platform` workspace and grants the demo account its protected Owner role. Open `/admin` after signing in to manage workspaces, members, roles, artist scope, accounts, and audit history.

In an existing production database, register the first owner account and bootstrap platform ownership explicitly:

```bash
npm run auth:bootstrap-owner -- <username>
```

Workspace invitations target an exact existing username or phone number. The invited account must accept from `/invitations` before any workspace permission becomes active.

6. Start the app:

```bash
npm run dev
```

The app runs at [http://localhost:5173](http://localhost:5173).

Player shortcuts: `Space` toggles playback, left/right seeks five seconds, and up/down changes volume.

## Database Commands

```bash
npm run db:generate
npm run db:migrate
npm run db:migrate:dev -- --name <name>
npm run db:push
npm run db:seed
npm run db:studio
```

## Notes

- The homepage reads tracks from PostgreSQL through Prisma. The schema also includes users, favorites, resumable play history, playlists, and ordered playlist items.
- Each new browser receives an isolated signed guest session. Signing in with an account name or phone number merges guest favorites, history, and playlists into the account.
- User email addresses are optional and non-unique. Account names and normalized phone numbers are the unique login identifiers.
- `npm run db:migrate` uses `prisma migrate deploy`; use `npm run db:migrate:dev -- --name <name>` only when creating a new migration locally.
- If the database is empty, the player shows a setup state with the required seed commands.
- `react-router@8.0.0` requires Node `> 22.22.0` for its CLI commands such as `npm run dev` and `npm run typecheck`. The current workspace I validated in is on Node `22.13.1`, so Prisma and TypeScript checks passed, but the React Router CLI itself still needs a Node upgrade.
