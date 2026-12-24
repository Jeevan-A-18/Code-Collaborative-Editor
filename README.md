# Code Collaborative Editor

[![Backend CI/CD Pipeline](https://github.com/Jeevan-A-18/Code-Collaborative-Editor/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/Jeevan-A-18/Code-Collaborative-Editor/actions/workflows/ci-cd.yml)

Backend service for a real-time collaborative code editor. Multiple users can work on the same file at the same time with Yjs CRDT syncing over Socket.io, JWT authentication, and workspace-level role-based access control.

## Stack

- Node.js (v24) + Express
- Socket.io + Yjs
- MongoDB + Mongoose
- JWT + bcryptjs
- Docker + GitHub Actions (GHCR)

## How it works

- **Real-time sync:** Clients exchange binary Yjs updates over Socket.io rooms scoped by file ID. Active `Y.Doc` instances stay in memory while users are connected.
- **Persistence:** Updates are debounced (2s) before writing to MongoDB so every keystroke does not hit the database. State is flushed immediately when the last user leaves a room. Each file stores both the binary `yjsState` (for CRDT history) and plain-text `content` (for REST reads).
- **Access control:** Every REST route and Socket.io handshake validates a JWT. Workspace permissions (`owner`, `editor`, `viewer`) are checked server-side on both HTTP requests and incoming `yjs-update` events.

## Roles

| Permission | Owner | Editor | Viewer |
| :--- | :---: | :---: | :---: |
| Read workspace & files | Yes | Yes | Yes |
| Edit files (REST & Socket.io) | Yes | Yes | No |
| Create / delete files | Yes | Yes | No |
| Manage members | Yes | No | No |
| Delete workspace | Yes | No | No |

## Project structure

```text
.
├── .github/workflows/ci-cd.yml
└── backend/
    ├── src/
    │   ├── config/
    │   ├── controllers/
    │   ├── middlewares/
    │   ├── models/
    │   ├── routes/
    │   ├── services/
    │   ├── sockets/
    │   ├── utils/
    │   ├── app.js
    │   └── server.js
    ├── tests/
    │   └── backend.test.js
    ├── Dockerfile
    ├── .dockerignore
    └── package.json
```

## API routes

**Auth**
- `POST /api/auth/register` — register user (`username`, `email`, `password`)
- `POST /api/auth/login` — login and get JWT

**Workspaces**
- `POST /api/workspaces` — create workspace
- `GET /api/workspaces` — list workspaces for current user
- `GET /api/workspaces/:workspaceId` — get workspace details
- `DELETE /api/workspaces/:workspaceId` — delete workspace (`owner`)
- `POST /api/workspaces/:workspaceId/members` — add member (`owner`)
- `PATCH
